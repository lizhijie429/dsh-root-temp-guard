/**
 * Guard logic for dsh-root-temp-guard.
 *
 * Pure functions only: no cordis, no ctx, no I/O. The plugin entry
 * (`index.mjs`) resolves the workspace root, the session's current working
 * directory and the canonical root, then wires these evaluators into the
 * `tools/pre-execute` gate (DSH 0.2.2+: deny before an approval prompt),
 * `ctx.tools.guard()` (monotonic owner policy after approval), and the
 * `fs/*-intent` waterfalls (after the target path is resolved, before the
 * mutation).
 *
 * Two path bases matter:
 *   - `root` is the workspace boundary (what counts as "the repository root");
 *   - `cwd`  is the base DSH's own file tools use to resolve relative paths
 *     (`workingDirectory.get(session)`, which follows a Host move of the
 *     Session's directory such as entering a worktree). Resolving against
 *     `root` instead was a real bypass: `cd tmp` + `write ../_tmp_x/a` would
 *     create `<root>/_tmp_x` while the guard looked outside the root.
 *
 * `context.widened` marks the case where `root` was widened back to the
 * Session's original directory because the Host moved the Session into a
 * SUBDIRECTORY of it (see `resolveContext` in `index.mjs`). That subdirectory
 * is `cwd`; it can itself be named like a temp entry (`tmp-wt`, `tmp/...`), so
 * every target under `cwd` is allowed and only entries beside it — directly in
 * `root` — are judged. Old callers that omit the flag keep the previous
 * behaviour (`widened` defaults to false).
 *
 * Project-specific behavior is configuration: temp dir name(s), deny patterns,
 * denied extensions, denial text, pinned root, mode (deny/warn), extra tools,
 * and log destination.
 *
 * @module dsh-root-temp-guard/guard
 */

import path from 'node:path'

/** Default tools whose `file_path` / `path` argument targets the filesystem. */
export const FS_WRITE_TOOLS = new Set(['write', 'edit', 'str_replace_editor'])

/** Default tools that run a shell command (command text is inspected heuristically). */
export const SHELL_TOOLS = new Set(['pwsh', 'bash', 'terminal_send'])

/**
 * Default tools that carry a Codex-style multi-file patch in their `input`
 * argument instead of a `file_path`. DSH 0.2.2 added `apply_patch`, which can
 * create root-level files/directories just like `write` can.
 */
export const PATCH_TOOLS = new Set(['apply_patch'])

/**
 * Patch lines that name a path the patch will create or update. DSH trims the
 * leading whitespace of Add/Update headers (`dsh-fs-patch` does `trim`), so the
 * expression accepts indentation too; a `*** Move to:` line is matched only at
 * column 0 because the DSH parser keeps its leading whitespace (`trimEnd`) and
 * rejects an indented move. `*** Delete File:` is deliberately absent: deleting
 * an existing entry is not creating a temporary artifact.
 */
const PATCH_PATH_RE = /^\s*\*\*\* (Add File|Update File):\s*(.+)$/
const PATCH_MOVE_RE = /^\*\*\* Move to:\s*(.+)$/

/** Directory-change commands whose operand re-bases the following relative tokens. */
const CD_VERBS = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd'])

/** Creation verbs that can materialize a root-level entry (PowerShell + POSIX). */
const CREATE_VERB_RE =
  /(?:^|[\s;|&(`])(?:new-item|mkdir|\bmd\b|\bni\b|touch|set-content|add-content|out-file|tee-object|copy-item|move-item|xcopy|robocopy|\bcp\b|\bmv\b|\btee\b|\binstall\b|\bln\b)(?=$|[\s;|&)`\]])/i

/** PowerShell / bash redirection into a file. */
const REDIRECT_RE = /(?:^|[\s;|&])[0-9]?>>?\s*\S/

/**
 * Shell expansions that cannot be resolved without running the shell:
 * `$VAR`, `%VAR%`, backticks, `$(...)`, `${...}`, `(...)` and `{...}`.
 * Such a token is unknowable — resolving it as a literal path produced real
 * false denials (`$pom.bak`, `tmp-pointing=$(($links | ...`), so it is skipped.
 */
