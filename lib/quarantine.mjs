/**
 * Turn-end quarantine sweep.
 *
 * Guard denials cover tool calls; a shell command that bypasses the heuristic
 * can still drop a root-level temp entry. This watcher snapshots the workspace
 * root and sweeps at the END of every turn:
 *   - the FIRST active session on a root snapshots it as the root baseline;
 *   - every later concurrent session snapshots it again as that session's own
 *     start snapshot (`turn/start` is the only moment we know what it inherited);
 *   - on `turn/end` / `session/disposed`, entries that did not exist at the root
 *     baseline, do not appear in the start snapshot of any session that is
 *     STILL ACTIVE, are not allow-listed and look like temp artifacts are moved
 *     into `<tmpDir>/<quarantineDirName>/<timestamp>-<name>`;
 *   - leftovers that exceeded the per-sweep cap (or whose rename failed) are
 *     remembered per root and retried by the next sweep.
 *
 * Concurrency: Agent Teams / workflow / several windows can run turns on the
 * same workspace root. Earlier versions waited for the LAST turn before
 * sweeping, which in practice deferred every sweep for the whole process (the
 * audit log had `quarantine.deferred` but never `quarantine.done`). The sweep
 * now runs at every turn end, but only for entries that appeared after EVERY
 * session that is active at that moment started. The safety invariant is:
 *
 *   an entry that already existed when another still-active session started is
 *   never moved while that session is active.
 *
 * The remaining (documented) window: a temp entry created by another session
 * AFTER that session started can be swept by the first turn that ends, because
 * the filesystem snapshot carries no author. See README "清扫语义".
 *
 * A session can also leave the store mid-turn (abort, archive, subagent
 * teardown). `onSessionDisposed` releases that session exactly like a turn end,
 * so one unbalanced `turn/start` cannot park a root's active count (or its
 * start snapshot) for the rest of the process.
 *
 * Safety:
 *   - baseline/snapshot readdir failure => the sweep is skipped for that root;
 *   - a start snapshot that cannot be read is treated as "cannot prove safety";
 *   - `mode: warn` only logs `would-move`;
 *   - failures are logged and never thrown into the session event loop.
 *
 * @module dsh-root-temp-guard/quarantine
 */

import { mkdir, readdir, rename } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { isAllowlistedRootName, isTempRootEntry } from './guard.mjs'

/** Upper bound on entries moved per sweep (a runaway sweep is worse than a mess). */
const MAX_MOVES_PER_TURN = 50

/** Upper bound on remembered leftovers per root (bounded memory; oldest dropped). */
const MAX_PENDING = 500

/**
 * Create the turn-end quarantine watcher.
 *
 * @param {object} options
 * @param {() => object} options.getConfig - current compiled config (live, so
 *   enabling/disabling or changing `quarantine` from the settings page applies
 *   without remounting the plugin).
 * @param {(line: string) => void} options.log - audit logger.
 * @param {(session: any) => string | undefined} options.resolveRoot - workspace root for a session.
 * @param {string} [options.platform] - platform override (tests).
 * @returns {{
 *   onSessionEvent: (session: any, event: any) => Promise<void> | undefined,
 *   onSessionDisposed: (session: any) => Promise<void> | undefined,
 *   dispose: () => void,
 * }}
 */
