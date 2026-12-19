#!/usr/bin/env node
/**
 * Regenerate the plugin market index (format 1) served by GitHub Pages.
 *
 * The index installs from npm, so **publish first, then regenerate**:
 *
 *   npm publish
 *   npm run market:index
 *   git add docs && git commit -m "chore: refresh market index"
 *
 * Publishing before the index is safe; the reverse is not. This script therefore
 * refuses to advertise a `package.json` version the registry does not serve,
 * unless `MARKET_INDEX_ALLOW_UNPUBLISHED=1` is set.
 *
 * It lists every published, non-deprecated version that declares `dsh.bundle`,
 * and fills the display metadata the DSH Discover page uses: a category, labels
 * and the recommended sort keys (`github_stars`, `npm_weekly_downloads`). Both
 * metrics are best effort — an unreadable metric is omitted, which the format
 * defines as "unavailable".
 */

import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DOCS = join(ROOT, 'docs')
const REPO_URL = 'https://github.com/lizhijie429/dsh-root-temp-guard'
const INDEX_URL = 'https://lizhijie429.github.io/dsh-root-temp-guard/index.json'
const REGISTRY = 'https://registry.npmjs.org'

/** Category and label ids declared by this index (see `metadata` below). */
const CATEGORY = 'dev'
const LABELS = ['workspace', 'hygiene', 'settings']

const warnings = []
const warn = message => {
  warnings.push(message)
  console.warn(`warning: ${message}`)
}

function git(...args) {
  return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim()
}