const SHELL_EXPANSION_RE = /[$`%(){}]/

/**
 * Flags whose next token is free text / content, never a path. Without this,
 * `Set-Content -Path docs/a.md -Value "console.log"` would deny `console.log`.
 */
const VALUE_FLAGS = new Set([
  '-value', '-content', '-description', '-filter', '-include', '-exclude', '-inputobject', '-body',
  '-subject', '-comment', '-message', '-pattern', '-replace', '-encoding', '-delimiter', '-separator',
  '-title', '-append', '-confirm', '-whatif', '-verbose', '-debug', '-erroraction', '-warningaction',
  '-informationaction', '-outvariable', '-pipelinevariable', '-errorvariable', '-nonewline',
  '-foregroundcolor', '-backgroundcolor', '-valueonly',
  // Comparison operands are content, not paths. In particular, a read-only
  // filter such as `Where-Object Name -match 'audit.log'` must not be treated
  // as a file-creation target merely because another command in the same
  // shell invocation contains a creation verb.
  '-match', '-notmatch', '-like', '-notlike', '-contains', '-notcontains', '-in', '-notin',
  '-eq', '-ne', '-gt', '-ge', '-lt', '-le', '-is', '-isnot',
])

const SHELL_SEPARATOR = Symbol('shell-separator')

/** Longest first-segment prefix fed to user-supplied regexes (bounded ReDoS cost). */
const MAX_MATCH_LENGTH = 256

/** Case-insensitive filesystems (Windows, default macOS) for allow-list equality. */
function isCaseInsensitivePlatform(platform) {
  return platform === 'win32' || platform === 'darwin'
}

/**
 * Defaults are deliberately narrow: only temp-looking names are denied, and the
 * unified temp directory name is an ordinary config value.
 */
export const DEFAULTS = {
  enabled: true,
  /** Expose the plugin in the DSH Settings dialog navigation (off by default; the plugin page stays reachable from the Plugins page). */
  showInSettings: false,
  /** `deny` blocks the call; `warn` only logs `would-deny` (safe rollout). */
  mode: 'deny',
  /** Name of the unified temporary directory at the workspace root. */
  tmpDirName: 'tmp',
  /** Create the unified temp dir at the workspace root when it is missing. */
  ensureTmpDir: true,
  /** Add the unified temp dir to the workspace-root `.gitignore` when absent. */
  ensureGitignore: true,
  /** Extra root-level names that stay legal (e.g. `.tmp`, `worktmp`). */
  allowRootNames: [],
  /** Root-level names treated as temporary artifacts (leading dots allowed). */
  denyNamePatterns: ['^(?:\\.*_?tmp|\\.*temp|\\.*scratch|\\.*test[-_]?out)(?=$|[._-]|\\d)'],
  /** Root-level files with these extensions are temporary artifacts too. */
  denyFileExtensions: ['.log', '.tmp', '.bak', '.orig', '.rej'],
  /** Additional tool names handled by the file-path rule. */
  extraWriteTools: [],
  /** Additional tool names handled by the shell rule. */
  extraShellTools: [],
  /**
   * `strict` moves root-level temp entries that appear during a turn into
   * `<tmpDir>/_quarantine/` at turn end; `off` disables the sweep.
   */
  quarantine: 'strict',
  /** Subdirectory of the unified temp dir that receives swept entries. */
  quarantineDirName: '_quarantine',
  /** Workspace root override; when empty the session sandbox root is used. */
  workspaceRoot: '',
  /** Denial log file; relative paths resolve against the user state directory. */
  logFile: '',
  /**
   * Model-visible denial text. `{name}` / `{tmpDir}` are replaced.
   * Leave empty to use the generic default.
   */
  reasonTemplate: '',
}

/** Default denial text: project-agnostic, points at the configured temp dir. */
const DEFAULT_REASON_TEMPLATE =
  '禁止在仓库根目录创建临时项 "{name}"。临时产物请写入 {tmpDir}/<任务名>/ 下；具体约定见项目约定文件（如 AGENTS.md）中的临时文件规则。'

/**
 * Normalize and compile the loader config block.
 *
 * @param {unknown} raw - the `config:` block of the loader entry.
 * @param {string} stateDir - absolute user state directory (default log location).
 * @returns {object} compiled config consumed by the evaluators; `warnings`
 *   holds human-readable config problems to log once at mount.
 */
export function normalizeConfig(raw, stateDir) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const merged = { ...DEFAULTS, ...input }
  const warnings = []

  const tmpDirName = sanitizeDirName(merged.tmpDirName)
  if (tmpDirName === undefined) {
    warnings.push(`tmpDirName ${JSON.stringify(merged.tmpDirName)} is not a single path segment; falling back to "tmp"`)
  }

  const ensureTmpDir = normalizeToggle(merged.ensureTmpDir, 'ensureTmpDir', warnings)
  const ensureGitignore = normalizeToggle(merged.ensureGitignore, 'ensureGitignore', warnings)
  const showInSettings = normalizeToggle(merged.showInSettings, 'showInSettings', warnings)

  let enabled = merged.enabled !== false
  if (typeof merged.enabled === 'string') {
    enabled = merged.enabled.toLowerCase() !== 'false'
    warnings.push(`enabled should be a boolean, got ${JSON.stringify(merged.enabled)}; interpreted as ${enabled}`)
  } else if (typeof merged.enabled !== 'boolean') {
    warnings.push(`enabled should be a boolean, got ${typeof merged.enabled}`)
  }

  const mode = merged.mode === 'warn' ? 'warn' : 'deny'
  if (merged.mode !== 'deny' && merged.mode !== 'warn' && merged.mode !== undefined) {
    warnings.push(`mode should be "deny" or "warn", got ${JSON.stringify(merged.mode)}; using "deny"`)
  }

  const namePatterns =
    Array.isArray(merged.denyNamePatterns) && merged.denyNamePatterns.length > 0
      ? merged.denyNamePatterns
      : DEFAULTS.denyNamePatterns
  if (Array.isArray(merged.denyNamePatterns) && merged.denyNamePatterns.length === 0) {
    warnings.push('denyNamePatterns: [] means "keep defaults" (an empty name-pattern list cannot disable the name rule)')
  }
  if (merged.denyNamePatterns !== undefined && merged.denyNamePatterns !== null && !Array.isArray(merged.denyNamePatterns)) {
    warnings.push(`denyNamePatterns should be an array of regex strings, got ${typeof merged.denyNamePatterns}; using the defaults`)
  }
  const nameRes = []
  for (const source of namePatterns) {
    if (typeof source !== 'string') {
      warnings.push(`denyNamePatterns entry ${JSON.stringify(source)} is not a string; ignored`)
      continue
    }
    try {
      nameRes.push(new RegExp(source, 'i'))
    } catch {
      warnings.push(`denyNamePatterns entry ${JSON.stringify(source)} is not a valid RegExp; ignored`)
    }
  }

  const rawExtensions = Array.isArray(merged.denyFileExtensions)
    ? merged.denyFileExtensions
    : DEFAULTS.denyFileExtensions
  if (merged.denyFileExtensions !== undefined && merged.denyFileExtensions !== null && !Array.isArray(merged.denyFileExtensions)) {
    warnings.push('denyFileExtensions should be an array of extension strings; using the defaults')
  }
  const extensions = []
  for (const entry of rawExtensions) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      warnings.push(`denyFileExtensions entry ${JSON.stringify(entry)} is not a non-empty string; ignored`)
      continue
    }
    let extension = entry.trim()
    if (!extension.startsWith('.')) {
      extension = `.${extension}`
      warnings.push(`denyFileExtensions entry ${JSON.stringify(entry)} is missing a leading dot; interpreted as ${JSON.stringify(extension)}`)
    }
    if (extension.length > 1) extensions.push(extension.toLowerCase())
    else warnings.push(`denyFileExtensions entry ${JSON.stringify(entry)} is not a usable extension; ignored`)
  }
  const rawAllow = asStringArray(merged.allowRootNames, 'allowRootNames', warnings)
  const extraAllow = []
  for (const name of rawAllow) {
    const segment = sanitizeDirName(name)
    if (segment === undefined) {
      warnings.push(`allowRootNames entry ${JSON.stringify(name)} is not a single path segment; ignored`)
      continue
    }
    extraAllow.push(segment)
  }
  const allowedRoots = [tmpDirName ?? DEFAULTS.tmpDirName, ...extraAllow].filter(name => name.length > 0)
  const allowExact = new Set(allowedRoots)
  const allowLower = new Set(allowedRoots.map(name => name.toLowerCase()))

  let workspaceRoot = ''
  if (typeof merged.workspaceRoot === 'string' && merged.workspaceRoot.trim().length > 0) {
    workspaceRoot = merged.workspaceRoot.trim()
    if (!path.isAbsolute(workspaceRoot)) {
      warnings.push(`workspaceRoot ${JSON.stringify(workspaceRoot)} is not absolute; it will be resolved against the host process cwd`)
    }
  }

  let logFile = ''
  if (typeof merged.logFile === 'string' && merged.logFile.trim().length > 0) {
    logFile = merged.logFile.trim()
    if (!path.isAbsolute(logFile)) logFile = path.join(stateDir, logFile)
  } else {
    logFile = path.join(stateDir, 'root-temp-guard.log')
  }

  const reasonTemplate =
    typeof merged.reasonTemplate === 'string' && merged.reasonTemplate.trim().length > 0
      ? merged.reasonTemplate.trim()
      : DEFAULT_REASON_TEMPLATE

  const fsTools = new Set([...FS_WRITE_TOOLS, ...asStringArray(merged.extraWriteTools, 'extraWriteTools', warnings)])
  const shellTools = new Set([...SHELL_TOOLS, ...asStringArray(merged.extraShellTools, 'extraShellTools', warnings)])

  const quarantine = merged.quarantine === 'off' ? 'off' : 'strict'
  if (merged.quarantine !== 'strict' && merged.quarantine !== 'off' && merged.quarantine !== undefined) {
    warnings.push(`quarantine should be "strict" or "off", got ${JSON.stringify(merged.quarantine)}; using "strict"`)
  }
  let quarantineDirName = sanitizeDirName(merged.quarantineDirName)
  if (quarantineDirName === undefined) {
    warnings.push(
      `quarantineDirName ${JSON.stringify(merged.quarantineDirName)} is not a single path segment; falling back to ${JSON.stringify(DEFAULTS.quarantineDirName)}`,
    )
    quarantineDirName = DEFAULTS.quarantineDirName
  }

  return {
    enabled,
    showInSettings,
    mode,
    quarantine,
    quarantineDirName,
    tmpDirName: tmpDirName ?? DEFAULTS.tmpDirName,
    ensureTmpDir,
    ensureGitignore,
    workspaceRoot,
    logFile,
    nameRes,
    extSet: new Set(extensions),
    allowExact,
    allowLower,
    fsTools,
    shellTools,
    warnings,
    renderReason(name) {
      // Strip control characters from the model-supplied entry name so the
      // denial cannot smuggle terminal escapes / newlines into the transcript.
      const safeName = String(name).replace(/[\u0000-\u001f\u007f]/g, '?')
      return reasonTemplate.split('{name}').join(safeName).split('{tmpDir}').join(tmpDirName ?? DEFAULTS.tmpDirName)
    },
  }
}

/**
 * Decide whether one tool call is denied, before it runs.
 *
 * @param {{ name?: string, arguments?: Record<string, unknown> }} exec - the pipeline execution.
 * @param {object} config - compiled config from {@link normalizeConfig}.
 * @param {{ root?: string, cwd?: string, widened?: boolean, platform?: string }} context
 *   `root` = workspace boundary, `cwd` = base for relative paths (defaults to root),
 *   `widened` = the boundary was widened back to the Session's original directory
 *   and `cwd` names the (possibly temp-named) subdirectory the Session works in.
 * @returns {string | undefined} denial reason, or undefined to allow.
 */
export function evaluate(exec, config, context) {
  if (!config || config.enabled !== true) return undefined
  const platform = context?.platform ?? process.platform
  if (typeof context?.root !== 'string' || context.root.length === 0) return undefined
  const root = path.resolve(context.root)
  const cwd = typeof context?.cwd === 'string' && context.cwd.length > 0 ? path.resolve(context.cwd) : root
  // A widened boundary judges the root, not the subdirectory the Session moved
  // into: everything resolved below `cwd` is legal, entries beside it are not.
  const allowedBase = context?.widened === true && cwd !== root ? cwd : ''

  const args = exec?.arguments
  if (args === null || typeof args !== 'object') return undefined
  const tool = typeof exec.name === 'string' ? exec.name : ''

  if (PATCH_TOOLS.has(tool)) return checkPatch(root, cwd, args.input, config, platform, allowedBase)

  if (config.fsTools.has(tool)) {
    // `str_replace_editor` has a read-only `view` command.
    if (tool === 'str_replace_editor' && args.command === 'view') return undefined
    const target = pickPath(args)
    return target === undefined ? undefined : checkPath(root, cwd, target, config, platform, allowedBase)
  }

  if (config.shellTools.has(tool)) {
    const command = pickCommand(args)
    return command === undefined ? undefined : checkShell(root, cwd, command, args.workdir, config, platform, allowedBase, tool)
  }

  return undefined
}

/**
 * Decide whether a resolved filesystem mutation target is denied.
 *
 * Driven by the `fs/write-intent` / `fs/edit-intent` waterfalls, i.e. AFTER DSH
 * resolved the path (cwd applied, realpath known). `targetKey` is the
 * realpath-derived identity, so a symlink/junction under an allowed temp dir can
 * no longer hide a root-level temp entry.
 *
 * @param {{ displayPath?: string, targetKey?: unknown }} target - resolved `FsTarget`.
 * @param {object} config - compiled config.
 * @param {{ root?: string, cwd?: string, canonicalRoot?: string, widened?: boolean, platform?: string }} context
 *   `widened` mirrors {@link evaluate}: the resolved target is legal whenever it
 *   lands inside `cwd`, the subdirectory the Session works in.
 * @returns {string | undefined} denial reason, or undefined to allow.
 */
export function evaluateTarget(target, config, context) {
  if (!config || config.enabled !== true) return undefined
  const platform = context?.platform ?? process.platform
  const root = typeof context?.root === 'string' && context.root.length > 0 ? path.resolve(context.root) : ''
  if (root === '') return undefined

  const canonicalRoot =
    typeof context?.canonicalRoot === 'string' && context.canonicalRoot.length > 0
      ? normalizeInputPath(context.canonicalRoot, platform)
      : ''
  const targetKey = typeof target?.targetKey === 'string' ? normalizeInputPath(target.targetKey, platform) : ''
  const displayPath = typeof target?.displayPath === 'string' ? target.displayPath : ''

  // Widened boundary: a target inside the Session's current subdirectory is the
  // subdirectory's own business (even when that subdirectory is temp-named), so
  // only entries beside it — in the root — are judged below.
  //
  // `targetKey` is the realpath-derived identity. When both paths are present it
  // is authoritative: a lexical `displayPath` inside the widened subdirectory
  // must never re-allow a realpath that escaped through a symlink/junction into
  // the workspace root (or beyond it). When `targetKey` is absent, the lexical
  // display path is the only evidence available and is resolved against cwd.
  const candidates = []
  if (context?.widened === true) {
    const cwd = typeof context?.cwd === 'string' && context.cwd.length > 0
      ? normalizeInputPath(path.resolve(context.cwd), platform)
      : ''
    if (cwd !== '' && cwd !== root) {
      const authoritative = targetKey !== '' ? targetKey : displayPath
      if (authoritative !== '') {
        const abs = path.isAbsolute(authoritative) ? authoritative : path.resolve(cwd, authoritative)
        if (isWithin(cwd, abs, platform)) return undefined
        const base = targetKey !== '' && canonicalRoot !== '' ? canonicalRoot : root
        const rel = path.relative(base, abs)
        if (!isOutsideRoot(rel)) candidates.push(rel)
      }
    } else {
      if (canonicalRoot !== '' && targetKey !== '') {
        const rel = path.relative(canonicalRoot, targetKey)
        if (!isOutsideRoot(rel)) candidates.push(rel)
      }
      if (displayPath !== '') {
        const rel = path.relative(root, displayPath)
        if (!isOutsideRoot(rel)) candidates.push(rel)
      }
    }
  } else {
    if (canonicalRoot !== '' && targetKey !== '') {
      const rel = path.relative(canonicalRoot, targetKey)
      if (!isOutsideRoot(rel)) candidates.push(rel)
    }
    if (displayPath !== '') {
      const rel = path.relative(root, displayPath)
      if (!isOutsideRoot(rel)) candidates.push(rel)
    }
  }

  for (const rel of candidates) {
    const reason = matchRootEntry(rel, config, platform)
    if (reason !== undefined) return reason
  }
  return undefined
}

/**
 * Check a filesystem write target. The first path segment decides: writing
 * `<temp>/nested/file` still creates `<temp>` at the root. `allowedBase` (the
 * widened Session subdirectory) short-circuits the rule for targets below it.
 */
function checkPath(root, cwd, raw, config, platform, allowedBase) {
  const abs = resolveInput(cwd, raw, platform)
  if (abs === undefined) return undefined
  if (allowedBase !== undefined && allowedBase !== '' && isWithin(allowedBase, abs, platform)) return undefined
  const rel = path.relative(root, abs)
  if (isOutsideRoot(rel)) return undefined
  return matchRootEntry(rel, config, platform)
}

/**
 * Check a Codex-style patch (`apply_patch`, DSH 0.2.2+): every path the patch
 * will create or update must pass the same root-entry rule, resolving relative
 * paths against the session working directory exactly like `write`/`edit`.
 * `*** Delete File:` paths are skipped — deleting an existing entry is not
 * creating a temporary artifact.
 */
function checkPatch(root, cwd, rawPatch, config, platform, allowedBase) {
  const patch = typeof rawPatch === 'string' ? rawPatch : ''
  if (patch.length === 0) return undefined
  for (const target of applyPatchPaths(patch)) {
    const reason = checkPath(root, cwd, target, config, platform, allowedBase)
    if (reason !== undefined) return reason
  }
  return undefined
}

/**
 * Extract the paths a Codex patch will create or update:
 * `*** Add File:`, `*** Update File:` (leading whitespace tolerated, like DSH)
 * and `*** Move to:` (column 0, like DSH). Paths are kept literally — the DSH
 * parser does not strip quotes, so neither do we. `*** Delete File:` is skipped
 * on purpose.
 * @param {string} patch - `apply_patch` `input` text.
 * @returns {string[]} raw path operands in patch order.
 */
export function applyPatchPaths(patch) {
  const paths = []
  for (const line of String(patch).split(/\r?\n/)) {
    const mutation = PATCH_PATH_RE.exec(line)
    if (mutation !== null) {
      const value = mutation[2].trim()
      if (value.length > 0) paths.push(value)
      continue
    }
    const move = PATCH_MOVE_RE.exec(line)
    if (move !== null) {
      const value = move[1].trim()
      if (value.length > 0) paths.push(value)
    }
  }
  return paths
}

/**
 * Heuristic shell check. Denies only when a creation verb appears together with
 * a temp-looking entry that resolves directly under the workspace root. Known
 * `cd`/`Set-Location` operands re-base the following relative tokens.
 */
function checkShell(root, cwd, rawCommand, rawWorkdir, config, platform, allowedBase, shellTool = '') {
  const command = rawCommand.trim()
  if (command.length === 0) return undefined
  if (!CREATE_VERB_RE.test(command) && !/>>?/.test(command)) return undefined

  const workdir = typeof rawWorkdir === 'string' && rawWorkdir.trim().length > 0 ? rawWorkdir.trim() : undefined
  let base = workdir === undefined ? cwd : resolveInput(cwd, workdir, platform) ?? cwd
  const tokens = tokenize(command, { powershell: /^(?:pwsh|powershell)$/i.test(shellTool) })
  // A shell invocation may contain several independent commands. Only tokens
  // in a segment that actually creates a file/dir (or redirects output) are
  // candidate paths. This avoids treating the string argument of a later
  // `Write-Output`/`-match` command as a creation target.
  const segmentText = new Map()
  for (const token of tokens) {
    if (token.separator === true) continue
    const list = segmentText.get(token.segment) ?? []
    if (token.text.length > 0) list.push(token.text)
    segmentText.set(token.segment, list)
  }
  const creationSegments = new Set()
  for (const [segment, parts] of segmentText) {
    const text = parts.join(' ')
    if (CREATE_VERB_RE.test(text)) creationSegments.add(segment)
  }

  // A pure output redirection (echo "temp" > notes.txt) creates only the file
  // named after ">"; its preceding words are content, not path candidates.
  // When a real creation verb is present (Set-Content, cp, tee, ...) the verb's
  // non-skipped operands are still checked as before.
  const redirectTargets = new Set()
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.separator === true || token.skip) continue
    if (!/^(?:[0-9]+|\*)?>>?$/.test(token.text)) continue
    const target = tokens[index + 1]
    if (target !== undefined && target.separator !== true && target.skip !== true && target.segment === token.segment) redirectTargets.add(index + 1)
  }

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.skip || token.separator === true) continue
    const text = token.text
    if (text.length === 0) continue

    if (CD_VERBS.has(text.toLowerCase())) {
      const target = nextMeaningfulToken(tokens, index + 1)
      if (target === undefined) {
        base = root // unknown destination: stay deny-biased
        continue
      }
      index = target.index
      const operand = target.token.text
      // Shell expansions (~, $VAR, %VAR%, backticks) are unknowable here.
      if (operand === '~' || operand.startsWith('~') || /[$%`(){}]/.test(operand)) {
        base = root
        continue
      }
      base = resolveInput(base ?? cwd, operand, platform) ?? root
      continue
    }

    // A token carrying a shell expansion is unknowable here; guessing it as a
    // literal path produced false denials in practice, so skip it. The `cd`
    // branch above keeps its own deny-biased fallback.
    if (SHELL_EXPANSION_RE.test(text)) continue
    if (!creationSegments.has(token.segment) && !redirectTargets.has(index)) continue

    const abs = resolveInput(base, text, platform)
    if (abs === undefined) continue
    // Widened boundary: creating anything below the Session's current
    // subdirectory is legal (it is that subdirectory's own temp space).
    if (allowedBase !== undefined && allowedBase !== '' && isWithin(allowedBase, abs, platform)) continue
    const rel = path.relative(root, abs)
    if (isOutsideRoot(rel)) continue
    const reason = matchRootEntry(rel, config, platform)
    if (reason !== undefined) return reason
  }
  return undefined
}

