/**
 * dsh-root-temp-guard — a DSH Host plugin that hard-blocks tool calls creating
 * temporary directories/files directly in the workspace root.
 *
 * Four enforcement layers, both config-driven and project-agnostic:
 *   0. `tools/pre-execute` (DSH 0.2.2+) — deny BEFORE the approval prompt, so a
 *      temp-creating call is rejected instead of asking the user first;
 *   1. `ctx.tools.guard()` — monotonic owner policy after approval, from the
 *      tool arguments and the session's current working directory
 *      (`workingDirectory.get(session)`); other policies cannot override it;
 *   2. `fs/write-intent` / `fs/edit-intent` waterfalls — after DSH resolved the
 *      target path (cwd applied, realpath identity known), so symlinks/junctions
 *      under an allowed temp dir cannot hide a root-level temp entry;
 *   3. turn-end quarantine sweep (`session/event`) for shell bypasses, released
 *      also on `session/disposed` so a session that ends mid-turn cannot keep
 *      the root's active-turn counter above zero.
 *
 * Root boundary is the session's current workspace boundary
 * (`sandboxPolicy.resolve().workspaceRoot`, widened to the session's original
 * directory when the Host moved it into a subdirectory), unless the deployment
 * pins it with `config.workspaceRoot`; temp dir name, deny patterns, denied
 * extensions, denial text, mode (deny/warn) and extra tools are configuration.
 * See {@link resolveContext} for the exact rule.
 *
 * Design notes:
 *   - fail-open: any internal error allows the call and writes a log line;
 *   - synchronous: guards run inline, so no filesystem I/O except on denial and
 *     a one-time realpath of the workspace root (cached per root);
 *   - lifecycle: tool guard registered through `ctx.effect()`; waterfall
 *     listeners are fiber-scoped by `ctx.on()`;
 *   - scope: one global guard, so nested subagent/workflow/PTC tool calls are
 *     guarded too.
 *
 * @module dsh-root-temp-guard
 */

import { appendFileSync, mkdirSync, realpathSync, renameSync, statSync } from 'node:fs'
import path, { dirname } from 'node:path'
import { Config, currentConfigValue } from './lib/config.mjs'
import { evaluate, evaluateTarget, normalizeConfig } from './lib/guard.mjs'
import { createTmpPreparer } from './lib/prepare.mjs'
import { createQuarantineWatcher } from './lib/quarantine.mjs'
import { resolveStateDir } from './lib/state-dir.mjs'

/** Cordis plugin name. */
export const name = 'root-temp-guard'

/** Host config schema; DSH uses it for validation and the graphical settings page. */
export { Config }

/** The tool registry is the only service this plugin requires. */
export const inject = ['tools']

/** Rotate the audit log once it passes this size (checked on the first write per path). */
const LOG_MAX_BYTES = 5 * 1024 * 1024

/**
 * Mount the guard.
 * @param {any} ctx - Cordis context of the profile/host plugin tree.
 * @param {unknown} rawConfig - the `config:` block of the loader entry.
 */
