import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createTmpPreparer,
  isIgnored,
} from '../lib/prepare.mjs'

const BASE = mkdtempSync(path.join(tmpdir(), 'root-temp-guard-prepare-'))

after(() => rmSync(BASE, { recursive: true, force: true }))

/** A fresh directory under the suite's scratch root. */
function fixture(name) {
  const dir = path.join(BASE, name)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Compiled config shaped like `normalizeConfig()` output. */
function config(overrides = {}) {
  return {
    enabled: true,
    ensureTmpDir: true,
    ensureGitignore: true,
    tmpDirName: 'tmp',
    ...overrides,
  }
}

/** Mount a preparer over a fixture root. */
function mount(root, { settings = {} } = {}) {
  const lines = []
  const preparer = createTmpPreparer({
    getConfig: () => config(settings),
    log: line => lines.push(line),
    resolveRoot: () => root,
  })
  return { preparer, lines }
}

test('creates the unified temp dir and a root .gitignore entry when both are missing', async () => {
  const root = fixture('fresh')
  const { preparer, lines } = mount(root)
  await preparer.ensure(root)

  assert.equal(statSync(path.join(root, 'tmp')).isDirectory(), true)
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), '/tmp/\n')
  assert.match(lines.join('\n'), /prepare\.tmpdir-created/)
  assert.match(lines.join('\n'), /prepare\.ignore-added/)
})

test('appends the temp dir without clobbering an existing .gitignore', async () => {
  const root = fixture('existing')
  writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n', 'utf8')
  const { preparer } = mount(root)
  await preparer.ensure(root)
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), 'node_modules/\n\n/tmp/\n')
})

test('preserves CRLF line endings when appending', async () => {
  const root = fixture('crlf')
  writeFileSync(path.join(root, '.gitignore'), 'node_modules/\r\n', 'utf8')
  const { preparer } = mount(root)
  await preparer.ensure(root)
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), 'node_modules/\r\n\r\n/tmp/\r\n')
})

test('is idempotent: an existing equivalent ignore pattern is left untouched', async () => {
  const root = fixture('already-ignored')
  const content = '# deps\nnode_modules/\n/tmp/\n'
  writeFileSync(path.join(root, '.gitignore'), content, 'utf8')
  const { preparer, lines } = mount(root)
  await preparer.ensure(root)
  await preparer.ensure(root)
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), content)
  assert.equal(/\bprepare\.ignore-added\b/.test(lines.join('\n')), false)
})

test('follows a custom tmpDirName', async () => {
  const root = fixture('custom-name')
  const { preparer } = mount(root, { settings: { tmpDirName: 'scratchpad' } })
  await preparer.ensure(root)
  assert.equal(statSync(path.join(root, 'scratchpad')).isDirectory(), true)
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), '/scratchpad/\n')
})

test('the two toggles are independent', async () => {
  const noDir = fixture('toggle-dir')
  await mount(noDir, { settings: { ensureTmpDir: false } }).preparer.ensure(noDir)
  assert.throws(() => statSync(path.join(noDir, 'tmp')))
  assert.equal(readFileSync(path.join(noDir, '.gitignore'), 'utf8'), '/tmp/\n')

  const noIgnore = fixture('toggle-ignore')
  await mount(noIgnore, { settings: { ensureGitignore: false } }).preparer.ensure(noIgnore)
  assert.equal(statSync(path.join(noIgnore, 'tmp')).isDirectory(), true)
  assert.throws(() => statSync(path.join(noIgnore, '.gitignore')))
})

test('creates the ignore file even before the directory is a Git repository', async () => {
  const root = fixture('no-repo')
  const { preparer } = mount(root)
  await preparer.ensure(root)
  await preparer.ensure(root)
  assert.equal(statSync(path.join(root, 'tmp')).isDirectory(), true)
  assert.equal(readFileSync(path.join(root, '.gitignore'), 'utf8'), '/tmp/\n')
})

test('a disabled guard prepares nothing', async () => {
  const root = fixture('disabled')
  const { preparer } = mount(root, { settings: { enabled: false } })
  await preparer.ensure(root)
  assert.throws(() => statSync(path.join(root, 'tmp')))
  assert.throws(() => statSync(path.join(root, '.gitignore')))
})

test('concurrent sessions on one root share a single preparation', async () => {
  const root = fixture('concurrent')
  const { preparer, lines } = mount(root)
  await Promise.all([preparer.ensure(root), preparer.ensure(root), preparer.ensure(root)])
  assert.equal(lines.filter(line => line.startsWith('prepare.tmpdir-created')).length, 1)
  assert.equal(lines.filter(line => line.startsWith('prepare.ignore-added')).length, 1)
})

test('a non-directory root is skipped instead of inventing a tree', async () => {
  const root = path.join(BASE, 'not-a-directory')
  writeFileSync(root, 'x', 'utf8')
  const { preparer, lines } = mount(root)
  await preparer.ensure(root)
  assert.match(lines.join('\n'), /prepare\.root-missing.*not-a-directory/)
})

test('a root-level file blocks the temp dir but the failure only logs', async () => {
  const root = fixture('tmp-is-a-file')
  writeFileSync(path.join(root, 'tmp'), 'not a directory', 'utf8')
  const { preparer, lines } = mount(root)
  await preparer.ensure(root)
  assert.match(lines.join('\n'), /prepare\.tmpdir-failed/)
})

test('turn/start prepares the session root; other events do not', async () => {
  const root = fixture('events')
  const { preparer } = mount(root)
  preparer.onSessionEvent({ id: 's1' }, { type: 'turn/end' })
  assert.throws(() => statSync(path.join(root, 'tmp')))
  await preparer.onSessionEvent({ id: 's1' }, { type: 'turn/start' })
  assert.equal(statSync(path.join(root, 'tmp')).isDirectory(), true)
})

test('isIgnored recognizes the usual gitignore spellings', () => {
  const cases = [
    ['/tmp/', true],
    ['tmp', true],
    ['/tmp', true],
    ['tmp/', true],
    ['tmp/*', true],
    ['/tmp/**', true],
    ['**/tmp', true],
    ['**/tmp/', true],
    ['# /tmp/\nnode_modules/', false],
    ['!tmp\n', false],
    ['tmp2/\n', false],
    ['/tmp/cache\n', false],
  ]
  for (const [text, expected] of cases) {
    assert.equal(isIgnored(text, 'tmp', 'linux'), expected, JSON.stringify(text))
  }
  // Windows/macOS default to case-insensitive ignore matching.
  assert.equal(isIgnored('/TMP/', 'tmp', 'win32'), true)
  assert.equal(isIgnored('/TMP/', 'tmp', 'linux'), false)
})