/** First non-blank token at or after `start`. */
function nextMeaningfulToken(tokens, start) {
  for (let index = start; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.separator === true) return undefined
    if (token.skip) continue
    if (token.text.length === 0) continue
    return { token, index }
  }
  return undefined
}

/** Match one root-relative path against the temp-entry rules. */
function matchRootEntry(rel, config, platform) {
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  const first = parts[0]
  if (first === undefined) return undefined
  // The configured unified temp dir and every ordinary repository directory stay legal.
  if (isAllowed(first, config, platform)) return undefined
  // Writing anywhere below a root-level temp directory still creates that directory.
  if (isTempName(first, config)) return config.renderReason(first)
  // A temporary file written directly into the root.
  if (parts.length === 1 && isTempFile(first, config, platform)) return config.renderReason(first)
  return undefined
}

/** Resolve one input path (or path-ish token) against a base directory. */
function resolveInput(base, raw, platform) {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return undefined
  const normalized = normalizeInputPath(trimmed, platform)
  if (normalized.length === 0) return undefined
  return path.resolve(base, normalized)
}

/**
 * Normalize path spelling before resolution:
 *   - Windows extended-length / device prefixes (`\\?\`, `\\.\`, `\\?\UNC\`);
 *   - Windows trailing dots/spaces per segment (the OS strips them, so
 *     `build.log.` really creates `build.log`);
 *   - surrounding quotes.
 */
