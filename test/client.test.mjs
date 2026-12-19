import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CLIENT_SOURCE = readFileSync(`${ROOT}/lib/client.js`, 'utf8')

/**
 * Minimal React stand-in: enough to execute the page module without a DOM.
 * Hook calls are counted so a regression to conditional hooks (a render that
 * skips them, then renders more of them) is visible in this suite.
 */
function makeReactStub() {
  const hooks = { useState: 0, useEffect: 0 }
  return {
    hooks,
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    useState(initial) {
      hooks.useState += 1
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect() {
      hooks.useEffect += 1
    },
  }
}

/** Execute the client bundle in the DSH bundle format and return its module. */
function loadClientModule() {
  let registration
  const window = {
    __ModuleLoader__: {
      load(entry) {
        registration = entry
      },
    },
  }
  // The bundle is a plain script that calls window.__ModuleLoader__.load.
  new Function('window', CLIENT_SOURCE)(window)
  assert.ok(registration, 'client bundle must register a module')
  assert.equal(registration.id, 'dsh-root-temp-guard')
  const react = makeReactStub()
  const required = []
  const exports = registration.factory(specifier => {
    required.push(specifier)
    if (specifier === 'react') return react
    throw new Error(`unexpected require: ${specifier}`)
  })
  return { exports, required, react }
}

/** A stand-in for the shared `configForms` controller of this row's namespace. */
function makeFormController(value) {
  const snapshot = {
    status: value === undefined ? 'loading' : 'ready',
    value,
    writable: true,
    revision: value === undefined ? undefined : 1,
    base: undefined,
    user: undefined,
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    mutate: async () => true,
    set: async () => true,
    unset: async () => true,
  }
}

const READY_VALUE = {
  enabled: true,
  mode: 'deny',
  tmpDirName: 'tmp',
  quarantine: 'strict',
  quarantineDirName: '_quarantine',
  allowRootNames: [],
  denyNamePatterns: ['^tmp'],
  denyFileExtensions: ['.log'],
  extraWriteTools: [],
  extraShellTools: [],
  workspaceRoot: '',
  logFile: '',
  reasonTemplate: '',
}

/** Apply the client module against a mocked client context and return its registrations. */
function mountClient(formController) {
  const { exports, react } = loadClientModule()
  const registered = []
  const dictionaries = []
  const namespaces = []
  const events = []
  const ctx = {
    locale: {
      bind: () => key => key,
      register: (ns, dict) => {
        dictionaries.push({ ns, dict })
        return () => {}
      },
    },
    configForms: {
      whileServed(list, register) {
        namespaces.push(list)
        return register(new Set(list))
      },
      get: id => {
        assert.equal(id, 'root-temp-guard')
        return formController
      },
    },
    slots: {
      inject(name, callback) {
        events.push(`inject:${name}`)
        return callback()
      },
      register(options, component) {
        registered.push({ options, component })
        return () => {}
      },
    },
    effect(effect) {
      events.push('effect')
      effect()
    },
  }
  exports.apply(ctx)
  return { exports, registered, dictionaries, namespaces, events, react }
}

test('client bundle registers the settings section and the row page, never plugins.item', () => {
  const { exports, registered, dictionaries, namespaces } = mountClient(makeFormController(READY_VALUE))
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(exports.inject, ['slots', 'locale', 'configForms'])

  assert.equal(registered.length, 2)
  const section = registered.find(entry => entry.options.name === 'settings.section')
  const row = registered.find(entry => entry.options.name === 'plugins.row.config')
  assert.ok(section, 'settings.section is the 0.3 settings entry an absolute-path insert gets')
  assert.ok(row, 'plugins.row.config registration is required for installed bundles')
  // `plugins.item` is reserved for the official settings pages.
  assert.equal(registered.some(entry => entry.options.name === 'plugins.item'), false)
  // 0.3.0-rc.1 never declared a `settings.plugins.tab` slot; an inject on an
  // unknown key would never register anything.
  assert.equal(registered.some(entry => entry.options.name === 'settings.plugins.tab'), false)

  assert.equal(section.options.id, 'root-temp-guard')
  assert.equal(section.options.order, 200)
  assert.equal(typeof section.options.label, 'function')
  // `settings.section` takes only id/order/label; the label thunk localizes.
  assert.equal(Object.hasOwn(section.options, 'locale'), false)
  assert.equal(row.options.key, 'dsh-root-temp-guard#root-temp-guard')
  assert.equal(row.options.locale, 'settings.root-temp-guard')
  assert.deepEqual(namespaces, [['root-temp-guard'], ['root-temp-guard']])
  assert.equal(dictionaries.length, 1)
  assert.equal(typeof dictionaries[0].dict.zh.field_enabled, 'string')
  assert.equal(typeof dictionaries[0].dict.en.field_enabled, 'string')
})

test('settings page renders fields and a summary view without a DOM', () => {
  const { registered } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key
  const form = {
    state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE },
    mutate: async () => true,
  }

  const summary = page({ view: 'summary', t, form })
  assert.equal(summary, 'summary')

  const tree = page({ view: 'page', t, form })
  assert.equal(tree.type, 'section')
  const rendered = JSON.stringify(tree)
  assert.match(rendered, /"key":"mode"/)
  assert.match(rendered, /"key":"tmpDirName"/)
  assert.match(rendered, /"key":"reasonTemplate"/)
})