export function apply(ctx, rawConfig) {
  let log = () => {}
  // The debug log must survive `pnpm`/`npm` updating the package, so its
  // default lives under the DSH home instead of the installed plugin directory.
  const stateDir = resolveStateDir()
  try {
    const config = normalizeConfig(currentConfigValue(rawConfig) ?? {}, stateDir)

    /**
     * Read the live config. With the root-volatile `Config` schema the loader
     * passes a stable reference whose value changes when the settings page
     * saves, so every gate re-reads it instead of closing over the mount value.
     */
    const configNow = () => {
      try {
        return normalizeConfig(currentConfigValue(rawConfig) ?? {}, stateDir)
      } catch {
        return config
      }
    }

    // The log destination is resolved per line (`configNow().logFile`), so
    // changing `logFile` on the settings page writes to the new file at once
    // instead of keeping the mount-time path for the life of the process.
    log = createLog(() => configNow().logFile)

    /**
     * Emit the live config warnings: once at mount, and again after a
     * volatile-only settings update (DSH dispatches `loader/volatile-update` to
     * the owning fiber). Without the second pass a fixed typo would leave the
     * old `config.warning` as the last word in the audit log until a restart.
     */
    const logWarnings = () => {
      try {
        for (const message of configNow().warnings) log(`config.warning ${message}`)
      } catch {
        /* logging must never break mounting */
      }
    }
    for (const message of config.warnings) {
      try {
        ctx.logger?.warn?.(`[root-temp-guard] ${message}`)
      } catch {
        /* host logger is optional */
      }
    }
    logWarnings()
    if (typeof ctx.on === 'function') {
      try {
        ctx.on('loader/volatile-update', logWarnings)
      } catch {
        /* an older loader may not dispatch the event */
      }
    }

    /** Canonical workspace roots, realpath-ed once per distinct root. */
    const canonicalRoots = new Map()
    const canonicalRootOf = root => {
      if (typeof root !== 'string' || root.length === 0) return ''
      const cached = canonicalRoots.get(root)
      if (cached !== undefined) return cached
      let value = root
      try {
        value = realpathSync.native(root)
      } catch {
        /* keep the lexical root */
      }
      if (canonicalRoots.size > 64) canonicalRoots.clear()
      canonicalRoots.set(root, value)
      return value
    }

    /**
     * A pinned workspaceRoot is a hard boundary. If it is missing, unreadable,
     * or not a directory, every write would otherwise look outside the boundary
     * and the guard would silently fail open. Refuse mutations until the
     * configuration is repaired instead.
     */
    const workspaceRootProblem = current => {
      const root = typeof current.workspaceRoot === 'string' ? current.workspaceRoot : ''
      if (root.length === 0) return undefined
      try {
        if (!statSync(root).isDirectory()) return `workspaceRoot is not a directory: ${root}`
      } catch (error) {
        return `workspaceRoot is unavailable: ${root} (${error?.code ?? error?.message ?? error})`
      }
      return undefined
    }

    /**
     * Root boundary + current working directory for one call.
     *
     * `sandboxPolicy.resolve({ session }).workspaceRoot` is DSH's workspace
     * boundary, and since 0.2.2-rc.4 it is the Session's CURRENT directory (the
     * checkout it works in), so it follows `enter_worktree`/`exit_worktree` and
     * SDK directory moves — exactly the directory whose root-level temp entries
     * this guard must judge. One correction keeps the historical contract:
     * when the Host moved the Session into a SUBDIRECTORY of its original
     * directory, the boundary is widened back to that original directory
     * (`session.header.cwd`), because judging against the subdirectory would
     * both miss temp entries created at the project root and wrongly deny legal
     * writes below the configured `tmp/` directory. A boundary that is not
     * nested inside the original directory (a worktree) is used as-is.
     *
     * The widened case also reports `widened: true`: the subdirectory the
     * Session works in may itself be named like a temp entry (`tmp-wt`,
     * `tmp/20261103-x`), so evaluators must allow every target below `cwd` and
     * judge only entries directly in `root`. Old evaluator callers that omit
     * the flag keep the previous behaviour.
     *
     * @param {any} exec
     * @returns {{ root: string | undefined, cwd: string | undefined, widened: boolean }}
     */
    const resolveContext = exec => {
      const session = exec?.agent?.session
      const cwd = resolveCwd(ctx, session)
      const current = configNow()

      if (current.workspaceRoot.length > 0) return { root: current.workspaceRoot, cwd, widened: false }
      // agentless: no workspace to judge
      if (session === undefined) return { root: undefined, cwd, widened: false }

      const headerRoot =
        typeof session.header?.cwd === 'string' && session.header.cwd.length > 0 ? session.header.cwd : ''
      let policyRoot = ''
      try {
        const policy = ctx.get('sandboxPolicy')
        if (policy !== undefined && typeof policy.resolve === 'function') {
          const resolved = policy.resolve({ session })
          if (typeof resolved?.workspaceRoot === 'string' && resolved.workspaceRoot.length > 0) {
            policyRoot = resolved.workspaceRoot
          }
        }
      } catch {
        /* fall through to the header or working directory */
      }

      if (headerRoot.length > 0 && policyRoot.length > 0) {
        // A boundary nested inside the Session's original directory is widened
        // back to that directory; any other boundary (a worktree) is kept.
        if (isNestedInside(policyRoot, headerRoot)) return { root: headerRoot, cwd, widened: true }
        return { root: policyRoot, cwd, widened: false }
      }
      const root = headerRoot.length > 0 ? headerRoot : policyRoot
      return { root: root.length > 0 ? root : cwd, cwd, widened: false }
    }

    /**
     * Keep the target the denial text points at usable: create the unified
     * temp dir when missing and make sure `.gitignore` ignores it. Runs at turn
     * start and again whenever a call is denied (a root can appear mid-turn via
     * `enter_worktree`). Fail-open and silent on success/no-op.
     */
    const preparer = createTmpPreparer({
      getConfig: configNow,
      log,
      resolveRoot: session => resolveContext({ agent: { session } }).root,
    })

    const guard = exec => {
      try {
        const current = configNow()
        const rootProblem = current.enabled === true ? workspaceRootProblem(current) : undefined
        if (rootProblem !== undefined) {
          log(`deny source=tool tool=${forLog(exec?.name)} reason=${forLog(rootProblem)}`)
          return rootProblem
        }
        const { root, cwd, widened } = resolveContext(exec)
        const reason = evaluate(exec, current, { root, cwd, widened })
        if (reason !== undefined) {
          void preparer.ensure(root)
          // `warn` allows the call, so the audit line must not claim a denial.
          const verdict = current.mode === 'warn' ? 'would-deny' : 'deny'
          log(`${verdict} source=tool tool=${forLog(exec?.name)} reason=${forLog(reason)}`)
          if (current.mode === 'warn') return undefined
        }
        return reason
      } catch (error) {
        log(`guard.error ${forLog(error?.message ?? error)}`)
        return undefined
      }
    }

    /**
     * Early gate: `tools/pre-execute` runs before approval resolution (DSH
     * 0.2.2 pipeline), so denying here avoids a pointless approval prompt. The
     * monotonic `guard` below stays the authority; this layer only short-cuts.
     * @param {any} exec
     * @param {() => Promise<any>} next
     */
    const preExecute = (exec, next) => {
      const advance = () => (typeof next === 'function' ? next() : undefined)
      try {
        const current = configNow()
        const rootProblem = current.enabled === true ? workspaceRootProblem(current) : undefined
        if (rootProblem !== undefined) {
          log(`deny source=tool stage=pre tool=${forLog(exec?.name)} reason=${forLog(rootProblem)}`)
          return { kind: 'deny', reason: rootProblem }
        }
        const { root, cwd, widened } = resolveContext(exec)
        const reason = evaluate(exec, current, { root, cwd, widened })
        if (reason !== undefined) void preparer.ensure(root)
        if (reason !== undefined && current.mode !== 'warn') {
          log(`deny source=tool stage=pre tool=${forLog(exec?.name)} reason=${forLog(reason)}`)
          return { kind: 'deny', reason }
        }
        // warn mode logs through the monotonic guard below (one line per call).
      } catch (error) {
        log(`pre-execute.error ${forLog(error?.message ?? error)}`)
      }
      return advance()
    }

    /** Register both tool gates; the returned disposer is idempotent. */
    const register = () => {
      const offGuard = ctx.tools.guard(guard)
      const offPre =
        typeof ctx.on === 'function' ? ctx.on('tools/pre-execute', preExecute) : undefined
      let disposed = false
      return () => {
        if (disposed) return
        disposed = true
        try {
          if (typeof offPre === 'function') offPre()
        } catch {
          /* disposal is best effort */
        }
        try {
          offGuard()
        } catch {
          /* disposal is best effort */
        }
        log('plugin.disposed')
      }
    }

    if (typeof ctx.effect === 'function') {
      // Cordis runs the callback now and disposes the returned disposer with the
      // plugin's fiber, so a reload/HMR drops the old guard before mounting again.
      ctx.effect(register, 'root-temp-guard')
    } else {
      // Cordis always provides ctx.effect; keep the guard registered rather than
      // inventing a non-existent `dispose` event just to dispose it.
      register()
      log('plugin.effect-unavailable')
    }

    // Second layer: resolved-target waterfalls, prepended so a denial vetoes the
    // write before the observation-policy listener (which never calls next()).
    const fsGuard = (target, actor, next) => {
      let reason
      let current
      let rootProblem
      try {
        current = configNow()
        rootProblem = current.enabled === true ? workspaceRootProblem(current) : undefined
        if (rootProblem !== undefined) {
          log(`deny source=fs tool=${forLog(actor?.name)} target=${forLog(target?.displayPath)} reason=${forLog(rootProblem)}`)
        } else {
          const { root, cwd, widened } = resolveContext(actor)
          reason = evaluateTarget(target, current, { root, cwd, widened, canonicalRoot: canonicalRootOf(root) })
        }
      } catch (error) {
        log(`fs-intent.error ${forLog(error?.message ?? error)}`)
        return next()
      }
      if (rootProblem !== undefined) throw new Error(rootProblem)
      if (reason !== undefined) {
        // Same audit wording as the tool guard: `warn` keeps the write alive.
        const verdict = current.mode === 'warn' ? 'would-deny' : 'deny'
        log(`${verdict} source=fs tool=${forLog(actor?.name)} target=${forLog(target?.displayPath)} reason=${forLog(reason)}`)
        if (current.mode !== 'warn') throw new Error(reason)
      }
      return next()
    }
    if (typeof ctx.on === 'function') {
      ctx.on('fs/write-intent', fsGuard, { prepend: true })
      ctx.on('fs/edit-intent', fsGuard, { prepend: true })
    }

    // Third layer: turn-end sweep. Created unconditionally so enabling
    // `quarantine` from the settings page takes effect without a remount; the
    // watcher itself checks the live `enabled`/`quarantine` values per turn.
    if (typeof ctx.on === 'function') {
      const quarantine = createQuarantineWatcher({
        getConfig: configNow,
        log,
        resolveRoot: session => resolveContext({ agent: { session } }).root,
      })
      ctx.on('session/event', (session, event) => {
        quarantine.onSessionEvent(session, event)
      })
      // A session can leave the store mid-turn (abort, archive, subagent
      // teardown) without a `turn/end`. Releasing it here keeps one unbalanced
      // start from parking the root's active count above zero, which would
      // defer — and therefore silently disable — every later sweep on that root.
      ctx.on('session/disposed', session => {
        quarantine.onSessionDisposed(session)
      })
      // Prepare the temp dir on the same lifecycle event, after the quarantine
      // listener registered its baseline, so a freshly created tmp/ is part of
      // that snapshot and is never mistaken for a swept entry.
      ctx.on('session/event', (session, event) => preparer.onSessionEvent(session, event))
      if (typeof ctx.effect === 'function') {
        ctx.effect(
          () => () => {
            quarantine.dispose()
            preparer.dispose()
          },
          'root-temp-guard turn watchers teardown',
        )
      }
    }

    // With a pinned root there is no session yet to trigger `turn/start`, so
    // prepare it at mount too (the settings page's live values still apply).
    if (config.workspaceRoot.length > 0) void preparer.ensure(config.workspaceRoot)

    log(`plugin.mounted pid=${process.pid} mode=${config.mode} quarantine=${config.quarantine}`)
  } catch (error) {
    log(`plugin.error ${forLog(error?.message ?? error)}`)
  }
}