function normalizeInputPath(raw, platform) {
  let value = raw
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
  else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1)
  if (platform !== 'win32') return value
  if (/^\\\\\?\\UNC\\/i.test(value)) value = '\\\\' + value.slice(8)
  else if (/^\\\\\?\\/i.test(value)) value = value.slice(4)
  else if (/^\\\\.\\/i.test(value)) value = value.slice(4)
  return value
    .split(/[\\/]+/)
    .map(segment => (segment === '' || segment === '.' || segment === '..' ? segment : segment.replace(/[ .]+$/, '')))
    .join('\\')
}

/** Whether the root-level name is explicitly allowed (case rule follows the platform). */
function isAllowed(name, config, platform) {
  return isCaseInsensitivePlatform(platform) ? config.allowLower.has(name.toLowerCase()) : config.allowExact.has(name)
}

/** Whether the root-level name belongs to the temp-artifact family. */
function isTempName(name, config) {
  const probe = name.length > MAX_MATCH_LENGTH ? name.slice(0, MAX_MATCH_LENGTH) : name
  for (const re of config.nameRes) if (re.test(probe)) return true
  return false
}

/** Whether a root-level file name looks like a temporary file. */
function isTempFile(name, config, platform) {
  const normalized = platform === 'win32' ? name.replace(/[ .]+$/, '') : name
  if (config.extSet.has(path.extname(normalized).toLowerCase())) return true
  // `.log` / `.tmp` (extension-less dotfile names) are temp files too.
  return normalized.startsWith('.') && config.extSet.has(normalized.toLowerCase()) && !normalized.slice(1).includes('.')
}

