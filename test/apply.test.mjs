import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apply } from '../index.mjs'

/** Platform-neutral fixture root, so the suite also runs on POSIX. */
const ROOT = process.platform === 'win32' ? 'D:\\work\\repo' : '/home/user/repo'

// Mounting resolves the user-level state directory; point it at a throwaway home
// so the suite never writes into the developer's real `~/.dsh`.
process.env.DSH_HOME = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-home-'))

/**
 * Capture what apply() registers with a mocked context.
 * `options.get` overrides service lookup; `options.cwd` sets the current working
 * directory returned by the workingDirectory service; `options.rawConfig` passes
 * a custom (e.g. root-volatile, live) configuration object to apply().
 */
function mount(options = {}) {
  const captured = { guard: undefined, disposed: false, listeners: {} }
  const ctx = {
    tools: {
      guard(guard) {
        captured.guard = guard
        return () => {
          captured.disposed = true
        }
      },
    },
    get:
      options.get ??
      (service => {
        // DSH folds the session's current working directory into the resolved
        // policy root, so the fake mirrors that behaviour.
        if (service === 'sandboxPolicy') {
          return { resolve: () => ({ workspaceRoot: options.sandboxRoot ?? options.cwd ?? ROOT }) }
        }
        if (service === 'workingDirectory') return { get: () => options.cwd ?? ROOT }
        return undefined
      }),
    on(name, listener) {
      ;(captured.listeners[name] ??= []).push(listener)
    },
  }
  const rawConfig = options.rawConfig ?? { logFile: 'state/apply-test.log', ...(options.config ?? {}) }
  apply(ctx, rawConfig)
  return captured
}

function exec(name, args) {
  return { name, arguments: args, agent: { session: { header: { cwd: ROOT } } } }
}

test('apply registers one global guard that denies root temp paths', () => {
  const { guard } = mount()
  assert.equal(typeof guard, 'function')
  assert.match(guard(exec('write', { file_path: '_tmp_probe/x.txt', content: 'x' })), /_tmp_probe/)
  assert.match(guard(exec('pwsh', { command: 'mkdir _tmp_probe' })), /_tmp_probe/)
})

test('apply guard allows tmp/ and ordinary repository paths', () => {
  const { guard } = mount()
  assert.equal(guard(exec('write', { file_path: 'tmp/20261103-x/a.txt' })), undefined)
  assert.equal(guard(exec('write', { file_path: 'AGENTS.md' })), undefined)
  assert.equal(guard(exec('pwsh', { command: 'mkdir tmp/20261103-x' })), undefined)
})

test('guard falls back to session.header.cwd when services are absent', () => {
  const { guard } = mount({ get: () => undefined })
  assert.match(guard(exec('write', { file_path: '_tmp_probe/x.txt' })), /_tmp_probe/)
})

test('C1: workingDirectory cwd is used as the relative-path base', () => {
  const { guard } = mount({ cwd: path.join(ROOT, 'tmp') })
  assert.match(guard(exec('write', { file_path: '../_tmp_x/a.txt' })), /_tmp_x/)
  assert.equal(guard(exec('write', { file_path: '20261103-x/out.txt' })), undefined)
})

test('0.3: a cwd-following sandbox root does not move the workspace boundary', () => {
  const cwd = path.join(ROOT, 'tmp')
  const { guard } = mount({ cwd })
  // DSH 0.3 resolves the sandbox workspace root to the session's CURRENT
  // directory, which is inside the allowed tmp dir; judging the root from that
  // value would miss a temp entry created back at the real workspace root.
  assert.match(guard(exec('write', { file_path: '../_tmp_x/a.txt' })), /_tmp_x/)
  assert.match(guard(exec('write', { file_path: '../build.log' })), /build\.log/)
  // A temp-named file that stays inside the allowed tmp dir remains legal.
  assert.equal(guard(exec('write', { file_path: '_tmp_x/a.txt' })), undefined)
  // The same boundary applies to the resolved-target layer.
  const { listeners } = mount({ cwd })
  assert.throws(
    () =>
      listeners['fs/write-intent'][0](
        { displayPath: path.join(ROOT, '_tmp_x', 'a.txt'), targetKey: path.join(ROOT, '_tmp_x', 'a.txt') },
        exec('write', {}),
        () => 'ok',
      ),
    /_tmp_x/,
  )
})

