/**
 * Temp-directory provisioning for dsh-root-temp-guard.
 *
 * The guard's denial text points models at `<tmpDir>/<task>/`, so that target
 * must actually be usable: a fresh checkout usually has no `tmp/` directory and
 * may not ignore it. This module keeps the convention self-starting:
 *
 *   - when the workspace root has no unified temp directory, create it;
 *   - when the workspace lives in a Git repository, make sure the root
 *     `.gitignore` ignores that directory (append `/<tmpDir>/` only when no
 *     equivalent entry is present).
 *
 * It runs at `turn/start` (the workspace root is known and may follow
 * `enter_worktree`) and lazily whenever a call is denied, so a workspace that
 * appears mid-turn is prepared too. Everything is fail-open: a read-only
 * checkout, a missing `.gitignore`, or a permission error only produces a log
 * line and never blocks a turn. Concurrent sessions on one root share a single
 * in-flight task. Successful no-op runs stay silent so the audit log does not
 * grow by two lines per turn.
 *
 * @module dsh-root-temp-guard/prepare
 */

import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

/** Root-level ignore file git reads for every repository directory. */
const GITIGNORE = '.gitignore'

/** Cap on remembered "no repository here" roots (bounded memory). */
const MAX_NOTED_ROOTS = 64

/**
 * Create the workspace temp-directory preparer.
 *
 * @param {object} options
 * @param {() => object} options.getConfig - current compiled config (live, so
 *   `ensureTmpDir`/`ensureGitignore` changes apply without remounting).
 * @param {(line: string) => void} options.log - audit logger.
 * @param {(session: any) => string | undefined} options.resolveRoot - workspace root for a session.
 * @param {(root: string) => string | undefined} [options.findGitRoot] - nearest
 *   enclosing Git root; injectable for tests.
 * @param {string} [options.platform] - platform override (tests).
 * @returns {{
 *   ensure: (root: string) => Promise<void>,
 *   onSessionEvent: (session: any, event: any) => Promise<void> | undefined,
 *   dispose: () => void,
 * }}
 */
export function createTmpPreparer({
  getConfig,
  log,
  resolveRoot,
  findGitRoot = findEnclosingGitRoot,
  platform = process.platform,
}) {
  /** root -> promise of the preparation currently running for that root. */
  const inFlight = new Map()
  /** roots already reported as outside any Git repository. */
  const notedNoRepo = new Set()

  const safeRoot = session => {
    try {
      const root = resolveRoot(session)
      return typeof root === 'string' && root.length > 0 ? root : undefined
    } catch (error) {
      log(`prepare.root-failed error=${safeText(error?.message ?? error)}`)
      return undefined
    }
  }

  const noteNoRepo = root => {
    if (notedNoRepo.has(root)) return
    if (notedNoRepo.size >= MAX_NOTED_ROOTS) notedNoRepo.delete(notedNoRepo.values().next().value)
    notedNoRepo.add(root)
    log(`prepare.ignore-skipped root=${safeText(root)} reason=not-a-git-repository`)
  }

  const run = async root => {
    const config = getConfig()
    if (!config || config.enabled !== true) return
    // Never invent a workspace root: a misconfigured `workspaceRoot` (or an
    // already-deleted checkout) must not turn into a new directory tree.
    let info
    try {
      info = await stat(root)
    } catch (error) {
      log(`prepare.root-missing root=${safeText(root)} error=${safeText(error?.message ?? error)}`)
      return
    }
    if (!info.isDirectory()) {
      log(`prepare.root-missing root=${safeText(root)} reason=not-a-directory`)
      return
    }
    if (config.ensureTmpDir === true) await ensureTmpDir(root, config)
    if (config.ensureGitignore === true) await ensureGitignore(root, config)
  }

  const ensureTmpDir = async (root, config) => {
    const dir = path.join(root, config.tmpDirName)
    let present = false
    try {
      present = (await stat(dir)).isDirectory()
    } catch {
      /* missing or unreadable: creating it is the point */
    }
    if (present) return
    try {
      await mkdir(dir, { recursive: true })
      log(`prepare.tmpdir-created dir=${safeText(dir)}`)
    } catch (error) {
      // A root-level file named like the temp dir cannot be turned into a
      // directory; report it and leave the guard's own denial rules in charge.
      log(`prepare.tmpdir-failed dir=${safeText(dir)} error=${safeText(error?.message ?? error)}`)
    }
  }

  const ensureGitignore = async (root, config) => {
    let repoRoot
    try {
      repoRoot = findGitRoot(root)
    } catch {
      repoRoot = undefined
    }
    if (repoRoot === undefined) {
      noteNoRepo(root)
      return
    }

    const file = path.join(root, GITIGNORE)
    let content
    try {
      content = await readFile(file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        log(`prepare.ignore-read-failed file=${safeText(file)} error=${safeText(error?.message ?? error)}`)
        return
      }
      content = ''
    }

    if (isIgnored(content, config.tmpDirName, platform)) return

    const pattern = `/${config.tmpDirName}/`
    const eol = content.includes('\r\n') ? '\r\n' : '\n'
    let prefix = ''
    if (content.length > 0) {
      if (!content.endsWith('\n')) prefix += eol
      if (!content.endsWith(`${eol}${eol}`)) prefix += eol
    }

    try {
      // Append instead of rewriting: a concurrent editor (or another DSH
      // process) may have changed the file between the read and this write.
      await appendFile(file, `${prefix}${pattern}${eol}`, 'utf8')
      log(`prepare.ignore-added file=${safeText(file)} pattern=${safeText(pattern)} repo=${safeText(repoRoot)}`)
    } catch (error) {
      log(`prepare.ignore-write-failed file=${safeText(file)} error=${safeText(error?.message ?? error)}`)
    }
  }

  /**
   * Prepare one workspace root. Idempotent; concurrent calls for the same root
   * share one task, and the returned promise never rejects.
   * @param {string} root - absolute workspace root.
   * @returns {Promise<void>}
   */
  const ensure = root => {
    if (typeof root !== 'string' || root.length === 0) return Promise.resolve()
    const existing = inFlight.get(root)
    if (existing !== undefined) return existing
    const task = run(root)
      .catch(error => {
        log(`prepare.failed root=${safeText(root)} error=${safeText(error?.message ?? error)}`)
      })
      .finally(() => {
        inFlight.delete(root)
      })
    inFlight.set(root, task)
    return task
  }

  return {
    ensure,

    /**
     * Turn-start hook: prepare the session's current workspace root.
     * @param {any} session
     * @param {any} event - a `session/event` payload.
     */
    onSessionEvent(session, event) {
      try {
        if (event?.type !== 'turn/start') return undefined
        const root = safeRoot(session)
        if (root === undefined) return undefined
        return ensure(root)
      } catch (error) {
        log(`prepare.event-failed error=${safeText(error?.message ?? error)}`)
        return undefined
      }
    },

    dispose() {
      inFlight.clear()
      notedNoRepo.clear()
    },
  }
}

