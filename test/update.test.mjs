import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  UPDATE_PATH,
  compareVersions,
  createUpdateController,
  createUpdateHandler,
  isLoopbackHost,
  isNewer,
  registerUpdateRoute,
} from '../lib/update.mjs'

/** Create a temporary plugin directory whose package.json carries `version`. */
function pluginDir(version = '0.9.3') {
  const dir = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-update-'))
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-root-temp-guard', version }), 'utf8')
  return dir
}

/**
 * A profile whose `node_modules` holds this package — the layout a bundle
 * install has. Returns the profile root and the installed package directory.
 */
function installedLayout(version = '0.9.3') {
  const profile = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-profile-'))
  const dir = path.join(profile, 'node_modules', 'dsh-root-temp-guard')
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-root-temp-guard', version }), 'utf8')
  return { profile, dir, cleanup: () => rmSync(profile, { recursive: true, force: true }) }
}

/** Git stub: answers by the exact argument string and records every call. */
function gitStub(table) {
  const calls = []
  const run = async args => {
    const key = args.join(' ')
    calls.push(key)
    const value = table[key]
    if (value === undefined) return { ok: false, code: 1, stdout: '', stderr: `unexpected git ${key}` }
    if (typeof value === 'function') return await value()
    if (value !== null && typeof value === 'object') return value
    return { ok: true, code: 0, stdout: value, stderr: '' }
  }
  run.calls = calls
  return run
}

/** Minimal ServerResponse stand-in. */
function makeRes() {
  return {
    statusCode: undefined,
    headers: undefined,
    body: '',
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers
    },
    end(body) {
      if (body !== undefined) this.body = String(body)
    },
  }
}

function payloadOf(res) {
  return JSON.parse(res.body)
}

function tempManager(overrides = {}) {
  return {
    listBundles: async () => [],
    listVersions: async () => ({ status: 'listed', installed: '0.9.3', versions: [{ version: '0.9.4' }] }),
    updateBundle: async () => ({ result: { application: 'applied' } }),
    registries: async () => ({ registry: 'https://registry.npmjs.org' }),
    ...overrides,
  }
}

test('compareVersions / isNewer follow SemVer precedence', () => {
  assert.equal(compareVersions('0.9.3', '0.9.3'), 0)
  assert.equal(compareVersions('0.9.10', '0.9.9'), 1)
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1)
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1)
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), -1)
  assert.equal(compareVersions('1.0.0-rc.2', '1.0.0-rc.10'), -1)
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-1'), 1)
  assert.equal(isNewer('0.9.4', '0.9.3'), true)
  assert.equal(isNewer('0.9.3', '0.9.3'), false)
  assert.equal(isNewer('', '0.9.3'), false)
})

test('isLoopbackHost matches the Host loopback rule', () => {
  for (const host of ['127.0.0.1', '127.5.5.5', '::1', '[::1]', '::ffff:127.0.0.1', 'localhost']) {
    assert.equal(isLoopbackHost(host), true, host)
  }
  for (const host of ['0.0.0.0', '::', '::ffff:8.8.8.8', '192.168.1.5', '10.0.0.1', '', undefined]) {
    assert.equal(isLoopbackHost(host), false, String(host))
  }
})