test('0.3: a worktree boundary outside the original directory stays authoritative', () => {
  const worktree = process.platform === 'win32' ? 'D:\\work\\repo-wt' : '/home/user/repo-wt'
  const { guard } = mount({ cwd: worktree, sandboxRoot: worktree })
  const session = { header: { cwd: ROOT } }
  const call = (name, args) => ({ name, arguments: args, agent: { session } })
  // The Session works in the worktree, so temp entries at the worktree root are
  // denied even though the original project is a different directory.
  assert.match(guard(call('write', { file_path: '_tmp_x/a.txt' })), /_tmp_x/)
  assert.equal(guard(call('write', { file_path: 'tmp/20261103-x/a.txt' })), undefined)
  // A temp entry back at the original project is not the current boundary.
  assert.equal(guard(call('write', { file_path: path.join(ROOT, '_tmp_x', 'a.txt') })), undefined)
})

test('B2: a session moved into a temp-named subdirectory keeps its workspace usable', () => {
  // root = the session's original directory, cwd = its temp-named subdirectory
  // (D:/proj + D:/proj/tmp-wt), i.e. exactly the widened-boundary case.
  const cwd = path.join(ROOT, 'tmp-wt')
  const { guard, listeners } = mount({ cwd, sandboxRoot: cwd })
  // Everything below the subdirectory is legal: the old code denied the whole
  // subtree because the root-level name of the boundary looks like a temp entry.
  assert.equal(guard(exec('write', { file_path: 'src/a.ts' })), undefined)
  assert.equal(guard(exec('write', { file_path: 'notes.md' })), undefined)
  assert.equal(guard(exec('pwsh', { command: 'New-Item x.txt' })), undefined)
  // Entries at the real workspace root are still denied.
  assert.match(guard(exec('write', { file_path: path.join(ROOT, 'x.tmp') })), /x\.tmp/)
  assert.match(guard(exec('write', { file_path: '../x.tmp' })), /x\.tmp/)
  assert.match(guard(exec('write', { file_path: '../_tmp_x/a.txt' })), /_tmp_x/)
  // The resolved-target layer agrees.
  const allowed = { displayPath: path.join(cwd, 'src', 'a.ts'), targetKey: path.join(cwd, 'src', 'a.ts') }
  assert.equal(listeners['fs/write-intent'][0](allowed, exec('write', {}), () => 'ok'), 'ok')
  const denied = { displayPath: path.join(ROOT, '_tmp_x', 'a.txt'), targetKey: path.join(ROOT, '_tmp_x', 'a.txt') }
  assert.throws(() => listeners['fs/write-intent'][0](denied, exec('write', {}), () => 'ok'), /_tmp_x/)
})

test('config.workspaceRoot overrides the session-resolved root', () => {
  const pinned = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-pinned-'))
  try {
    const { guard } = mount({ get: () => undefined, config: { workspaceRoot: pinned } })
    assert.match(guard(exec('write', { file_path: path.join(pinned, '_tmp_x', 'a.txt') })), /_tmp_x/)
    // The session cwd is no longer the boundary in pinned-root mode.
    assert.equal(guard(exec('write', { file_path: 'tmp/20261103-x/a.txt' })), undefined)
  } finally {
    rmSync(pinned, { recursive: true, force: true })
  }
})