/**
 * Public helper for the turn-end quarantine sweep: is this root-level name
 * explicitly allowed (the unified temp dir or `allowRootNames`)?
 * @param {string} name - direct child name of the workspace root.
 * @param {object} config - compiled config.
 * @param {string} [platform]
 */
export function isAllowlistedRootName(name, config, platform = process.platform) {
  return isAllowed(String(name ?? ''), config, platform)
}

/**
 * Public helper for the turn-end quarantine sweep: does this root-level name
 * look like a temporary directory/file?
 * @param {string} name - direct child name of the workspace root.
 * @param {object} config - compiled config.
 * @param {string} [platform]
 */
export function isTempRootEntry(name, config, platform = process.platform) {
  const text = String(name ?? '')
  if (text.length === 0) return false
  return isTempName(text, config) || isTempFile(text, config, platform)
}

/**
 * Whether a `path.relative` result escapes the root.
 *
 * A plain `rel.startsWith('..')` check is WRONG: a root-level entry named
 * `.._tmp_x` is inside the workspace, and treating it as outside would let that
 * name bypass the guard. Only `..` as a whole segment is outside.
 */
function isOutsideRoot(rel) {
  if (rel.length === 0) return true
  if (path.isAbsolute(rel)) return true
  return rel.split(/[\\/]+/, 1)[0] === '..'
}