test('git status reports the upstream distance and a clean work tree', async () => {
  const dir = pluginDir('0.9.3')
  const git = gitStub({
    'rev-parse --is-inside-work-tree': 'true\n',
    'fetch --quiet': '',
    'rev-parse --abbrev-ref HEAD': 'main\n',
    'rev-parse --abbrev-ref @{u}': 'origin/main\n',
    'rev-list --count HEAD..@{u}': '2\n',
    'status --porcelain --untracked-files=no': '',
    'remote get-url origin': 'git@github.com:lizhijie429/dsh-root-temp-guard.git\n',
    'rev-parse --short HEAD': 'abc1234\n',
  })
  try {
    const controller = createUpdateController({ pluginDir: dir, gitRunner: git, getPluginManager: () => undefined })
    const status = await controller.status({ force: true })
    assert.equal(status.mode, 'git')
    assert.equal(status.installed, '0.9.3')
    assert.equal(status.behind, 2)
    assert.equal(status.dirty, false)
    assert.equal(status.updateAvailable, true)
    assert.equal(status.canApply, true)
    assert.equal(status.branch, 'main')
    assert.equal(status.remote, 'git@github.com:lizhijie429/dsh-root-temp-guard.git')
    assert.equal(status.reason, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a dirty git work tree blocks the update', async () => {
  const dir = pluginDir('0.9.3')
  const git = gitStub({
    'rev-parse --is-inside-work-tree': 'true\n',
    'fetch --quiet': '',
    'rev-parse --abbrev-ref HEAD': 'main\n',
    'rev-parse --abbrev-ref @{u}': 'origin/main\n',
    'rev-list --count HEAD..@{u}': '1\n',
    'status --porcelain --untracked-files=no': ' M index.mjs\n',
    'remote get-url origin': 'origin\n',
    'rev-parse --short HEAD': 'abc1234\n',
  })
  try {
    const controller = createUpdateController({ pluginDir: dir, gitRunner: git, getPluginManager: () => undefined })
    const status = await controller.status({ force: true })
    assert.equal(status.dirty, true)
    assert.equal(status.updateAvailable, true)
    assert.equal(status.canApply, false)
    assert.equal(status.reason, 'dirty-working-tree')

    const applied = await controller.apply()
    assert.equal(applied.ok, false)
    assert.equal(applied.reason, 'dirty-working-tree')
    assert.equal(git.calls.includes('pull --ff-only'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a failed git fetch reports offline and offers no update', async () => {
  const dir = pluginDir('0.9.3')
  const git = gitStub({
    'rev-parse --is-inside-work-tree': 'true\n',
    'fetch --quiet': { ok: false, code: 128, stdout: '', stderr: 'could not resolve host' },
    'rev-parse --abbrev-ref HEAD': 'main\n',
    'rev-parse --abbrev-ref @{u}': 'origin/main\n',
    'rev-list --count HEAD..@{u}': '1\n',
    'status --porcelain --untracked-files=no': '',
    'remote get-url origin': 'origin\n',
    'rev-parse --short HEAD': 'abc1234\n',
  })
  try {
    const controller = createUpdateController({ pluginDir: dir, gitRunner: git, getPluginManager: () => undefined })
    const status = await controller.status({ force: true })
    assert.equal(status.reason, 'offline')
    assert.equal(status.canApply, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('git apply fast-forwards and reports the restart', async () => {
  const dir = pluginDir('0.9.3')
  const git = gitStub({
    'rev-parse --is-inside-work-tree': 'true\n',
    'fetch --quiet': '',
    'rev-parse --abbrev-ref HEAD': 'main\n',
    'rev-parse --abbrev-ref @{u}': 'origin/main\n',
    'rev-list --count HEAD..@{u}': '3\n',
    'status --porcelain --untracked-files=no': '',
    'remote get-url origin': 'origin\n',
    'rev-parse --short HEAD': 'abc1234\n',
    'pull --ff-only': async () => {
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'dsh-root-temp-guard', version: '0.9.4' }), 'utf8')
      return { ok: true, code: 0, stdout: 'Fast-forward\n index.mjs | 2 +-\n', stderr: '' }
    },
  })
  try {
    const controller = createUpdateController({ pluginDir: dir, gitRunner: git, getPluginManager: () => undefined })
    const applied = await controller.apply()
    assert.equal(applied.ok, true)
    assert.equal(applied.from, '0.9.3')
    assert.equal(applied.to, '0.9.4')
    assert.equal(applied.application, 'restart-required')
    assert.equal(git.calls.includes('pull --ff-only'), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('bundle install: status and update go through the plugin manager', async () => {
  const layout = installedLayout('0.9.3')
  const calls = []
  const manager = tempManager({
    listBundles: async options => {
      assert.deepEqual(options, { names: ['dsh-root-temp-guard'] })
      return [{ name: 'dsh-root-temp-guard', installed: true, version: '0.9.3', source: 'dsh-root-temp-guard@^0.9.3', update: 'registry' }]
    },
    listVersions: async () => ({ status: 'listed', installed: '0.9.3', versions: [{ version: '0.9.4' }] }),
    updateBundle: async (name, version) => {
      calls.push([name, version])
      return { result: { application: 'applied' } }
    },
  })
  try {
    const controller = createUpdateController({
      pluginDir: layout.dir,
      profileDir: layout.profile,
      gitRunner: gitStub({}),
      getPluginManager: () => manager,
    })
    const status = await controller.status({ force: true })
    assert.equal(status.mode, 'bundle')
    assert.equal(status.installed, '0.9.3')
    assert.equal(status.latest, '0.9.4')
    assert.equal(status.updateAvailable, true)
    assert.equal(status.canApply, true)

    const applied = await controller.apply()
    assert.equal(applied.ok, true)
    assert.equal(applied.application, 'applied')
    assert.deepEqual(calls, [['dsh-root-temp-guard', '0.9.4']])
  } finally {
    layout.cleanup()
  }
})

test('a path-inserted copy is never updated as the profile npm dependency', async () => {
  const profileDir = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-profile-'))
  const installedDir = path.join(profileDir, 'node_modules', 'dsh-root-temp-guard')
  mkdirSync(installedDir, { recursive: true })
  writeFileSync(path.join(installedDir, 'package.json'), JSON.stringify({ name: 'dsh-root-temp-guard', version: '0.9.2' }), 'utf8')
  const runningDir = pluginDir('0.9.3')
  const manager = tempManager({
    listBundles: async () => [
      { name: 'dsh-root-temp-guard', installed: true, version: '0.9.2', source: 'dsh-root-temp-guard@0.9.2', update: 'registry' },
    ],
    listVersions: async () => ({ status: 'listed', installed: '0.9.2', versions: [{ version: '0.9.9' }] }),
  })
  try {
    const controller = createUpdateController({
      pluginDir: runningDir,
      profileDir,
      gitRunner: gitStub({ 'rev-parse --is-inside-work-tree': { ok: false, code: 128, stdout: '', stderr: 'not a repository' } }),
      getPluginManager: () => manager,
      fetchImpl: async () => ({ ok: true, json: async () => ({ version: '0.9.3' }) }),
    })
    const status = await controller.status({ force: true })
    // The running code lives outside the profile install, so the npm dependency
    // must not be offered as its update target.
    assert.equal(status.mode, 'path')
    assert.equal(status.installed, '0.9.3')
  } finally {
    rmSync(runningDir, { recursive: true, force: true })
    rmSync(profileDir, { recursive: true, force: true })
  }
})

test('a git-sourced bundle is not updated in place', async () => {
  const layout = installedLayout('0.9.3')
  const manager = tempManager({
    listBundles: async () => [{ name: 'dsh-root-temp-guard', installed: true, source: 'git+https://x/y#abc', update: 'git' }],
  })
  try {
    const controller = createUpdateController({
      pluginDir: layout.dir,
      profileDir: layout.profile,
      gitRunner: gitStub({}),
      getPluginManager: () => manager,
    })
    const status = await controller.status({ force: true })
    assert.equal(status.mode, 'bundle')
    assert.equal(status.canApply, false)
    assert.equal(status.reason, 'use-plugins-page')
  } finally {
    layout.cleanup()
  }
})

test('a failed plugin-manager update is reported as a failure, not a restart', async () => {
  const layout = installedLayout('0.9.3')
  const manager = tempManager({
    listBundles: async () => [{ name: 'dsh-root-temp-guard', installed: true, version: '0.9.3', source: 'x', update: 'registry' }],
    updateBundle: async () => ({
      from: '0.9.3',
      to: '0.9.4',
      step: 'install',
      result: { changed: false, application: 'failed', stage: 'install', target: 'dsh-root-temp-guard', error: { code: 'incompatible-version' } },
    }),
  })
  try {
    const controller = createUpdateController({
      pluginDir: layout.dir,
      profileDir: layout.profile,
      gitRunner: gitStub({}),
      getPluginManager: () => manager,
    })
    const applied = await controller.apply()
    assert.equal(applied.ok, false)
    assert.equal(applied.reason, 'update-failed')
    assert.equal(applied.message, 'incompatible-version')
  } finally {
    layout.cleanup()
  }
})

test('directory install reports the registry release but cannot apply it', async () => {
  const dir = pluginDir('0.9.3')
  const fetchImpl = async url => {
    assert.equal(url, 'https://registry.npmjs.org/dsh-root-temp-guard/latest')
    return { ok: true, json: async () => ({ version: '0.9.5' }) }
  }
  try {
    const controller = createUpdateController({
      pluginDir: dir,
      gitRunner: gitStub({ 'rev-parse --is-inside-work-tree': { ok: false, code: 128, stdout: '', stderr: 'not a repository' } }),
      getPluginManager: () => undefined,
      fetchImpl,
    })
    const status = await controller.status({ force: true })
    assert.equal(status.mode, 'path')
    assert.equal(status.latest, '0.9.5')
    assert.equal(status.updateAvailable, true)
    assert.equal(status.canApply, false)
    assert.equal(status.reason, 'not-updatable')
    const applied = await controller.apply()
    assert.equal(applied.ok, false)
    assert.equal(applied.reason, 'not-updatable')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('handler: GET reports status only to an admitted peer', async () => {
  const dir = pluginDir('0.9.3')
  const controller = createUpdateController({
    pluginDir: dir,
    gitRunner: gitStub({ 'rev-parse --is-inside-work-tree': { ok: false, code: 128, stdout: '', stderr: 'no' } }),
    getPluginManager: () => undefined,
    fetchImpl: async () => ({ ok: true, json: async () => ({ version: '0.9.4' }) }),
  })
  try {
    const handler = createUpdateHandler({ controller, webServer: { protocol: 'http:' } })
    const denied = makeRes()
    await handler({ method: 'GET', url: '/root-temp-guard/update', headers: {} }, denied, undefined)
    assert.equal(denied.statusCode, 401)

    const ok = makeRes()
    await handler({ method: 'GET', url: '/root-temp-guard/update?force=1', headers: {} }, ok, { id: 'peer' })
    assert.equal(ok.statusCode, 200)
    assert.equal(payloadOf(ok).installed, '0.9.3')
    assert.equal(payloadOf(ok).latest, '0.9.4')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('handler: POST requires the intent header and a same-origin request', async () => {
  const dir = pluginDir('0.9.3')
  let applied = 0
  const controller = {
    status: async () => ({ installed: '0.9.3', mode: 'path', updateAvailable: false, canApply: false }),
    apply: async () => {
      applied += 1
      return { ok: true, from: '0.9.3', to: '0.9.4', application: 'restart-required' }
    },
  }
  try {
    const handler = createUpdateHandler({ controller, webServer: { protocol: 'http:' } })

    const missing = makeRes()
    await handler(
      { method: 'POST', url: UPDATE_PATH, headers: { host: '127.0.0.1:3000' } },
      missing,
      { id: 'peer' },
    )
    assert.equal(missing.statusCode, 400)
    assert.equal(payloadOf(missing).reason, 'missing-intent')
    assert.equal(applied, 0)

    const crossOrigin = makeRes()
    await handler(
      {
        method: 'POST',
        url: UPDATE_PATH,
        headers: { host: '127.0.0.1:3000', origin: 'https://evil.example', 'x-root-temp-guard-update': '1' },
      },
      crossOrigin,
      { id: 'peer' },
    )
    assert.equal(crossOrigin.statusCode, 403)
    assert.equal(applied, 0)

    const accepted = makeRes()
    await handler(
      {
        method: 'POST',
        url: UPDATE_PATH,
        headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-root-temp-guard-update': '1' },
      },
      accepted,
      { id: 'peer' },
    )
    assert.equal(accepted.statusCode, 200)
    assert.equal(payloadOf(accepted).ok, true)
    assert.equal(applied, 1)

    const method = makeRes()
    await handler({ method: 'PUT', url: UPDATE_PATH, headers: {} }, method, { id: 'peer' })
    assert.equal(method.statusCode, 405)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('route registration is loopback-only and declares required auth', () => {
  const registered = []
  const effects = []
  const makeCtx = host => ({
    inject(names, callback) {
      assert.deepEqual(names, ['webServer'])
      callback({
        webServer: {
          host,
          protocol: 'http:',
          register(route) {
            registered.push(route)
            return () => {}
          },
        },
        effect(factory) {
          effects.push(factory)
          factory()
        },
      })
    },
  })

  registerUpdateRoute(makeCtx('0.0.0.0'), { controller: { status: async () => ({}), apply: async () => ({}) } })
  assert.equal(registered.length, 0)

  registerUpdateRoute(makeCtx('127.0.0.1'), { controller: { status: async () => ({}), apply: async () => ({}) } })
  assert.equal(registered.length, 1)
  assert.equal(registered[0].kind, 'exact')
  assert.equal(registered[0].path, UPDATE_PATH)
  assert.equal(registered[0].auth, 'required')
  assert.equal(typeof registered[0].handler, 'function')
  assert.equal(effects.length, 1)
})