/**
 * The session's effective working directory: the mutable one the file tools use,
 * falling back to the immutable session header.
 * @param {any} ctx
 * @param {any} session
 * @returns {string | undefined}
 */
function resolveCwd(ctx, session) {
  if (session === undefined) return undefined
  try {
    const workingDirectory = ctx.get('workingDirectory')
    if (workingDirectory !== undefined && typeof workingDirectory.get === 'function') {
      const cwd = workingDirectory.get(session)
      if (typeof cwd === 'string' && cwd.length > 0) return cwd
    }
  } catch {
    /* fall back to the session header */
  }
  const cwd = session?.header?.cwd
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : undefined
}

/**
 * Whether `child` is a strict subdirectory of `parent`.
 *
 * Used to widen a workspace boundary that the Host moved into a subdirectory of
 * the Session's original directory back to that directory. Path prefixes are
 * compared with the platform's case rules, and `..` must be a whole segment
 * (a root-level entry named `.._tmp_x` is inside the workspace).
 * @param {string} child - the current workspace boundary.
 * @param {string} parent - the Session's original directory.
 * @returns {boolean}
 */
function isNestedInside(child, parent) {
  const fold = value => (process.platform === 'win32' ? value.toLowerCase() : value)
  const from = fold(path.resolve(parent))
  const to = fold(path.resolve(child))
  const relative = path.relative(from, to)
  if (relative.length === 0 || path.isAbsolute(relative)) return false
  return relative.split(/[\\/]+/, 1)[0] !== '..'
}

