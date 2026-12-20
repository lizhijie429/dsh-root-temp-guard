import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { normalizeConfig } from '../lib/guard.mjs'
import { createQuarantineWatcher } from '../lib/quarantine.mjs'

const IS_WIN = process.platform === 'win32'

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'guard-q-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

function makeWatcher(root, { mode, config = {} } = {}) {
  const logs = []
  const raw = { logFile: path.join(root, 'state.log'), ...(mode === undefined ? {} : { mode }), ...config }
  const pluginDir = path.join(root, 'plugin')
  let cfg = normalizeConfig(raw, pluginDir)
  const watcher = createQuarantineWatcher({
    getConfig: () => cfg,
    log: line => logs.push(line),
    resolveRoot: () => root,
  })
  const session = { id: 'session-test', header: { cwd: root } }
  return {
    watcher,
    logs,
    session,
    setConfig(patch) {
      Object.assign(raw, patch)
      cfg = normalizeConfig(raw, pluginDir)
    },
  }
}

const event = type => ({ type })

test('quarantine: new root temp entries are moved at turn end, pre-existing ones are not', async t => {
  const root = await fixture(t)
  await mkdir(path.join(root, 'tmp'), { recursive: true })
  await mkdir(path.join(root, '_tmp_old'), { recursive: true })
  await mkdir(path.join(root, 'docs'), { recursive: true })

  const { watcher, logs, session } = makeWatcher(root)
  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, '_tmp_new'))
  await writeFile(path.join(root, 'build.log'), 'x')

  await watcher.onSessionEvent(session, event('turn/end'))

  assert.equal(await exists(path.join(root, '_tmp_new')), false)
  assert.equal(await exists(path.join(root, 'build.log')), false)
  assert.equal(await exists(path.join(root, '_tmp_old')), true)
  assert.equal(await exists(path.join(root, 'docs')), true)

  const quarantine = path.join(root, 'tmp', '_quarantine')
  const moved = await readdir(quarantine)
  assert.equal(moved.length, 2)
  assert.equal(moved.some(name => name.endsWith('_tmp_new')), true)
  assert.equal(moved.some(name => name.endsWith('build.log')), true)
  assert.equal(logs.some(line => line.startsWith('quarantine.moved')), true)
  assert.equal(logs.some(line => line.startsWith('quarantine.done')), true)
})

test('quarantine: warn mode logs would-move without touching entries', async t => {
  const root = await fixture(t)
  const { watcher, logs, session } = makeWatcher(root, { mode: 'warn' })
  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, '_tmp_new'))

  await watcher.onSessionEvent(session, event('turn/end'))

  assert.equal(await exists(path.join(root, '_tmp_new')), true)
  assert.equal(logs.some(line => line.startsWith('quarantine.would-move')), true)
})

test('quarantine: allow-listed root entries and the unified temp dir are never swept', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root, { config: { allowRootNames: ['work'] } })
  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, 'work'))
  await mkdir(path.join(root, 'tmp'))

  await watcher.onSessionEvent(session, event('turn/end'))

  assert.equal(await exists(path.join(root, 'work')), true)
  assert.equal(await exists(path.join(root, 'tmp')), true)
})

test('quarantine: a missing baseline skips the sweep instead of moving everything', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root)
  // Simulate a turn/end without a matching turn/start (e.g. resumed session).
  await mkdir(path.join(root, '_tmp_new'))
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_new')), true)
})

test('quarantine: a session disposed mid-turn releases the root for the next sweep', async t => {
  const root = await fixture(t)
  const { watcher, logs, session } = makeWatcher(root)
  const abandoned = { id: 'session-abandoned', header: { cwd: root } }

  await watcher.onSessionEvent(session, event('turn/start'))
  // The leak appeared BEFORE the other session started, so it is part of what
  // that session inherited and must survive while it is active.
  await mkdir(path.join(root, '_tmp_leak'))
  await watcher.onSessionEvent(abandoned, event('turn/start'))

  // The first turn ends while the other session is still active: nothing moves,
  // and the deferred line names the session that keeps the root busy.
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_leak')), true)
  assert.equal(
    logs.some(line => line.startsWith('quarantine.deferred') && line.includes('cause=turn') && line.includes('session-abandoned')),
    true,
  )

  // The abandoned session never emits turn/end; dispose must release it,
  // otherwise its start snapshot keeps excluding the leak forever.
  await watcher.onSessionDisposed(abandoned)
  assert.equal(await exists(path.join(root, '_tmp_leak')), false)
  assert.equal(logs.some(line => line.startsWith('quarantine.moved')), true)
  assert.equal(logs.some(line => line.startsWith('quarantine.done') && line.includes('cause=disposed')), true)
})

test('quarantine: disposing a session without a tracked turn is a no-op', async t => {
  const root = await fixture(t)
  const { watcher, logs } = makeWatcher(root)
  const value = await watcher.onSessionDisposed({ id: 'never-started', header: { cwd: root } })
  assert.equal(value, undefined)
  assert.deepEqual(logs, [])
})