test('an unusable pinned workspaceRoot fails closed for tool and fs layers', () => {
  const missing = path.join(tmpdir(), `root-temp-guard-missing-${process.pid}-${Date.now()}`)
  const logFile = path.join(tmpdir(), `root-temp-guard-root-${process.pid}-${Date.now()}.log`)
  try {
    const { guard, listeners } = mount({ get: () => undefined, config: { workspaceRoot: missing, logFile } })
    assert.match(guard(exec('write', { file_path: 'ordinary.txt' })), /workspaceRoot is unavailable/)
    assert.throws(
      () =>
        listeners['fs/write-intent'][0](
          { displayPath: path.join(missing, 'ordinary.txt'), targetKey: path.join(missing, 'ordinary.txt') },
          exec('write', {}),
          () => 'ok',
        ),
      /workspaceRoot is unavailable/,
    )
    assert.match(readFileSync(logFile, 'utf8'), /deny source=tool.*workspaceRoot is unavailable/)
    assert.match(readFileSync(logFile, 'utf8'), /deny source=fs.*workspaceRoot is unavailable/)
  } finally {
    rmSync(missing, { recursive: true, force: true })
    rmSync(logFile, { force: true })
  }
})
test('enabled=false still wins over an unusable pinned workspaceRoot', () => {
  const missing = path.join(tmpdir(), `root-temp-guard-disabled-${process.pid}-${Date.now()}`)
  const { guard, listeners } = mount({
    get: () => undefined,
    config: { enabled: false, workspaceRoot: missing },
  })
  assert.equal(guard(exec('write', { file_path: 'ordinary.txt' })), undefined)
  assert.equal(
    listeners['fs/write-intent'][0](
      { displayPath: path.join(missing, 'ordinary.txt'), targetKey: path.join(missing, 'ordinary.txt') },
      exec('write', {}),
      () => 'ok',
    ),
    'ok',
  )
})
test('guard fails open when the evaluator throws', () => {
  const { guard } = mount()
  const hostile = {
    get name() {
      throw new Error('boom')
    },
    arguments: { file_path: '_tmp_x/a.txt' },
    agent: { session: { header: { cwd: ROOT } } },
  }
  assert.equal(guard(hostile), undefined)
})

test('fs-intent listeners are registered and veto resolved temp targets', () => {
  const { listeners } = mount()
  assert.equal(typeof listeners['fs/write-intent']?.[0], 'function')
  assert.equal(typeof listeners['fs/edit-intent']?.[0], 'function')

  let nextCalled = false
  const next = () => {
    nextCalled = true
    return 'default-intent'
  }
  const actor = exec('write', {})
  const bad = {
    displayPath: path.join(ROOT, 'tmp', 'link', '_tmp_x', 'a.txt'),
    targetKey: path.join(ROOT, '_tmp_x', 'a.txt'),
  }
  assert.throws(() => listeners['fs/write-intent'][0](bad, actor, next), /_tmp_x/)
  assert.equal(nextCalled, false)

  const good = {
    displayPath: path.join(ROOT, 'tmp', '20261103-x', 'a.txt'),
    targetKey: path.join(ROOT, 'tmp', '20261103-x', 'a.txt'),
  }
  assert.equal(listeners['fs/write-intent'][0](good, actor, next), 'default-intent')
  assert.equal(nextCalled, true)
})

test('warn mode logs would-deny but allows both layers', () => {
  const logFile = path.join(tmpdir(), `root-temp-guard-warn-${process.pid}-${Date.now()}.log`)
  let nextCalled = false
  const { guard, listeners } = mount({ config: { mode: 'warn', logFile } })
  assert.equal(guard(exec('write', { file_path: '_tmp_x/a.txt' })), undefined)
  const value = listeners['fs/write-intent'][0](
    { displayPath: path.join(ROOT, '_tmp_x', 'a.txt'), targetKey: path.join(ROOT, '_tmp_x', 'a.txt') },
    exec('write', {}),
    () => {
      nextCalled = true
      return 'ok'
    },
  )
  assert.equal(value, 'ok')
  assert.equal(nextCalled, true)

  // The audit line must not claim a denial for a call that was allowed.
  const logged = readFileSync(logFile, 'utf8')
  assert.match(logged, /would-deny source=tool/)
  assert.match(logged, /would-deny source=fs/)
  assert.equal(/\bdeny source=/.test(logged.replace(/would-deny/g, '')), false)
  rmSync(logFile, { force: true })
})