/**
 * Build an append-only audit log. Never throws.
 *
 * The destination is resolved on every write through `resolveFile`, so a
 * `logFile` change from the settings page takes effect immediately. The
 * per-path work (one-time size rotation, directory creation) is cached by path
 * and only redone when the resolved path changes — never `stat`ed per line.
 *
 * @param {() => string} resolveFile - returns the current absolute log file path.
 * @returns {(line: string) => void}
 */
function createLog(resolveFile) {
  /** Path whose one-time rotation already ran. */
  let rotatedFor = ''
  /** Directory already created for the current path. */
  let ensuredDir = ''
  return line => {
    let target = ''
    try {
      target = resolveFile()
    } catch {
      return
    }
    if (typeof target !== 'string' || target.length === 0) return
    try {
      if (rotatedFor !== target) {
        rotatedFor = target
        try {
          if (statSync(target).size > LOG_MAX_BYTES) renameSync(target, `${target}.1`)
        } catch {
          /* no log yet, or rotation failed: keep appending */
        }
      }
      const directory = dirname(target)
      if (ensuredDir !== directory) {
        mkdirSync(directory, { recursive: true })
        ensuredDir = directory
      }
      appendFileSync(target, `${new Date().toISOString()} ${line}\n`, 'utf8')
    } catch {
      /* swallow logging failures */
    }
  }
}

/**
 * One-line log-safe rendering: model-controlled text must not forge extra log
 * lines or blow up the file with control characters / unbounded length.
 * @param {unknown} value
 * @returns {string}
 */
function forLog(value) {
  return String(value ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .slice(0, 300)
}