export function createQuarantineWatcher({ getConfig, log, resolveRoot, platform = process.platform }) {
  /**
   * root -> {
   *   baseline: Promise<Set<string>>,
   *   active: number,
   *   broken: boolean,
   *   sessions: Map<string, Promise<Set<string>>>, // start snapshot per active session
   * }
   */
  const roots = new Map()
  /** session id -> root */
  const sessionRoots = new Map()
  /** root -> names that were candidates but not moved yet (truncated / failed). */
  const pendingByRoot = new Map()

  const safeRoot = session => {
    try {
      const root = resolveRoot(session)
      return typeof root === 'string' && root.length > 0 ? root : undefined
    } catch (error) {
      log(`quarantine.root-failed error=${safeText(error?.message ?? error)}`)
      return undefined
    }
  }

  const sessionKey = session => String(session?.id ?? '')

  const snapshot = (root, label) =>
    readdir(root)
      .then(names => new Set(names))
      .catch(error => {
        log(`quarantine.${label}-failed root=${safeText(root)} error=${safeText(error?.message ?? error)}`)
        throw error
      })

  /** Collect the names a set of start snapshots saw; false when one is unreadable. */
  const excludeNames = async (target, snapshots) => {
    for (const pending of snapshots) {
      let names
      try {
        names = await pending
      } catch {
        return false // cannot prove these entries are safe to move
      }
      for (const name of names) target.add(name)
    }
    return true
  }

  const start = session => {
    const config = getConfig()
    if (!config || config.enabled !== true || config.quarantine !== 'strict') return undefined
    const root = safeRoot(session)
    const key = sessionKey(session)
    if (root === undefined || key.length === 0) return undefined
    if (sessionRoots.has(key)) return undefined // duplicate turn/start

    sessionRoots.set(key, root)
    let state = roots.get(root)
    if (state === undefined) {
      const baseline = snapshot(root, 'baseline')
      state = { baseline, active: 0, broken: false, sessions: new Map() }
      baseline.catch(() => {
        state.broken = true
      })
      roots.set(root, state)
    }
    // The first session reuses the root baseline; a later concurrent session
    // records what IT inherits, so those entries are never swept while it runs.
    let own = state.baseline
    if (state.sessions.size > 0) {
      own = snapshot(root, 'snapshot')
      own.catch(() => {
        state.broken = true
      })
    }
    state.sessions.set(key, own)
    state.active += 1
    return own.then(
      () => undefined,
      () => undefined,
    )
  }

  const finish = (session, cause) => {
    const key = sessionKey(session)
    const root = sessionRoots.get(key)
    if (root === undefined) return undefined // no matching turn/start
    sessionRoots.delete(key)

    const state = roots.get(root)
    if (state === undefined) return undefined
    state.sessions.delete(key)
    state.active = Math.max(0, state.active - 1)
    const last = state.active === 0
    // Sessions still holding this root: their start snapshots are the safety
    // boundary for this sweep. Captured before the state can be dropped.
    const others = [...state.sessions.values()]
    if (last) roots.delete(root)

    const config = getConfig()
    if (!config || config.enabled !== true || config.quarantine !== 'strict') {
      log(`quarantine.skipped root=${safeText(root)}`)
      return undefined
    }
    if (state.broken) {
      log(`quarantine.skipped root=${safeText(root)} reason=baseline-failed`)
      return undefined
    }
    return sweep(root, state, config, { others, cause, last }).catch(error => {
      log(`quarantine.failed error=${safeText(error?.message ?? error)}`)
    })
  }

  const sweep = async (root, state, config, { others, cause, last }) => {
    let baseline
    try {
      baseline = await state.baseline
    } catch {
      return // baseline unavailable: skip rather than sweep everything
    }
    if (state.broken) return

    // Entries another ACTIVE session saw when it started are not ours to move.
    const foreign = new Set()
    if (!(await excludeNames(foreign, others))) {
      log(`quarantine.skipped root=${safeText(root)} reason=active-snapshot-failed`)
      return
    }

    let entries
    try {
      entries = await readdir(root)
    } catch (error) {
      log(`quarantine.scan-failed root=${safeText(root)} error=${safeText(error?.message ?? error)}`)
      return
    }

    // A new session can start while this sweep was awaiting the filesystem.
    // Exclude what that session inherited as well before moving anything.
    const current = roots.get(root)
    if (current !== undefined && current !== state) {
      if (!(await excludeNames(foreign, [...current.sessions.values()]))) {
        log(`quarantine.skipped root=${safeText(root)} reason=active-snapshot-failed`)
        return
      }
    }

    const present = new Set(entries)
    const pending = pendingByRoot.get(root) ?? new Set()
    for (const name of [...pending]) if (!present.has(name)) pending.delete(name)

    const candidates = entries.filter(
      name =>
        !foreign.has(name) &&
        (pending.has(name) || !baseline.has(name)) &&
        !isAllowlistedRootName(name, config, platform) &&
        isTempRootEntry(name, config, platform),
    )
    if (candidates.length === 0) {
      if (last) pendingByRoot.delete(root)
      else logDeferred(root, state, cause)
      return
    }

    if (config.mode === 'warn') {
      log(`quarantine.would-move count=${candidates.length} names=${candidates.slice(0, 10).map(safeText).join(',')}`)
      return
    }

    const targetDir = path.join(root, config.tmpDirName, config.quarantineDirName)
    try {
      await mkdir(targetDir, { recursive: true })
    } catch (error) {
      log(`quarantine.mkdir-failed dir=${safeText(targetDir)} error=${safeText(error?.message ?? error)}`)
      return
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const batch = candidates.slice(0, MAX_MOVES_PER_TURN)
    let moved = 0
    for (const name of batch) {
      const from = path.join(root, name)
      const to = path.join(targetDir, `${stamp}-${name}`)
      try {
        await rename(from, to)
        moved += 1
        pending.delete(name)
        log(`quarantine.moved name=${safeText(name)} -> ${safeText(to)}`)
      } catch (error) {
        pending.add(name)
        log(`quarantine.move-failed name=${safeText(name)} error=${safeText(error?.message ?? error)}`)
      }
    }

    for (const name of candidates.slice(MAX_MOVES_PER_TURN)) pending.add(name)

    if (pending.size > MAX_PENDING) {
      // Drop the oldest overflow instead of growing without bound; they stay in
      // the root and the next baseline will treat them like pre-existing files.
      const overflow = pending.size - MAX_PENDING
      const iterator = pending.values()
      for (let index = 0; index < overflow; index += 1) pending.delete(iterator.next().value)
      log(`quarantine.pending-truncated size=${pending.size}`)
    }
    if (pending.size > 0) pendingByRoot.set(root, pending)
    else pendingByRoot.delete(root)

    if (candidates.length > MAX_MOVES_PER_TURN) {
      log(`quarantine.truncated count=${candidates.length} moved=${moved} pending=${pending.size}`)
    }
    log(
      `quarantine.done moved=${moved} pending=${pending.size} active=${state.active} cause=${cause} dir=${safeText(targetDir)}`,
    )
  }

  /** A concurrent turn ended with nothing provably-new to move. */
  const logDeferred = (root, state, cause) => {
    const remaining = []
    for (const [otherKey, otherRoot] of sessionRoots) {
      if (otherRoot === root) remaining.push(otherKey)
    }
    const shown = remaining.slice(0, 5).map(safeText).join(',')
    const suffix = remaining.length > 5 ? `+${remaining.length - 5}` : ''
    log(
      `quarantine.deferred root=${safeText(root)} active=${state.active} cause=${cause} sessions=${shown}${suffix}`,
    )
  }

  return {
    onSessionEvent(session, event) {
      try {
        if (event?.type === 'turn/start') return start(session)
        if (event?.type === 'turn/end') return finish(session, 'turn')
        return undefined
      } catch (error) {
        log(`quarantine.event-failed error=${safeText(error?.message ?? error)}`)
        return undefined
      }
    },
    /**
     * Release a session that left the store, including one disposed mid-turn
     * (abort, archive, subagent teardown). Without this the root's active count
     * and start snapshot never clear, so entries that appeared before it
     * started would stay excluded forever.
     * @param {any} session - the disposed session.
     */
    onSessionDisposed(session) {
      try {
        return finish(session, 'disposed')
      } catch (error) {
        log(`quarantine.dispose-failed error=${safeText(error?.message ?? error)}`)
        return undefined
      }
    },
    dispose() {
      roots.clear()
      sessionRoots.clear()
      pendingByRoot.clear()
    },
  }
}

/** One-line log-safe text. */
function safeText(value) {
  return String(value ?? '')
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .slice(0, 300)
}