/** GET JSON with a timeout; throws on a non-2xx response or unparsable body. */
async function fetchJson(url, { timeoutMs = 15000, headers = {} } = {}) {
  const response = await fetch(url, {
    // The registry sits behind a CDN that can keep serving the previous
    // packument for several minutes after a publish, so never take a cached one.
    cache: 'no-store',
    headers: { 'cache-control': 'no-cache', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`)
  return response.json()
}

/** Descending SemVer order; a prerelease sorts below its release. */
function compareVersions(a, b) {
  const parse = value => {
    const [core, ...pre] = String(value).split('-')
    return { core: core.split('.').map(part => Number.parseInt(part, 10) || 0), pre: pre.join('-') }
  }
  const left = parse(a)
  const right = parse(b)
  for (let index = 0; index < 3; index += 1) {
    const diff = (right.core[index] ?? 0) - (left.core[index] ?? 0)
    if (diff !== 0) return diff
  }
  if (left.pre === right.pre) return 0
  if (left.pre === '') return -1
  if (right.pre === '') return 1
  return left.pre < right.pre ? 1 : -1
}

const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

const commit = git('rev-parse', 'HEAD')
const headTime = Number(git('log', '-1', '--format=%ct'))
const status = git('status', '--porcelain')
if (status !== '') {
  console.warn('warning: working tree is dirty; the index describes the published package, not uncommitted files')
}
if (!/^[0-9a-f]{40}$/.test(commit)) {
  throw new Error(`unexpected commit id: ${commit}`)
}
const enginesDsh = manifest.engines?.dsh
if (typeof enginesDsh !== 'string' || enginesDsh.trim() === '') {
  throw new Error('package.json must declare engines.dsh')
}
if (manifest.dsh?.bundle?.patch === undefined) {
  throw new Error('package.json must declare dsh.bundle.patch for market installation')
}

// Published versions come from the registry: only non-deprecated versions that
// declare the bundle are installable, and each carries its own DSH range. The
// timestamp parameter busts the CDN entry a fresh publish would otherwise hide.
const packument = await fetchJson(`${REGISTRY}/${manifest.name.replace('/', '%2f')}?ts=${Date.now()}`)
const published = Object.entries(packument.versions ?? {})
  .filter(([, value]) => value?.dsh?.bundle?.patch !== undefined && value.deprecated === undefined)
  .map(([version, value]) => {
    const seconds = Math.floor(Date.parse(packument.time?.[version] ?? '') / 1000)
    return {
      version,
      publishTimestamp: Number.isFinite(seconds) ? seconds : headTime,
      source: { type: 'npm' },
      engines: { dsh: typeof value.engines?.dsh === 'string' ? value.engines.dsh : enginesDsh },
    }
  })
  .sort((left, right) => compareVersions(left.version, right.version))

if (published.length === 0) {
  throw new Error(`${manifest.name} has no published, non-deprecated version that declares dsh.bundle`)
}
if (!published.some(entry => entry.version === manifest.version) && process.env.MARKET_INDEX_ALLOW_UNPUBLISHED !== '1') {
  throw new Error(
    `package.json version ${manifest.version} is not published on npm; publish it first ` +
      `(or set MARKET_INDEX_ALLOW_UNPUBLISHED=1 to advertise it anyway)`,
  )
}

// Best-effort metrics for the recommended sort keys.
const sortValues = {}
try {
  const downloads = await fetchJson(`https://api.npmjs.org/downloads/point/last-week/${manifest.name.replace('/', '%2f')}`)
  if (Number.isFinite(downloads?.downloads)) sortValues.npm_weekly_downloads = downloads.downloads
  else warn('npm weekly downloads unavailable; omitting npm_weekly_downloads')
} catch (error) {
  warn(`npm weekly downloads unavailable (${error?.message ?? error}); omitting npm_weekly_downloads`)
}
try {
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN
  const repo = await fetchJson(`https://api.github.com/repos/${REPO_URL.replace('https://github.com/', '')}`, {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  })
  if (Number.isFinite(repo?.stargazers_count)) sortValues.github_stars = repo.stargazers_count
  else warn('GitHub stars unavailable; omitting github_stars')
} catch (error) {
  warn(`GitHub stars unavailable (${error?.message ?? error}); omitting github_stars`)
}

const index = {
  format: 1,
  title: {
    en: 'lizhijie429 DSH plugins',
    zh: 'lizhijie429 的 DSH 插件',
  },
  description: {
    en: 'Bundles published by lizhijie429 for DeepSeek Harness.',
    zh: 'lizhijie429 发布给 DeepSeek Harness 使用的组合包。',
  },
  metadata: {
    categories: {
      [CATEGORY]: { title: { en: 'Development', zh: '开发工具' } },
    },
    labels: {
      workspace: { title: { en: 'Workspace', zh: '工作区' } },
      hygiene: { title: { en: 'Hygiene', zh: '代码卫生' } },
      settings: { title: { en: 'Settings UI', zh: '设置界面' } },
    },
    sortKeys: {
      github_stars: { title: { en: 'GitHub stars', zh: 'GitHub 星标' }, order: 'desc' },
      npm_weekly_downloads: { title: { en: 'npm weekly downloads', zh: 'npm 周下载量' }, order: 'desc' },
    },
  },
  plugins: [
    {
      name: manifest.name,
      title: {
        en: 'DSH Temp File Manager',
        zh: 'DSH 临时文件管理',
      },
      description: {
        en: 'Blocks tool calls that create temporary files or directories in the workspace root, creates the unified temp directory and adds it to .gitignore when missing, moves new root-level temp entries into tmp/_quarantine at turn end, and ships a graphical settings page with live saves.',
        zh: '拦截在仓库根目录创建临时文件或目录的工具调用；缺少统一临时目录时自动创建并写入 .gitignore，在回合结束时把新增的根目录临时项移入 tmp/_quarantine，并提供保存即生效的图形化设置页。',
      },
      icon: 'icons/root-temp-guard.png',
      author: 'lizhijie429',
      homepage: `${REPO_URL}#readme`,
      repository: {
        url: REPO_URL,
      },
      metadata: {
        keywords: manifest.keywords ?? [],
        category: CATEGORY,
        labels: [...LABELS],
        ...(Object.keys(sortValues).length > 0 ? { sortKeys: sortValues } : {}),
      },
      // No `dist-tags`: format 1 defines the NEWEST version as `versions[0]`
      // (descending SemVer), and the official validator drops unknown members.
      versions: published,
    },
  ],
}

mkdirSync(join(DOCS, 'icons'), { recursive: true })
copyFileSync(join(ROOT, 'assets', 'icon.png'), join(DOCS, 'icons', 'root-temp-guard.png'))
writeFileSync(join(DOCS, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8')
writeFileSync(join(DOCS, '.nojekyll'), '', 'utf8')

console.log(`wrote docs/index.json (${manifest.name} @ ${published.map(entry => entry.version).join(', ')}; HEAD ${commit})`)
if (Object.keys(sortValues).length > 0) {
  console.log(`sort values: ${Object.entries(sortValues).map(([key, value]) => `${key}=${value}`).join(' ')}`)
}
if (warnings.length > 0) console.log(`${warnings.length} warning(s); the index still works with the missing values omitted`)
console.log(`serve it over https and subscribe to ${INDEX_URL}`)
