/**
 * Update checking and online update for `dsh-root-temp-guard`.
 *
 * The Web settings page calls one Host route (`/root-temp-guard/update`):
 *   - `GET  ?force=1` reports the installed version, the detected install mode,
 *     and whether a newer release is reachable;
 *   - `POST` performs the update (a Git fast-forward for a checkout, the plugin
 *     manager's registry update for a bundle install) and reports whether a
 *     restart is required.
 *
 * Install modes, decided at check time:
 *   - `bundle` — the profile lists the package as a profile dependency and the
 *     plugin manager can update it (`pluginManager.updateBundle`);
 *   - `git`    — the plugin runs from a Git checkout, so the update is
 *     `git fetch` + `git pull --ff-only` after refusing a dirty work tree;
 *   - `path`   — a plain directory: the newest npm release is reported, but the
 *     update has to be installed by hand.
 *
 * Safety: the route registers only on a loopback bind; both methods require the
 * WebServer admission Peer (DSH 0.3 `auth: 'required'`), POST additionally
 * demands an explicit intent header and a same-origin (or Desktop `dsh-app:`)
 * Origin, and concurrent applies are refused instead of queued. Every network
 * and Git call is bounded by a timeout, and diagnostic text is one line and
 * truncated before it reaches the page or the audit log.
 *
 * @module dsh-root-temp-guard/update
 */

import { execFile } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { isIP } from 'node:net'
import path from 'node:path'

/** Route the settings page calls. */
export const UPDATE_PATH = '/root-temp-guard/update'

/** How long a status result is reused before the next check recomputes it. */
const STATUS_TTL_MS = 3 * 60 * 1000

/** Registry lookup bound. */
const FETCH_TIMEOUT_MS = 6000

/** `git fetch` bound (a slow network must not hang the settings page). */
const GIT_FETCH_TIMEOUT_MS = 20_000

/** `git pull` bound. */
const GIT_PULL_TIMEOUT_MS = 90_000

/** Longest diagnostic text kept in a response. */
const MAX_TEXT = 300

/** npm registry used when the plugin manager reports none. */
const DEFAULT_REGISTRY = 'https://registry.npmjs.org'

/**
 * Compare two SemVer strings (numbers and prerelease precedence).
 *
 * Build metadata is ignored. A release outranks its own prereleases; numeric
 * prerelease identifiers rank below alphanumeric ones, as SemVer requires.
 * @param {string} left
 * @param {string} right
 * @returns {-1 | 0 | 1} left < right, left === right, or left > right.
 */
