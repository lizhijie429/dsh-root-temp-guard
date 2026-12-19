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

/**
 * Render the row page wrapper the way React would: the registered component
 * returns a `SettingsPage` element, which is a plain function in this stub.
 */
function renderRow(component, props) {
  const element = component(props)
  if (element === null || typeof element !== 'object') return element
  if (element.type?.name === 'SettingsPage') return element.type(element.props)
  return element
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

test('settings page renders grouped sections with fields and a summary view', () => {
  const { registered } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key
  const form = {
    state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE },
    mutate: async () => true,
  }

  const summary = renderRow(page, { view: 'summary', t, form })
  assert.equal(summary, 'summary')

  const tree = renderRow(page, { view: 'page', t, form })
  assert.equal(tree.type, 'section')
  const rendered = JSON.stringify(tree)
  for (const key of ['enabled', 'mode', 'tmpDirName', 'reasonTemplate']) {
    assert.match(rendered, new RegExp(`"key":"${key}"`))
  }
  // The page follows the task-notifier layout: titled section cards with a hint.
  assert.match(rendered, /"className":"rtg-section"/)
  assert.match(rendered, /"className":"rtg-section-title"/)
  assert.match(rendered, /sections\.basics/)
  assert.match(rendered, /sections\.advanced/)
  // A page-level stylesheet carries the theme-token CSS.
  assert.match(rendered, /--dsw-alias-border-l1/)
  // The Plugins row page sits under the package name/description the host
  // already renders, so it must not repeat the title and subtitle.
  assert.equal(rendered.includes('"type":"h2"'), false)
})

test('settings page keeps its hook order across the loading → ready transition', () => {
  const { registered, react } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key

  // First render: the Host settings document has not arrived yet. The page
  // must still call every hook, otherwise the later ready render throws
  // "Rendered more hooks than during the previous render" in the real client.
  const loading = renderRow(page, { view: 'page', t, form: undefined })
  assert.equal(loading.type, 'section')
  assert.match(JSON.stringify(loading), /loading/)
  const baseline = { ...react.hooks }

  // Same instance, one render later: the form arrives. The hook delta must be
  // identical to the loading render instead of a fixed, brittle count.
  const form = { state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE }, mutate: async () => true }
  const ready = renderRow(page, { view: 'page', t, form })
  assert.equal(ready.type, 'section')
  assert.equal(react.hooks.useState - baseline.useState, baseline.useState)
  assert.equal(react.hooks.useEffect - baseline.useEffect, baseline.useEffect)

  // The unavailable branch (served but undecodable) also keeps the same count.
  const beforeBroken = { ...react.hooks }
  const broken = renderRow(page, { view: 'page', t, form: { state: { status: 'ready', writable: true, revision: 2, value: undefined }, mutate: async () => true } })
  assert.equal(broken.type, 'section')
  assert.equal(react.hooks.useState - beforeBroken.useState, baseline.useState)
})

test('settings section reads the shared configForms controller itself', () => {
  const controller = makeFormController(READY_VALUE)
  const { registered, react } = mountClient(controller)
  const section = registered.find(entry => entry.options.name === 'settings.section').component
  const element = section({ close: () => {} })
  assert.equal(element.type.name, 'SettingsPage')
  assert.equal(element.props.showHeader, true)
  assert.equal(element.props.form.state.value.tmpDirName, 'tmp')
  assert.equal(typeof element.props.form.mutate, 'function')
  assert.equal(react.hooks.useState >= 1, true, 'the section subscribes to the shared form')
  // The Settings seat has no host-owned title above it, so the page supplies
  // its own header there.
  assert.match(JSON.stringify(element.type(element.props)), /"type":"h2"/)
})

