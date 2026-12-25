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
  const primitives = {
    Menu: function DshMenu() { return null },
    IconChevronDownOutlineRegular: function DshChevronDown() { return null },
  }
  const required = []
  const exports = registration.factory(specifier => {
    required.push(specifier)
    if (specifier === 'react') return react
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    throw new Error(`unexpected require: ${specifier}`)
  })
  return { exports, required, react, primitives }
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
  const listeners = new Set()
  return {
    snapshot,
    notify: () => { for (const listener of [...listeners]) listener() },
    getSnapshot: () => snapshot,
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mutate: async () => true,
    set: async () => true,
    unset: async () => true,
  }
}

const READY_VALUE = {
  enabled: true,
  showInSettings: true,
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
        const entry = { options, component }
        registered.push(entry)
        return () => {
          const index = registered.indexOf(entry)
          if (index !== -1) registered.splice(index, 1)
        }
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

test('client bundle registers the row page always and the opted-in settings section, never plugins.item', () => {
  const { exports, registered, dictionaries, namespaces } = mountClient(makeFormController(READY_VALUE))
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(exports.inject, ['slots', 'locale', 'configForms'])

  assert.equal(registered.length, 3)
  const section = registered.find(entry => entry.options.name === 'settings.section')
  const row = registered.find(entry => entry.options.name === 'plugins.row.config')
  const icon = registered.find(entry => entry.options.name === 'settings.section.icon')
  assert.ok(section, 'settings.section is the opted-in 0.3 settings entry')
  assert.ok(row, 'plugins.row.config registration is required for installed bundles')
  assert.ok(icon, 'settings.section.icon gives the navigation entry its artwork')
  // `plugins.item` is reserved for the official settings pages.
  assert.equal(registered.some(entry => entry.options.name === 'plugins.item'), false)
  // 0.3.0-rc.1 never declared a `settings.plugins.tab` slot; an inject on an
  // unknown key would never register anything.
  assert.equal(registered.some(entry => entry.options.name === 'settings.plugins.tab'), false)

  assert.equal(section.options.id, 'root-temp-guard')
  assert.equal(section.options.order, 70)
  assert.equal(typeof section.options.label, 'function')
  // `settings.section` takes only id/order/label; the label thunk localizes.
  assert.equal(Object.hasOwn(section.options, 'locale'), false)
  assert.equal(row.options.key, 'dsh-root-temp-guard#root-temp-guard')
  assert.equal(row.options.locale, 'settings.root-temp-guard')
  assert.equal(icon.options.id, 'root-temp-guard', 'the icon id must match the section id')
  const renderedIcon = icon.component({ size: 22, active: true })
  assert.equal(renderedIcon.type, 'span')
  assert.equal(renderedIcon.props.style.width, 22)
  assert.equal(renderedIcon.props.style.opacity, undefined, 'the shell owns active/inactive icon colour')
  const iconHtml = renderedIcon.props.dangerouslySetInnerHTML.__html
  assert.match(iconHtml, /<svg/)
  assert.match(iconHtml, /viewBox="0 0 16 16"/)
  assert.match(iconHtml, /stroke="currentColor"/)
  assert.doesNotMatch(iconHtml, /linearGradient|fill="url\(/)
  assert.deepEqual(namespaces, [['root-temp-guard'], ['root-temp-guard']])
  assert.equal(dictionaries.length, 1)
  assert.equal(typeof dictionaries[0].dict.zh.field_enabled, 'string')
  assert.equal(typeof dictionaries[0].dict.en.field_enabled, 'string')
})

test('the DSH Settings entry is hidden by default and follows showInSettings live', () => {
  const controller = makeFormController({ ...READY_VALUE, showInSettings: false })
  const { registered } = mountClient(controller)
  assert.equal(registered.length, 1)
  assert.equal(registered[0].options.name, 'plugins.row.config')
  assert.equal(registered.some(entry => entry.options.name === 'settings.section'), false)
  assert.equal(registered.some(entry => entry.options.name === 'settings.section.icon'), false)

  controller.snapshot.value = { ...READY_VALUE, showInSettings: true }
  controller.notify()
  assert.equal(registered.some(entry => entry.options.name === 'settings.section'), true)
  assert.equal(registered.some(entry => entry.options.name === 'settings.section.icon'), true)

  controller.snapshot.value = { ...READY_VALUE, showInSettings: false }
  controller.notify()
  assert.equal(registered.some(entry => entry.options.name === 'settings.section'), false)
  assert.equal(registered.some(entry => entry.options.name === 'plugins.row.config'), true)
})

test('B5: a host without configForms.whileServed mounts without throwing or registering', () => {
  const { exports } = loadClientModule()
  const registered = []
  const ctx = {
    locale: { bind: () => key => key, register: () => () => {} },
    configForms: {
      // No `whileServed`: the client cannot know when the namespace is served,
      // so both the row page and the settings section stay unregistered instead
      // of throwing during mount (a render-time crash would lose the page).
      get: () => makeFormController(READY_VALUE),
    },
    slots: {
      inject(_name, callback) {
        return callback()
      },
      register(options, component) {
        registered.push({ options, component })
        return () => {}
      },
    },
    effect(effect) {
      effect()
    },
  }
  assert.doesNotThrow(() => exports.apply(ctx))
  assert.equal(registered.length, 0)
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
  // The page follows the Push Privacy Guard layout: titled cards in a grid,
  // each with a one-line hint and label/control rows.
  assert.match(rendered, /"className":"rtg-grid"/)
  assert.match(rendered, /"className":"rtg-card"/)
  assert.match(rendered, /"className":"rtg-card-title"/)
  assert.match(rendered, /"className":"rtg-row"/)
  assert.match(rendered, /sections\.basics/)
  assert.match(rendered, /sections\.advanced/)
  // A page-level stylesheet carries the theme-token CSS.
  assert.match(rendered, /--dsw-alias-border-l1/)
  // The Plugins row page sits under the package name/description the host
  // already renders, so it must not repeat the title and subtitle.
  assert.equal(rendered.includes('"type":"h2"'), false)
})

test('field hints render as label tooltips backed by aria-describedby', () => {
  const { registered, dictionaries } = mountClient(makeFormController(READY_VALUE))
  const page = registered.find(entry => entry.options.name === 'plugins.row.config').component
  const zh = dictionaries[0].dict.zh
  const t = key => zh[key] ?? key
  const form = {
    state: { status: 'ready', writable: true, revision: 1, value: READY_VALUE },
    mutate: async () => true,
  }
  const rendered = JSON.stringify(renderRow(page, { view: 'page', t, form }))
  // The explanation moved from a hint line under the control into the label
  // tooltip; the control keeps pointing at the same text for screen readers.
  assert.match(rendered, /"className":"rtg-info"/)
  assert.match(rendered, /"className":"rtg-tip","id":"root-temp-guard-enabled-hint","role":"tooltip"/)
  assert.match(rendered, /"aria-describedby":"root-temp-guard-enabled-hint"/)
  assert.equal(rendered.includes(zh.field_enabled_hint), true)
  assert.equal(rendered.includes('"className":"rtg-hint"'), false)
  // The bubble is fixed and script-placed: an icon-centred absolute bubble is
  // clipped by the settings scroll pane as soon as the hint is wide.
  assert.match(rendered, /\.rtg-tip \{ position: fixed/)
  assert.match(rendered, /\.rtg-tip\[data-open\]/)
  assert.doesNotMatch(rendered, /\.rtg-info:hover \.rtg-tip/)
})

test('a hint bubble is clamped to the viewport and flips below its icon', () => {
  const { exports } = loadClientModule()
  const { tipPlacement } = exports.__settings
  const viewport = { width: 800, height: 600 }

  // A wide hint on a short label near the left edge: centring it on the icon
  // would push it past the pane edge, which used to cut the text off.
  assert.deepEqual(
    tipPlacement({ top: 240, bottom: 258, left: 40, width: 18 }, { width: 280, height: 54 }, viewport),
    { left: 8, top: 176, placement: 'above', arrow: 41 },
  )
  // Near the right edge it moves left instead of overflowing the window.
  assert.equal(
    tipPlacement({ top: 240, bottom: 258, left: 760, width: 18 }, { width: 280, height: 54 }, viewport).left,
    viewport.width - 280 - 8,
  )
  // The first row of a card has no room above the icon, so the bubble flips
  // below it rather than being clipped at the top of the pane.
  const flipped = tipPlacement({ top: 10, bottom: 28, left: 300, width: 18 }, { width: 280, height: 54 }, viewport)
  assert.equal(flipped.placement, 'below')
  assert.equal(flipped.top, 38)
  // A window narrower than the bubble shrinks the placement box instead of
  // letting the bubble run off-screen.
  const narrow = tipPlacement({ top: 240, bottom: 258, left: 100, width: 18 }, { width: 280, height: 54 }, { width: 200, height: 600 })
  assert.equal(narrow.left, 8)
  assert.ok(narrow.arrow >= 14 && narrow.arrow <= 200 - 8 - 14)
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
  const rendered = JSON.stringify(element.type(element.props))
  assert.match(rendered, /"type":"h2"/)
  assert.match(rendered, /"className":"rtg-badge"/)
  assert.match(rendered, /"className":"rtg-grid"/)
})

test('every field is grouped into exactly one section', () => {
  const { exports } = loadClientModule()
  const { fields, sections } = exports.__settings
  assert.ok(Array.isArray(fields) && fields.length === 16)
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

test('a draft mounted before the form arrives is seeded from the first Host value', () => {
  const { exports } = loadClientModule()
  const { toDraft, changedOps, shouldSeedDraft, sameDraft, defaults } = exports.__settings
  // The page mounted while `configForms` was loading: the draft holds defaults.
  const unseeded = toDraft(undefined)
  const hostValue = { ...defaults, tmpDirName: 'scratch', mode: 'warn' }
  // Without an explicit seed, `changedOps` would show the defaults as edits.
  assert.equal(changedOps(unseeded, hostValue).length > 0, true)
  // The seed rule ignores a missing value and fires exactly once.
  assert.equal(shouldSeedDraft(false, undefined), false)
  assert.equal(shouldSeedDraft(false, hostValue), true)
  assert.equal(shouldSeedDraft(true, hostValue), false)
  // Seeding normalizes the draft without a spurious state update.
  assert.equal(sameDraft(toDraft(hostValue), toDraft(hostValue)), true)
  assert.equal(sameDraft(unseeded, toDraft(hostValue)), false)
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
    denyFileExtensions: 'log',
    allowRootNames: 'nested/name',
  }
  const result = validateDraft(invalid, t)
  assert.equal(result.ok, false)
  for (const key of [
    'tmpDirName',
    'quarantineDirName',
    'denyNamePatterns',
    'workspaceRoot',
    'extraWriteTools',
    'denyFileExtensions',
    'allowRootNames',
  ]) {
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

test('settings page styles use only published DSH theme tokens', () => {
  const match = CLIENT_SOURCE.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(match, 'the page must ship its stylesheet')
  const css = match[1]
  const tokens = [...css.matchAll(/var\((--[a-z0-9-]+)/gi)].map(entry => entry[1])
  assert.equal(tokens.length > 0, true)
  // `--rtg-*` are page-local variables (the hint bubble's arrow offset); every
  // colour and theme value must still come from DSH's published theme set.
  const themeTokens = tokens.filter(token => !token.startsWith('--rtg-'))
  assert.equal(themeTokens.length > 0, true)
  for (const token of themeTokens) {
    assert.match(token, /^--dsw-(?:alias|specific|radius)-/, `${token} is not a published DSH theme token`)
  }
  // The old prefix never existed in 0.3; it forced light fallbacks in dark mode.
  assert.equal(css.includes('--dsw-color-'), false)
})

test('settings cards follow the DSH General Settings surface and spacing', () => {
  const match = CLIENT_SOURCE.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(match, 'the page must ship its stylesheet')
  const css = match[1]
  const card = css.match(/\.rtg-card \{[^}]*\}/)
  assert.ok(card, 'the page must style its section cards')
  assert.match(card[0], /border: 0\.5px solid var\(--dsw-alias-settings-card-stroke/)
  assert.match(card[0], /border-radius: var\(--dsw-radius-xl/)
  assert.match(card[0], /background: var\(--dsw-alias-settings-card-fill/)
  assert.match(card[0], /padding: 16px/)
  assert.equal(card[0].includes('border-radius: 14px'), false)
  const row = css.match(/\.rtg-row \{[^}]*\}/)
  assert.ok(row, 'the page must style its card rows')
  assert.match(row[0], /border-bottom: 0\.5px solid var\(--dsw-alias-border-l2/)
})

test('inputs and selects follow the DSH settings control styling', () => {
  const match = CLIENT_SOURCE.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(match, 'the page must ship its stylesheet')
  const css = match[1]
  const input = css.match(/\.rtg-input \{[^}]*\}/)
  assert.ok(input, 'the page must style text inputs')
  assert.match(input[0], /border: 0\.5px solid var\(--dsw-alias-border-l4/)
  const select = css.match(/\.rtg-select \{[^}]*\}/)
  assert.ok(select, 'the page must style the select trigger')
  assert.match(select[0], /--dsw-alias-bg-module-platform/)
  assert.match(select[0], /border-radius: var\(--dsw-radius-md/)
  const control = css.match(/\.rtg-control \{[^}]*\}/)
  assert.ok(control, 'the page must lay out its field controls')
  assert.match(control[0], /display: flex/)
  assert.match(control[0], /justify-content: flex-end/)
})

test('select popups use the shared DSH Menu primitive, not a native select', () => {
  assert.match(CLIENT_SOURCE, /require\('@deepseek-ai\/dsh-client-ui-primitives\/client'\)/)
  assert.match(CLIENT_SOURCE, /h\(\s*Menu,/)
  assert.match(CLIENT_SOURCE, /selectedId: value/)
  assert.match(CLIENT_SOURCE, /'aria-haspopup': 'menu'/)
  assert.doesNotMatch(CLIENT_SOURCE, /select\.rtg-input/)
  const match = CLIENT_SOURCE.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(match, 'the page must ship its stylesheet')
  const hover = match[1].match(/\.rtg-select:hover:not\(:disabled\) \{[^}]*\}/)
  assert.ok(hover, 'the page must style the select hover state')
  assert.match(hover[0], /--dsw-alias-interactive-bg-hover/)
})

test('the settings cards stack one block per row inside the narrow settings panel', () => {
  const match = CLIENT_SOURCE.match(/const CSS = `([\s\S]*?)`/)
  assert.ok(match, 'the page must ship its stylesheet')
  const grid = match[1].match(/\.rtg-grid \{[^}]*\}/)
  assert.ok(grid, 'the page must ship its card-grid rule')
  // The settings panel is roughly 580px wide while the viewport is not, so the
  // old width media query never collapsed this grid and labels wrapped
  // one character per line.
  assert.match(grid[0], /grid-template-columns: minmax\(0, 1fr\)/)
  assert.equal(grid[0].includes('repeat(2'), false)
})