test('deny mode logs a plain deny for the same call', () => {
  const logFile = path.join(tmpdir(), `root-temp-guard-deny-${process.pid}-${Date.now()}.log`)
  const { guard } = mount({ config: { logFile } })
  assert.match(guard(exec('write', { file_path: '_tmp_x/a.txt' })), /_tmp_x/)

  const logged = readFileSync(logFile, 'utf8')
  assert.match(logged, /deny source=tool/)
  assert.equal(logged.includes('would-deny'), false)
  rmSync(logFile, { force: true })
})

test('B3: a logFile change takes effect immediately, without a remount', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-logfile-'))
  try {
    const first = path.join(dir, 'first.log')
    const second = path.join(dir, 'nested', 'second.log')
    // What the loader passes for the root-volatile Config schema: a stable ref
    // whose value the settings page swaps in place.
    const live = {
      value: { logFile: first },
      get() {
        return this.value
      },
    }
    const { guard } = mount({ rawConfig: live })
    assert.match(guard(exec('write', { file_path: '_tmp_a/a.txt' })), /_tmp_a/)
    assert.match(readFileSync(first, 'utf8'), /deny source=tool.*_tmp_a/)

    live.value = { logFile: second }
    assert.match(guard(exec('write', { file_path: '_tmp_b/a.txt' })), /_tmp_b/)
    const moved = readFileSync(second, 'utf8')
    assert.match(moved, /deny source=tool.*_tmp_b/)
    // The previous destination is not written to any more.
    assert.equal(readFileSync(first, 'utf8').includes('_tmp_b'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('B3: config warnings are re-emitted after loader/volatile-update', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-warnings-'))
  try {
    const logFile = path.join(dir, 'volatile.log')
    const live = {
      value: { logFile, mode: 'bogus' },
      get() {
        return this.value
      },
    }
    const { listeners } = mount({ rawConfig: live })
    const warningLines = () =>
      readFileSync(logFile, 'utf8')
        .split('\n')
        .filter(line => line.includes('config.warning'))
    assert.equal(warningLines().some(line => line.includes('mode')), true)

    // The settings page commits a volatile-only change: the warning set is
    // recomputed and logged again instead of leaving the old line as the truth.
    const before = warningLines().length
    live.value = { logFile, mode: 'bogus', enabled: 'yes' }
    const listener = listeners['loader/volatile-update']?.[0]
    assert.equal(typeof listener, 'function')
    listener()
    assert.equal(warningLines().length > before, true)
    assert.equal(warningLines().some(line => line.includes('enabled')), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('quarantine watcher subscribes to session/event and session/disposed; quarantine:off is checked live', () => {
  const { listeners } = mount()
  assert.equal(typeof listeners['session/event']?.[0], 'function')
  // A session that leaves the store mid-turn must release its root, or the
  // sweep on that root stays deferred for the rest of the process.
  assert.equal(typeof listeners['session/disposed']?.[0], 'function')

  // The watcher is always registered so enabling quarantine from the settings
  // page works without a remount; it decides per turn from the live config.
  const off = mount({ config: { quarantine: 'off' } })
  assert.equal(typeof off.listeners['session/event']?.[0], 'function')
})

test('lifecycle: registers through ctx.effect and disposes the guard with the plugin', () => {
  const events = []
  const fiberDisposers = []
  const ctx = {
    tools: {
      guard() {
        events.push('guard')
        return () => {
          events.push('unregistered')
        }
      },
    },
    get: () => undefined,
    on: () => {},
    effect(execute) {
      events.push('effect')
      fiberDisposers.push(execute())
      return () => {}
    },
  }
  apply(ctx, { logFile: 'state/apply-test.log' })
  assert.deepEqual(events.slice(0, 2), ['effect', 'guard'])
  for (const dispose of fiberDisposers) {
    if (typeof dispose === 'function') dispose()
    if (typeof dispose === 'function') dispose() // idempotent: must not run twice
  }
  assert.equal(events.filter(name => name === 'unregistered').length, 1)
})

test('enabled:false makes every gate allow (live config, no remount needed)', () => {
  const { guard, listeners } = mount({ config: { enabled: false } })
  assert.equal(typeof guard, 'function')
  assert.equal(guard(exec('write', { file_path: '_tmp_x/a.txt' })), undefined)
  const pre = listeners['tools/pre-execute'][0]
  let nextCalled = false
  pre(exec('write', { file_path: '_tmp_x/a.txt' }), () => {
    nextCalled = true
    return Promise.resolve({ kind: 'allow' })
  })
  assert.equal(nextCalled, true)
})

test('volatile config is read live so the settings page applies without remounting', () => {
  const captured = {}
  const listeners = {}
  const ctx = {
    tools: {
      guard(guard) {
        captured.guard = guard
        return () => {}
      },
    },
    get: service => {
      if (service === 'sandboxPolicy') return { resolve: () => ({ workspaceRoot: ROOT }) }
      if (service === 'workingDirectory') return { get: () => ROOT }
      return undefined
    },
    on(name, listener) {
      ;(listeners[name] ??= []).push(listener)
    },
    effect(execute) {
      execute()
    },
  }
  // What the loader passes for a root-volatile Config schema.
  const live = {
    value: { logFile: 'state/apply-test.log' },
    get() {
      return this.value
    },
  }
  apply(ctx, live)
  assert.match(captured.guard(exec('write', { file_path: '_tmp_live/a.txt' })), /_tmp_live/)

  live.value = { logFile: 'state/apply-test.log', enabled: false }
  assert.equal(captured.guard(exec('write', { file_path: '_tmp_live/a.txt' })), undefined)
})

test('0.2.2: tools/pre-execute denies temp creation before the approval prompt', async () => {
  const { listeners } = mount()
  const pre = listeners['tools/pre-execute']?.[0]
  assert.equal(typeof pre, 'function')

  const deny = pre(exec('write', { file_path: '_tmp_x/a.txt' }), () => Promise.resolve({ kind: 'allow' }))
  assert.equal(deny.kind, 'deny')
  assert.match(deny.reason, /_tmp_x/)

  const allow = await pre(exec('write', { file_path: 'docs/a.md' }), () => Promise.resolve({ kind: 'allow' }))
  assert.deepEqual(allow, { kind: 'allow' })
})

test('0.2.2: pre-execute honors warn mode; guard still covers apply_patch', async () => {
  const pre = mount({ config: { mode: 'warn' } }).listeners['tools/pre-execute'][0]
  let nextCalled = false
  const warned = await pre(exec('write', { file_path: '_tmp_x/a.txt' }), () => {
    nextCalled = true
    return { kind: 'allow' }
  })
  assert.deepEqual(warned, { kind: 'allow' })
  assert.equal(nextCalled, true)

  const { guard } = mount()
  const patch = '*** Begin Patch\n*** Add File: _tmp_probe/x.txt\n+1\n*** End Patch'
  assert.match(guard(exec('apply_patch', { input: patch })), /_tmp_probe/)
})

test('turn/start prepares a real workspace root: tmp/ plus a .gitignore entry', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-apply-'))
  try {
    mkdirSync(path.join(root, '.git'))
    const { listeners } = mount({ cwd: root, sandboxRoot: root })
    const session = { id: 'session-prepare', header: { cwd: root } }
    for (const listener of listeners['session/event']) {
      await listener(session, { type: 'turn/start' })
    }
    assert.equal(existsSync(path.join(root, 'tmp')), true)
    assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), '/tmp/\n')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a denied call prepares the workspace root as a side effect', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-deny-prepare-'))
  try {
    mkdirSync(path.join(root, '.git'))
    const { guard } = mount({ cwd: root, sandboxRoot: root })
    // The denial happens in the same turn as the first attempt, before any
    // later turn/start, so the lazy preparation must run too.
    assert.match(guard(exec('write', { file_path: '_tmp_probe/x.txt' })), /_tmp_probe/)
    // The temp dir is created before the ignore file, so wait for the last step.
    await waitFor(() => existsSync(path.join(root, '.gitignore')))
    assert.equal(existsSync(path.join(root, 'tmp')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/** Poll a condition for up to two seconds (the preparation is fire-and-forget). */
async function waitFor(predicate) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail('condition was not met in time')
}