test('settings page keeps its hook order across the loading → ready transition', () => {
  const { registered, react } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key

  // First render: the Host settings document has not arrived yet. The page
  // must still call every hook, otherwise the later ready render throws
  // "Rendered more hooks than during the previous render" in the real client.
  const loading = page({ view: 'page', t, form: undefined })
  assert.equal(loading.type, 'p')
  assert.equal(react.hooks.useState, 6)
  assert.equal(react.hooks.useEffect, 2)

  // Same instance, one render later: the form arrives.
  const form = { state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE }, mutate: async () => true }
  const ready = page({ view: 'page', t, form })
  assert.equal(ready.type, 'section')
  assert.equal(react.hooks.useState, 12)
  assert.equal(react.hooks.useEffect, 4)

  // The unavailable branch (served but undecodable) also keeps the same count.
  const broken = page({ view: 'page', t, form: { state: { status: 'ready', writable: true, revision: 2, value: undefined }, mutate: async () => true } })
  assert.equal(broken.type, 'p')
  assert.equal(react.hooks.useState, 18)
})

test('settings section reads the shared configForms controller itself', () => {
  const controller = makeFormController(READY_VALUE)
  const { registered, react } = mountClient(controller)
  const section = registered.find(entry => entry.options.name === 'settings.section').component
  const element = section({ close: () => {} })
  assert.equal(element.type.name, 'SettingsPage')
  assert.equal(element.props.form.state.value.tmpDirName, 'tmp')
  assert.equal(typeof element.props.form.mutate, 'function')
  assert.equal(react.hooks.useState >= 1, true, 'the section subscribes to the shared form')
})

test('settings page shows the update panel and checks the Host route', async () => {
  const { registered } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key
  const form = {
    state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE },
    mutate: async () => true,
  }
  const tree = page({ view: 'page', t, form })
  assert.match(JSON.stringify(tree), /update_title/)

  const buttons = []
  walk(tree, node => {
    if (node?.type === 'button') buttons.push(node)
  })
  const check = buttons.find(button => (button.children ?? []).includes('update_check'))
  assert.ok(check, 'the Check for updates button must render')

  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    return {
      ok: true,
      json: async () => ({ installed: '0.9.3', mode: 'git', latest: 'main +0', updateAvailable: false, canApply: false }),
    }
  }
  try {
    await check.props.onClick()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, '/root-temp-guard/update?force=1')
  } finally {
    globalThis.fetch = original
  }
})