test('quarantine: dispose clears pending turns', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root)
  await watcher.onSessionEvent(session, event('turn/start'))
  watcher.dispose()
  await mkdir(path.join(root, '_tmp_new'))
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_new')), true)
})

test('quarantine: concurrent sessions sweep at every turn end instead of deferring forever', async t => {
  const root = await fixture(t)
  const { watcher, logs, session } = makeWatcher(root)
  const other = { id: 'session-other', header: { cwd: root } }

  await watcher.onSessionEvent(session, event('turn/start'))
  await watcher.onSessionEvent(other, event('turn/start'))
  await mkdir(path.join(root, '_tmp_other'))

  // The first turn ends while the other session is still active. The entry
  // appeared after BOTH sessions started, so it is swept right now: the old
  // "wait for the last turn" rule deferred every sweep for the whole process.
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_other')), false)
  const moved = await readdir(path.join(root, 'tmp', '_quarantine'))
  assert.equal(moved.some(name => name.endsWith('_tmp_other')), true)
  assert.equal(
    logs.some(line => line.startsWith('quarantine.done') && line.includes('moved=1') && line.includes('active=1')),
    true,
  )
  assert.equal(logs.some(line => line.startsWith('quarantine.deferred')), false)

  await watcher.onSessionEvent(other, event('turn/end'))
})

test('quarantine: entries that pre-date another active session are never moved', async t => {
  const root = await fixture(t)
  const { watcher, logs, session } = makeWatcher(root)
  const other = { id: 'session-other', header: { cwd: root } }

  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, '_tmp_before_other'))
  await watcher.onSessionEvent(other, event('turn/start'))
  await mkdir(path.join(root, '_tmp_after_other'))

  // Safety floor: `_tmp_before_other` already existed when `other` started, so
  // the first turn end may only move what appeared after every active start.
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_before_other')), true)
  assert.equal(await exists(path.join(root, '_tmp_after_other')), false)
  assert.equal(
    logs.some(line => line.startsWith('quarantine.done') && line.includes('moved=1')),
    true,
  )

  // The last turn ends with no other session active: the leftover is new
  // relative to the root baseline, so the final sweep clears it too.
  await watcher.onSessionEvent(other, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_before_other')), false)
  assert.equal((await readdir(path.join(root, 'tmp', '_quarantine'))).length, 2)
})

test('quarantine: two concurrent sessions create entries; the first sweep moves what is new to all', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root)
  const other = { id: 'session-other', header: { cwd: root } }

  await watcher.onSessionEvent(session, event('turn/start'))
  await watcher.onSessionEvent(other, event('turn/start'))
  await mkdir(path.join(root, '_tmp_a'))
  await mkdir(path.join(root, '_tmp_b'))

  // The filesystem snapshot carries no author, so entries created after BOTH
  // sessions started are swept by the first ending turn: that is the documented
  // trade-off of sweeping without waiting for the last turn.
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_a')), false)
  assert.equal(await exists(path.join(root, '_tmp_b')), false)
  assert.equal((await readdir(path.join(root, 'tmp', '_quarantine'))).length, 2)

  await watcher.onSessionEvent(other, event('turn/end'))
})

test('quarantine: leftovers over the per-sweep cap are retried by the next sweep', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root)
  await watcher.onSessionEvent(session, event('turn/start'))
  for (let index = 0; index < 60; index++) await mkdir(path.join(root, `_tmp_n${index}`))
  await watcher.onSessionEvent(session, event('turn/end'))

  assert.equal((await readdir(path.join(root, 'tmp', '_quarantine'))).length, 50)
  assert.equal((await readdir(root)).filter(name => name.startsWith('_tmp_n')).length, 10)

  await watcher.onSessionEvent(session, event('turn/start'))
  await watcher.onSessionEvent(session, event('turn/end'))

  assert.equal((await readdir(root)).filter(name => name.startsWith('_tmp_n')).length, 0)
  assert.equal((await readdir(path.join(root, 'tmp', '_quarantine'))).length, 60)
})

test('quarantine: enabled=false skips tracking and sweeping', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root, { config: { enabled: false } })
  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, '_tmp_off'))
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_off')), true)
  assert.equal(await exists(path.join(root, 'tmp')), false)
})

test('quarantine: disabling mid-turn skips the sweep for that turn', async t => {
  const root = await fixture(t)
  const { watcher, session, setConfig } = makeWatcher(root)
  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, '_tmp_late'))
  setConfig({ enabled: false })
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_late')), true)
})

test('quarantine: quarantine=off skips the sweep', async t => {
  const root = await fixture(t)
  const { watcher, session } = makeWatcher(root, { config: { quarantine: 'off' } })
  await watcher.onSessionEvent(session, event('turn/start'))
  await mkdir(path.join(root, '_tmp_off2'))
  await watcher.onSessionEvent(session, event('turn/end'))
  assert.equal(await exists(path.join(root, '_tmp_off2')), true)
})

async function exists(target) {
  try {
    const { stat } = await import('node:fs/promises')
    await stat(target)
    return true
  } catch {
    return false
  }
}