export function compareVersions(left, right) {
  const parse = value => {
    const text = String(value ?? '').trim().replace(/^v/, '')
    const dash = text.indexOf('-')
    const core = (dash === -1 ? text : text.slice(0, dash)).split('.')
    const pre = dash === -1 ? [] : text.slice(dash + 1).split('.')
    return { core, pre }
  }
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < Math.max(a.core.length, b.core.length); index += 1) {
    const x = Number.parseInt(a.core[index] ?? '0', 10)
    const y = Number.parseInt(b.core[index] ?? '0', 10)
    const leftNumber = Number.isFinite(x) ? x : 0
    const rightNumber = Number.isFinite(y) ? y : 0
    if (leftNumber !== rightNumber) return leftNumber < rightNumber ? -1 : 1
  }
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  const length = Math.max(a.pre.length, b.pre.length)
  for (let index = 0; index < length; index += 1) {
    const x = a.pre[index]
    const y = b.pre[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) {
      const difference = Number.parseInt(x, 10) - Number.parseInt(y, 10)
      if (difference !== 0) return difference < 0 ? -1 : 1
      continue
    }
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

/**
 * Whether `candidate` is a newer release than `installed`.
 * @param {string} candidate
 * @param {string} installed
 * @returns {boolean}
 */
export function isNewer(candidate, installed) {
  if (typeof candidate !== 'string' || candidate.length === 0) return false
  return compareVersions(candidate, installed) > 0
}

/**
 * One-line, length-bounded diagnostic text.
 * @param {unknown} value
 * @returns {string}
 */
function safeText(value) {
  return String(value ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT)
}

/**
 * Classify a bind address as loopback.
 *
 * Mirrors the Host rule: any 127/8 address, `::1` in any spelling, and their
 * IPv4-mapped forms keep the update route on this machine. The Host validates
 * `webServer.host` as an IP literal; `localhost` stays accepted for a proxied
 * or path-mounted setup that reports a name.
 * @param {unknown} host
 * @returns {boolean}
 */
export function isLoopbackHost(host) {
  const text = String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (text === '') return false
  if (text === 'localhost') return true
  const zoneAt = text.indexOf('%')
  const bare = zoneAt === -1 ? text : text.slice(0, zoneAt)
  const family = isIP(bare)
  if (family === 4) return Number.parseInt(bare.split('.')[0], 10) === 127
  if (family !== 6) return false
  const bytes = ipv6Bytes(bare)
  if (bytes === undefined) return false
  if (bytes.slice(0, 10).every(byte => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return bytes[12] === 127
  }
  return bytes.slice(0, 15).every(byte => byte === 0) && bytes[15] === 1
}

/**
 * Expand an IPv6 literal into its 16 bytes (supports `::` and a dotted tail).
 * @param {string} text - bare IPv6 text.
 * @returns {Uint8Array | undefined}
 */
function ipv6Bytes(text) {
  let value = text
  const lastColon = value.lastIndexOf(':')
  const tail = lastColon === -1 ? value : value.slice(lastColon + 1)
  if (tail.includes('.')) {
    const octets = tail.split('.').map(part => Number(part))
    if (octets.length !== 4 || octets.some(octet => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
      return undefined
    }
    value = `${value.slice(0, lastColon + 1)}${((octets[0] << 8) | octets[1]).toString(16)}:${((octets[2] << 8) | octets[3]).toString(16)}`
  }
  const halves = value.split('::')
  if (halves.length > 2) return undefined
  const read = part => {
    if (part === '') return []
    const groups = []
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined
      groups.push(Number.parseInt(group, 16))
    }
    return groups
  }
  const head = read(halves[0])
  const rest = halves.length === 2 ? read(halves[1]) : []
  if (head === undefined || rest === undefined) return undefined
  const total = head.length + rest.length
  if (halves.length === 1 ? total !== 8 : total > 7) return undefined
  const groups = [...head, ...new Array(8 - total).fill(0), ...rest]
  const bytes = new Uint8Array(16)
  groups.forEach((group, index) => {
    bytes[index * 2] = group >> 8
    bytes[index * 2 + 1] = group & 0xff
  })
  return bytes
}

/**
 * Run one Git command without a shell.
 * @param {string[]} args
 * @param {{ cwd: string, timeoutMs: number }} options
 * @returns {Promise<{ ok: boolean, code: number, stdout: string, stderr: string }>}
 */
function defaultGitRunner(args, { cwd, timeoutMs }) {
  return new Promise(resolve => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GCM_INTERACTIVE: 'never',
          GIT_ASKPASS: 'echo',
        },
      },
      (error, stdout, stderr) => {
        const code = typeof error?.code === 'number' ? error.code : error === null ? 0 : 1
        resolve({
          ok: error === null,
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? error?.message ?? ''),
        })
      },
    )
  })
}

/**
 * Build the update controller the HTTP route and its tests share.
 *
 * @param {object} options
 * @param {string} options.pluginDir - directory holding this package's `package.json`.
 * @param {string} [options.packageName] - npm package name.
 * @param {(line: string) => void} [options.log] - audit logger.
 * @param {() => any} [options.getPluginManager] - resolves the Host `pluginManager` service.
 * @param {typeof fetch} [options.fetchImpl] - injectable registry fetch (tests).
 * @param {(args: string[], options: { cwd: string, timeoutMs: number }) => Promise<any>} [options.gitRunner]
 * @param {() => number} [options.now]
 * @param {number} [options.ttlMs]
 * @returns {{ status: (options?: { force?: boolean }) => Promise<object>, apply: () => Promise<object> }}
 */