/**
 * Whether `abs` is `base` itself or lies below it, with the platform's case
 * rules (Windows / default macOS). `path.relative` handles both separator
 * flavours; the lexical answer is all this layer needs, the realpath identity is
 * compared separately at the `fs/*-intent` layer.
 * @param {string} base - directory the target must stay under.
 * @param {string} abs - absolute target path.
 * @param {string} platform
 * @returns {boolean}
 */
function isWithin(base, abs, platform) {
  if (base.length === 0) return false
  const fold = value => (isCaseInsensitivePlatform(platform) ? value.toLowerCase() : value)
  const rel = path.relative(fold(base), fold(abs))
  if (rel.length === 0) return true
  if (path.isAbsolute(rel)) return false
  return rel.split(/[\\/]+/, 1)[0] !== '..'
}

/**
 * Tokenize a shell command without executing it: whitespace-separated words,
 * quotes kept together, command separators split, `-flag value` pairs marked so
 * content values are skipped.
 */
function tokenize(command, { powershell = false } = {}) {
  const raw = []
  let current = ''
  let quote = null
  let started = false
  const push = () => {
    if (!started) return
    raw.push(current)
    current = ''
    started = false
  }
  for (let index = 0; index < command.length; index += 1) {
    const ch = command[index]
    const next = command[index + 1]
    if (quote !== null) {
      if (ch === quote) quote = null
      else current += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      started = true
      continue
    }
    if (ch === '\r') continue
    // Emit `>` / `>>` as standalone tokens even without surrounding spaces
    // (`echo hi>build.log` and `2>err.log` are valid in both shells).
    if (ch === '>') {
      // In PowerShell a redirection operator must start a token (or follow
      // an fd number); `Write-Output hi>file` is a literal argument `hi>file`.
      // In POSIX shells/cmd, `echo hi>file` is a real redirection.
      if (powershell && started && !/^[0-9]{1,2}$/.test(current)) {
        current += ch
        continue
      }
      if (started && /^[0-9]{1,2}$/.test(current)) {
        current = ''
        started = false
      } else {
        push()
      }
      const operator = next === '>' ? '>>' : '>'
      raw.push(operator)
      if (next === '>') index += 1
      continue
    }
    if (ch === '\n' || ch === '|' || ch === ';' || ch === '&') {
      push()
      raw.push(SHELL_SEPARATOR)
      continue
    }
    if (/\s/.test(ch)) {
      push()
      continue
    }
    current += ch
    started = true
  }
  push()

  const out = []
  let skipNext = false
  let segment = 0
  for (const token of raw) {
    if (token === SHELL_SEPARATOR) {
      out.push({ text: '', skip: true, separator: true, segment })
      segment += 1
      continue
    }
    if (skipNext) {
      skipNext = false
      out.push({ text: '', skip: true, segment })
      continue
    }
    if (token.startsWith('-')) {
      // PowerShell `-Path:value` and GNU-style `--target-directory=value` carry
      // the operand inline; the flag itself is not a path, but the value is.
      const inline = /^--?([A-Za-z][\w-]*)[:=](.+)$/.exec(token)
      if (inline !== null) {
        const flag = `-${inline[1].toLowerCase()}`
        out.push({ text: '', skip: true, segment })
        if (VALUE_FLAGS.has(flag)) out.push({ text: '', skip: true, segment })
        else out.push({ text: inline[2], skip: false, segment })
        continue
      }
      if (VALUE_FLAGS.has(token.toLowerCase())) skipNext = true
      out.push({ text: '', skip: true, segment })
      continue
    }
    // Redirection target: ">build.log", ">>tmp/x.log", "2>err.txt".
    const redirect = token.match(/^(?:[0-9]?>>?)(.+)$/)
    const text = redirect ? redirect[1] : token
    out.push({ text, skip: false, segment })
  }
  return out
}