test('market helpers use the dsh-market v1 update API', async () => {
  const { exports } = loadClientModule()
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options })
    if (url === '/dsh-market/api/v1/capabilities') {
      return {
        ok: true,
        json: async () => ({
          schema: 'dsh-market/update-api/v1',
          marketVersion: '1.88.1',
          features: { check: true, update: true },
          restart: { supported: false, managedBy: 'desktop-host' },
        }),
      }
    }
    if (url.startsWith('/dsh-market/api/v1/updates?name=')) {
      return {
        ok: true,
        json: async () => ({
          schema: 'dsh-market/update-api/v1',
          package: {
            name: 'dsh-root-temp-guard',
            installedVersion: '0.9.3',
            latestVersion: '0.9.4',
            updateAvailable: true,
          },
        }),
      }
    }
    if (url === '/dsh-market/api/v1/updates') {
      return {
        ok: true,
        json: async () => ({ operation: { operationId: 'boot-update-1', state: 'running' } }),
      }
    }
    if (url.startsWith('/dsh-market/api/v1/operations?operationId=')) {
      return {
        ok: true,
        json: async () => ({ operation: { operationId: 'boot-update-1', state: 'succeeded' } }),
      }
    }
    if (url === '/dsh-market/api/v1/restart') {
      return { ok: true, json: async () => ({ result: { restarted: true } }) }
    }
    if (url === '/dsh-market/api/v1/rollback') {
      return {
        ok: true,
        json: async () => ({ operation: { operationId: 'boot-update-1', state: 'rolled-back' } }),
      }
    }
    throw new Error(`unexpected fetch: ${url}`)
  }
  try {
    const capabilities = await exports.__market.readMarketCapabilities({ force: true })
    assert.equal(capabilities.marketVersion, '1.88.1')
    assert.equal(capabilities.restart.supported, false)

    const pkg = await exports.__market.readMarketPackage(true)
    assert.equal(pkg.installed, '0.9.3')
    assert.equal(pkg.latest, '0.9.4')
    assert.equal(pkg.updateAvailable, true)
    assert.equal(pkg.source, 'market')

    const operation = await exports.__market.postMarketUpdate(true)
    assert.equal(operation.operationId, 'boot-update-1')
    const posted = calls.find(call => call.url === '/dsh-market/api/v1/updates' && call.options?.method === 'POST')
    assert.deepEqual(JSON.parse(posted.options.body), { packageName: 'dsh-root-temp-guard', force: true })

    // Drain is only sent when asked for; the Market's default is reject.
    await exports.__market.postMarketUpdate(false, { drain: true })
    const drained = calls.filter(call => call.url === '/dsh-market/api/v1/updates' && call.options?.method === 'POST').at(-1)
    assert.deepEqual(JSON.parse(drained.options.body), { packageName: 'dsh-root-temp-guard', busyPolicy: 'drain' })

    const finished = await exports.__market.readMarketOperation('boot-update-1')
    assert.equal(finished.state, 'succeeded')

    await exports.__market.requestMarketRestart()
    assert.equal(calls.filter(call => call.url === '/dsh-market/api/v1/restart').length, 1)

    const rolled = await exports.__market.postMarketRollback('boot-update-1')
    assert.equal(rolled.state, 'rolled-back')
    const rolledCall = calls.find(call => call.url === '/dsh-market/api/v1/rollback')
    assert.deepEqual(JSON.parse(rolledCall.options.body), { operationId: 'boot-update-1' })

    assert.equal(exports.__market.isTerminalOperation(finished), true)
    assert.equal(exports.__market.isTerminalOperation({ state: 'running' }), false)
  } finally {
    globalThis.fetch = original
  }
})

test('a bundle install prefers the Market check when its API is available', async () => {
  const { registered } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key
  const form = {
    state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE },
    mutate: async () => true,
  }
  const tree = page({ view: 'page', t, form })
  const buttons = []
  walk(tree, node => {
    if (node?.type === 'button') buttons.push(node)
  })
  const check = buttons.find(button => (button.children ?? []).includes('update_check'))
  assert.ok(check)

  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async url => {
    calls.push(url)
    if (url.startsWith('/root-temp-guard/update')) {
      return {
        ok: true,
        json: async () => ({
          installed: '0.9.3',
          mode: 'bundle',
          source: 'registry',
          latest: '0.9.3',
          updateAvailable: false,
          canApply: false,
        }),
      }
    }
    if (url === '/dsh-market/api/v1/capabilities') {
      return {
        ok: true,
        json: async () => ({ schema: 'dsh-market/update-api/v1', features: { check: true }, restart: { supported: false } }),
      }
    }
    if (url.startsWith('/dsh-market/api/v1/updates?name=')) {
      return {
        ok: true,
        json: async () => ({
          package: { installedVersion: '0.9.3', latestVersion: '0.9.4', updateAvailable: true },
        }),
      }
    }
    throw new Error(`unexpected fetch: ${url}`)
  }
  try {
    await check.props.onClick()
    assert.equal(calls.some(url => url === '/dsh-market/api/v1/capabilities'), true)
    assert.equal(calls.some(url => url.startsWith('/dsh-market/api/v1/updates?name=')), true)
  } finally {
    globalThis.fetch = original
  }
})

/** Visit every element in a React-element tree produced by the test stub. */
function walk(node, visit) {
  if (node === null || typeof node !== 'object') return
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}