test('settings page shows the update panel and checks the Host route', async () => {
  const { registered } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const t = key => key
  const form = {
    state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE },
    mutate: async () => true,
  }
  const tree = renderRow(page, { view: 'page', t, form })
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

test('every field is grouped into exactly one section', () => {
  const { exports } = loadClientModule()
  const { fields, sections } = exports.__settings
  assert.ok(Array.isArray(fields) && fields.length === 15)
  const grouped = sections.flatMap(section => section.fields)
  assert.equal(grouped.length, fields.length)
  assert.equal(new Set(grouped).size, grouped.length)
  assert.deepEqual([...grouped].sort(), fields.map(field => field.key).sort())
  for (const section of sections) {
    assert.equal(typeof section.id, 'string')
    assert.equal(section.fields.length > 0, true)
  }
})

test('draft parsing uses host defaults and reports only real changes', () => {
  const { exports } = loadClientModule()
  const { toDraft, changedOps, defaults } = exports.__settings

  const empty = toDraft(undefined)
  assert.equal(empty.tmpDirName, 'tmp')
  assert.equal(empty.ensureTmpDir, true)
  assert.equal(empty.mode, 'deny')
  assert.equal(empty.denyNamePatterns.split('\n').length, 1)
  // Rendering the defaults must not look like unsaved edits over a missing form.
  assert.deepEqual(changedOps(empty, undefined), [])
  assert.deepEqual(changedOps(toDraft(defaults), defaults), [])

  const edited = { ...empty, tmpDirName: 'scratch', allowRootNames: 'build-tmp\ncache-tmp' }
  assert.deepEqual(changedOps(edited, undefined), [
    { op: 'set', path: ['tmpDirName'], value: 'scratch' },
    { op: 'set', path: ['allowRootNames'], value: ['build-tmp', 'cache-tmp'] },
  ])
})

test('a rejected save keeps the dirty draft instead of re-seeding it', () => {
  const { exports } = loadClientModule()
  const { toDraft, shouldReseedDraft, defaults } = exports.__settings
  const base = toDraft(defaults)
  const dirty = { ...base, tmpDirName: 'scratch' }

  // A landed save leaves the draft equal to the Host value: re-seed (normalizes).
  assert.equal(shouldReseedDraft(dirty, { ...defaults, tmpDirName: 'scratch' }, false), true)
  // A rejected save (or a conflict reload) leaves it dirty: keep the edits.
  assert.equal(shouldReseedDraft(dirty, defaults, false), false)
  // Restore defaults must re-seed even though the draft is dirty.
  assert.equal(shouldReseedDraft(dirty, defaults, true), true)
})

test('validation rejects values the host would silently normalize away', () => {
  const { exports } = loadClientModule()
  const { toDraft, validateDraft } = exports.__settings
  const t = key => key
  const base = toDraft(undefined)
  assert.equal(validateDraft(base, t).ok, true)

  const invalid = {
    ...base,
    tmpDirName: 'tmp/child',
    quarantineDirName: '..',
    denyNamePatterns: '^(ok)$\n(unclosed',
    workspaceRoot: 'relative/root',
    extraWriteTools: 'my tool',
  }
  const result = validateDraft(invalid, t)
  assert.equal(result.ok, false)
  for (const key of ['tmpDirName', 'quarantineDirName', 'denyNamePatterns', 'workspaceRoot', 'extraWriteTools']) {
    assert.equal(typeof result.errors[key], 'string', `${key} must report an error`)
  }
  // A Windows drive path and a POSIX path are both acceptable roots.
  for (const workspaceRoot of ['C:\\work\\repo', '/home/me/repo', '\\\\server\\share']) {
    assert.equal(validateDraft({ ...base, workspaceRoot }, t).ok, true, workspaceRoot)
  }
})

test('settings copy covers every section, hint and field in both languages', () => {
  const { dictionaries, exports } = mountClient(makeFormController(READY_VALUE))
  const { fields, sections } = exports.__settings
  for (const language of ['zh', 'en']) {
    const dict = dictionaries[0].dict[language]
    for (const section of sections) {
      assert.equal(typeof dict[`sections.${section.id}`], 'string', `${language} sections.${section.id}`)
      assert.equal(typeof dict[`sectionHints.${section.id}`], 'string', `${language} sectionHints.${section.id}`)
    }
    for (const field of fields) {
      assert.equal(typeof dict[`field_${field.key}`], 'string', `${language} field_${field.key}`)
      assert.equal(typeof dict[`field_${field.key}_hint`], 'string', `${language} field_${field.key}_hint`)
    }
    for (const key of ['save', 'saving', 'discard', 'reset', 'saved', 'invalid', 'unsaved', 'footer']) {
      assert.equal(typeof dict[key], 'string', `${language} ${key}`)
    }
  }
})

test('Chinese and English dictionaries expose the same keys', () => {
  const { dictionaries } = mountClient(makeFormController(READY_VALUE))
  const zhKeys = Object.keys(dictionaries[0].dict.zh).sort()
  const enKeys = Object.keys(dictionaries[0].dict.en).sort()
  assert.deepEqual(enKeys, zhKeys)
})

test('settings page styles use only published alias theme tokens', () => {
  const match = CLIENT_SOURCE.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(match, 'the page must ship its stylesheet')
  const css = match[1]
  const tokens = [...css.matchAll(/var\((--[a-z0-9-]+)/gi)].map(entry => entry[1])
  assert.equal(tokens.length > 0, true)
  for (const token of tokens) {
    assert.match(token, /^--dsw-alias-/, `${token} is not a published DSH theme token`)
  }
  // The old prefix never existed in 0.3; it forced light fallbacks in dark mode.
  assert.equal(css.includes('--dsw-color-'), false)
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
  const tree = renderRow(page, { view: 'page', t, form })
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