/** String-array config value; warns about non-string entries instead of throwing. */
function asStringArray(value, label, warnings) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    warnings.push(`${label} should be an array of tool names; ignored`)
    return []
  }
  const out = []
  for (const entry of value) {
    if (typeof entry === 'string' && entry.trim().length > 0) out.push(entry.trim())
    else warnings.push(`${label} entry ${JSON.stringify(entry)} is not a non-empty string; ignored`)
  }
  return out
}

/**
 * Boolean config toggle with a forgiving string form (`"false"`), matching the
 * `enabled` field's behaviour so a settings page or YAML edit never fails the
 * loader.
 * @param {unknown} value
 * @param {'ensureTmpDir' | 'ensureGitignore'} label
 * @param {string[]} warnings
 * @returns {boolean}
 */
function normalizeToggle(value, label, warnings) {
  if (value === undefined) return DEFAULTS[label]
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const next = value.toLowerCase() !== 'false'
    warnings.push(`${label} should be a boolean, got ${JSON.stringify(value)}; interpreted as ${next}`)
    return next
  }
  warnings.push(`${label} should be a boolean, got ${typeof value}; using ${DEFAULTS[label]}`)
  return DEFAULTS[label]
}

/** A safe single path segment, or undefined when the configured value is unusable. */
function sanitizeDirName(value) {
  if (typeof value !== 'string') return undefined
  const name = value.trim()
  if (name.length === 0) return undefined
  if (name === '.' || name === '..') return undefined
  if (/[\\/]/.test(name)) return undefined
  // A newline/control character would corrupt both the path and the
  // `.gitignore` line derived from this name.
  if (/[\u0000-\u001f\u007f]/.test(name)) return undefined
  return name
}

/** First string-valued filesystem argument. */
function pickPath(args) {
  for (const key of ['file_path', 'path', 'filePath']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}

/** First string-valued command argument. */
function pickCommand(args) {
  for (const key of ['command', 'text', 'cmd']) {
    const value = args[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return undefined
}