/**
 * Whether `text` already ignores a root-level directory called `name`.
 *
 * Only the spellings a hand-written `.gitignore` realistically uses are
 * recognised; a broader glob (`tmp*`) may match the directory too, but appending
 * the exact entry then is harmless, so this deliberately stays conservative
 * instead of reimplementing gitignore matching.
 *
 * @param {string} text - current `.gitignore` content.
 * @param {string} name - root-level directory name.
 * @param {string} [platform]
 * @returns {boolean}
 */
export function isIgnored(text, name, platform = process.platform) {
  const fold = value => (platform === 'win32' || platform === 'darwin' ? value.toLowerCase() : value)
  const target = fold(name)
  const accepted = new Set([
    target,
    `${target}/*`,
    `${target}/**`,
    `**/${target}`,
    `**/${target}/*`,
    `**/${target}/**`,
  ])
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    // Blank lines, comments and negations do not ignore the directory.
    if (line.length === 0 || line.startsWith('#') || line.startsWith('!')) continue
    if (accepted.has(fold(normalizeIgnorePattern(line)))) return true
  }
  return false
}

/**
 * Reduce one gitignore pattern to the directory name it targets:
 * `/tmp/`, `tmp`, `tmp/*` and `/tmp/**` all become `tmp`.
 * @param {string} line - one non-comment gitignore line.
 * @returns {string}
 */
function normalizeIgnorePattern(line) {
  let value = line.replace(/\/+$/, '')
  if (value.endsWith('/**')) value = value.slice(0, -3)
  else if (value.endsWith('/*')) value = value.slice(0, -2)
  return value.replace(/^\/+/, '')
}

/**
 * Nearest ancestor (including `start`) that contains a `.git` entry, i.e. a
 * normal repository (directory) or a linked worktree (file).
 * @param {string} start - absolute directory to start from.
 * @returns {string | undefined}
 */
export function findEnclosingGitRoot(start) {
  let current = path.resolve(start)
  for (;;) {
    if (existsSync(path.join(current, '.git'))) return current
    const parent = path.dirname(current)
    if (parent === current) return undefined
    current = parent
  }
}

/** One-line log-safe text. */
function safeText(value) {
  return String(value ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .slice(0, 300)
}