export function createUpdateController({
  pluginDir,
  packageName = 'dsh-root-temp-guard',
  log = () => {},
  getPluginManager = () => undefined,
  fetchImpl = globalThis.fetch,
  gitRunner = defaultGitRunner,
  now = () => Date.now(),
  ttlMs = STATUS_TTL_MS,
  profileDir = process.env.DSH_PROFILE_DIR,
}) {
  let cached
  let inflight
  let applying = false

  const installedVersion = () => {
    try {
      const manifest = JSON.parse(readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
      return typeof manifest.version === 'string' && manifest.version.length > 0 ? manifest.version : '0.0.0'
    } catch {
      return '0.0.0'
    }
  }

  const git = (args, timeoutMs = GIT_FETCH_TIMEOUT_MS) => gitRunner(args, { cwd: pluginDir, timeoutMs })

  const manager = () => {
    try {
      return getPluginManager()
    } catch {
      return undefined
    }
  }

  /**
   * Whether the running copy is the profile's installed package.
   *
   * A path-inserted row and an npm dependency can coexist; updating the
   * dependency would then leave the code that actually runs untouched. The
   * bundle path is therefore offered only when this plugin's directory IS
   * `<profile>/node_modules/<package>`. When the profile directory is unknown
   * (an older Host), the previous behaviour is kept.
   */
  const runsFromInstalledCopy = () => {
    if (typeof profileDir !== 'string' || profileDir.length === 0) return undefined
    const installedDir = path.join(profileDir, 'node_modules', ...packageName.split('/'))
    return sameDirectory(pluginDir, installedDir)
  }

  const bundleEntry = async () => {
    const service = manager()
    if (service === undefined || typeof service.listBundles !== 'function') return undefined
    if (runsFromInstalledCopy() === false) return undefined
    try {
      const listed = await service.listBundles({ names: [packageName] })
      const entry = Array.isArray(listed) ? listed.find(candidate => candidate?.name === packageName) : undefined
      return entry !== undefined && entry.installed === true ? entry : undefined
    } catch (error) {
      log(`update.bundle-list-failed error=${safeText(error?.message ?? error)}`)
      return undefined
    }
  }

  const registryLatest = async () => {
    let registry = DEFAULT_REGISTRY
    const service = manager()
    if (service !== undefined && typeof service.registries === 'function') {
      try {
        const registries = await service.registries()
        if (typeof registries?.registry === 'string' && registries.registry.length > 0) registry = registries.registry
      } catch {
        /* keep the public registry */
      }
    }
    if (typeof fetchImpl !== 'function') return { version: '', error: 'no-fetch' }
    const base = registry.replace(/\/+$/, '')
    const specifier = packageName.startsWith('@') ? packageName.replace('/', '%2f') : packageName
    try {
      const response = await fetchImpl(`${base}/${specifier}/latest`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (!response.ok) return { version: '', error: `http-${response.status}` }
      const payload = await response.json()
      const version = typeof payload?.version === 'string' ? payload.version : ''
      return version.length > 0 ? { version, error: undefined } : { version: '', error: 'no-version' }
    } catch (error) {
      log(`update.registry-failed error=${safeText(error?.message ?? error)}`)
      return { version: '', error: 'offline' }
    }
  }

  const bundleStatus = async (entry, installed) => {
    const updateKind = typeof entry.update === 'string' ? entry.update : undefined
    const service = manager()
    if (updateKind !== 'registry' || service === undefined || typeof service.listVersions !== 'function') {
      return {
        installed,
        mode: 'bundle',
        source: typeof entry.source === 'string' ? entry.source : 'registry',
        latest: typeof entry.version === 'string' ? entry.version : '',
        updateAvailable: false,
        canApply: false,
        reason: updateKind === 'git' ? 'use-plugins-page' : 'not-updatable',
        checkedAt: now(),
      }
    }
    try {
      const list = await service.listVersions(packageName)
      if (list?.status === 'listed') {
        const latest = Array.isArray(list.versions) && list.versions.length > 0 ? String(list.versions[0].version ?? '') : ''
        return {
          installed,
          mode: 'bundle',
          source: 'registry',
          latest,
          updateAvailable: latest.length > 0,
          canApply: latest.length > 0,
          checkedAt: now(),
        }
      }
      return {
        installed,
        mode: 'bundle',
        source: 'registry',
        latest: '',
        updateAvailable: false,
        canApply: false,
        reason: typeof list?.problem === 'string' ? list.problem : 'offline',
        checkedAt: now(),
      }
    } catch (error) {
      log(`update.version-list-failed error=${safeText(error?.message ?? error)}`)
      return { installed, mode: 'bundle', source: 'registry', latest: '', updateAvailable: false, canApply: false, reason: 'offline', checkedAt: now() }
    }
  }

  const gitStatus = async installed => {
    const inside = await git(['rev-parse', '--is-inside-work-tree'])
    if (!inside.ok || inside.stdout.trim() !== 'true') return undefined
    const fetched = await git(['fetch', '--quiet'])
    const branch = (await git(['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    const upstream = await git(['rev-parse', '--abbrev-ref', '@{u}'])
    let behind = 0
    if (upstream.ok) {
      const count = await git(['rev-list', '--count', 'HEAD..@{u}'])
      if (count.ok) behind = Number.parseInt(count.stdout.trim(), 10) || 0
    }
    const dirty = (await git(['status', '--porcelain', '--untracked-files=no'])).stdout.trim().length > 0
    const remote = (await git(['remote', 'get-url', 'origin'])).stdout.trim()
    const head = (await git(['rev-parse', '--short', 'HEAD'])).stdout.trim()
    return {
      installed,
      mode: 'git',
      source: 'git',
      latest: upstream.ok ? upstream.stdout.trim() : '',
      branch,
      remote,
      head,
      behind,
      dirty,
      updateAvailable: behind > 0,
      // A failed fetch means the distance is unverified: offer no update.
      canApply: behind > 0 && !dirty && fetched.ok,
      ...(fetched.ok ? {} : { reason: 'offline' }),
      ...(behind > 0 && dirty ? { reason: 'dirty-working-tree' } : {}),
      checkedAt: now(),
    }
  }

  const pathStatus = async installed => {
    const latest = await registryLatest()
    return {
      installed,
      mode: 'path',
      source: 'registry',
      latest: latest.version,
      updateAvailable: isNewer(latest.version, installed),
      canApply: false,
      reason: latest.error !== undefined ? latest.error : 'not-updatable',
      checkedAt: now(),
    }
  }

  const compute = async () => {
    const installed = installedVersion()
    const entry = await bundleEntry()
    if (entry !== undefined) return await bundleStatus(entry, installed)
    const gitResult = await gitStatus(installed)
    if (gitResult !== undefined) return gitResult
    return await pathStatus(installed)
  }

  const status = async ({ force = false } = {}) => {
    if (!force && cached !== undefined && now() - cached.at < ttlMs) return cached.status
    if (inflight !== undefined) return inflight
    inflight = compute()
      .then(result => {
        cached = { at: now(), status: result }
        return result
      })
      .finally(() => {
        inflight = undefined
      })
    return inflight
  }

  const applyBundle = async current => {
    const service = manager()
    if (service === undefined || typeof service.updateBundle !== 'function') return { ok: false, reason: 'not-updatable' }
    if (current.updateAvailable !== true || typeof current.latest !== 'string' || current.latest.length === 0) {
      return { ok: false, reason: 'no-update' }
    }
    try {
      const result = await service.updateBundle(packageName, current.latest)
      const outcome = result?.result ?? {}
      const application = outcome.application
      // `failed` / `cancelled` are real failures: the Host may have restored the
      // previous version. Reporting them as "restart required" would leave the
      // page claiming an update that never landed.
      if (application === 'failed' || application === 'cancelled') {
        log(`update.bundle-${application} code=${safeText(outcome.error?.code)}`)
        return {
          ok: false,
          reason: application === 'cancelled' ? 'cancelled' : 'update-failed',
          message: safeText(outcome.error?.code ?? outcome.error?.diagnostic),
        }
      }
      return {
        ok: true,
        from: current.installed,
        to: current.latest,
        application: application === 'applied' ? 'applied' : 'restart-required',
        ...(typeof outcome.restartReason === 'string' ? { restartReason: outcome.restartReason } : {}),
      }
    } catch (error) {
      log(`update.bundle-failed error=${safeText(error?.message ?? error)}`)
      return { ok: false, reason: 'update-failed', message: safeText(error?.message ?? error) }
    }
  }

  const applyGit = async current => {
    if (current.dirty === true) return { ok: false, reason: 'dirty-working-tree' }
    if (current.updateAvailable !== true) return { ok: false, reason: 'no-update' }
    const pull = await git(['pull', '--ff-only'], GIT_PULL_TIMEOUT_MS)
    if (!pull.ok) {
      log(`update.git-pull-failed code=${pull.code} error=${safeText(pull.stderr)}`)
      return { ok: false, reason: 'git-failed', message: safeText(pull.stderr || pull.stdout) }
    }
    const to = installedVersion()
    return {
      ok: true,
      from: current.installed,
      to,
      application: 'restart-required',
      detail: safeText(pull.stdout.split(/\r?\n/).filter(Boolean).slice(-2).join(' ')),
    }
  }

  const apply = async () => {
    if (applying) return { ok: false, reason: 'busy' }
    applying = true
    try {
      const current = await status({ force: true })
      if (current.mode === 'bundle') return await applyBundle(current)
      if (current.mode === 'git') return await applyGit(current)
      return { ok: false, reason: 'not-updatable' }
    } catch (error) {
      log(`update.apply-failed error=${safeText(error?.message ?? error)}`)
      return { ok: false, reason: 'update-failed', message: safeText(error?.message ?? error) }
    } finally {
      applying = false
      cached = undefined
    }
  }

  return { status, apply }
}

/**
 * Whether two directories name the same location (realpath, then case rules).
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
function sameDirectory(left, right) {
  const canonical = value => {
    try {
      return realpathSync.native(value)
    } catch {
      return path.resolve(value)
    }
  }
  const fold = value => (process.platform === 'win32' ? value.toLowerCase() : value)
  return fold(canonical(left)) === fold(canonical(right))
}

/**
 * Whether one request may mutate: same origin (or the Desktop `dsh-app:` shell).
 * @param {any} req
 * @param {any} webServer
 * @returns {boolean}
 */
function sameOrigin(req, webServer) {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  if (origin.startsWith('dsh-app://')) return true
  try {
    const parsed = new URL(origin)
    const expectedProtocol = webServer?.protocol ?? 'http:'
    return parsed.host === req.headers.host && parsed.protocol === expectedProtocol
  } catch {
    return false
  }
}

/**
 * Build the HTTP handler for {@link UPDATE_PATH}.
 * @param {{ controller: ReturnType<typeof createUpdateController>, webServer: any, log?: (line: string) => void }} options
 * @returns {(req: any, res: any, peer?: any) => Promise<void>}
 */
export function createUpdateHandler({ controller, webServer, log = () => {} }) {
  return async (req, res, peer) => {
    try {
      // DSH 0.3 admits the request before the handler and hands over the Peer;
      // without it (an older Host, or an unauthenticated call) nothing runs.
      if (peer === undefined) {
        json(res, 401, { ok: false, reason: 'unauthorized' })
        return
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        let force = false
        try {
          force = new URL(String(req.url ?? '/'), 'http://placeholder').searchParams.get('force') === '1'
        } catch {
          force = false
        }
        const status = await controller.status({ force })
        json(res, 200, status, req.method === 'HEAD')
        return
      }
      if (req.method === 'POST') {
        if (!sameOrigin(req, webServer)) {
          json(res, 403, { ok: false, reason: 'forbidden' })
          return
        }
        if (String(req.headers['x-root-temp-guard-update'] ?? '') !== '1') {
          json(res, 400, { ok: false, reason: 'missing-intent' })
          return
        }
        const result = await controller.apply()
        log(`update.applied ok=${result.ok === true} from=${safeText(result.from)} to=${safeText(result.to)} reason=${safeText(result.reason)}`)
        json(res, result.ok === true ? 200 : 409, result)
        return
      }
      res.writeHead(405, { Allow: 'GET, HEAD, POST', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ ok: false, reason: 'method-not-allowed' }))
    } catch (error) {
      log(`update.request-failed error=${safeText(error?.message ?? error)}`)
      try {
        json(res, 500, { ok: false, reason: 'internal' })
      } catch {
        /* the socket may already be gone */
      }
    }
  }
}

/**
 * Register the update route once the Host composes `webServer`.
 *
 * Only a loopback bind gets the route: a LAN-facing Host must not expose an
 * operation that runs Git in the plugin directory.
 * @param {any} ctx - plugin context.
 * @param {{ controller: ReturnType<typeof createUpdateController>, log?: (line: string) => void }} options
 */
export function registerUpdateRoute(ctx, { controller, log = () => {} }) {
  if (typeof ctx?.inject !== 'function') return
  try {
    ctx.inject(['webServer'], sub => {
      try {
        const webServer = sub.webServer
        if (webServer === undefined || typeof webServer.register !== 'function') return
        if (!isLoopbackHost(webServer.host)) {
          log(`update.route-skip reason=non-loopback-host host=${safeText(webServer.host)}`)
          return
        }
        const handler = createUpdateHandler({ controller, webServer, log })
        sub.effect(
          () => webServer.register({ kind: 'exact', path: UPDATE_PATH, handler, auth: 'required' }),
          'root-temp-guard: update api',
        )
        log(`update.route path=${UPDATE_PATH}`)
      } catch (error) {
        log(`update.route-failed error=${safeText(error?.message ?? error)}`)
      }
    })
  } catch (error) {
    log(`update.route-failed error=${safeText(error?.message ?? error)}`)
  }
}

/**
 * Send one JSON response.
 * @param {any} res
 * @param {number} status
 * @param {unknown} payload
 * @param {boolean} [headOnly]
 */
function json(res, status, payload, headOnly = false) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(headOnly ? undefined : body)
}
