/**
 * Browser half of dsh-root-temp-guard: the graphical settings page, registered
 * in two seats of the DSH Web client (DSH 0.3.0-rc.1):
 *   - Settings → one section (`settings.section`), the sanctioned seat for a
 *     plugin's own settings page in 0.3 and the only entry an absolute-path
 *     insert has, because it is not a bundle;
 *   - Plugins → installed package → row → Configure (`plugins.row.config`,
 *     keyed `dsh-root-temp-guard#root-temp-guard`) for a bundle install.
 * It deliberately does NOT register into `plugins.item`: that list is reserved
 * for the official settings pages.
 *
 * It is hand-written in the DSH client bundle format (`__ModuleLoader__.load`)
 * so the package needs no client build step. The page reads the form the host
 * page hands over (`{ state, mutate }`) — or, in the settings tab, the shared
 * `ctx.configForms` controller — and writes the whole live config through
 * `form.mutate` with `{ op: 'set', path, value }` operations. The Host Config
 * schema is root-volatile, so saved values apply without a remount.
 *
 * The layout follows the task-notifier settings page: titled section cards with
 * a one-line hint, a two-column field grid, per-field validation feedback, an
 * explicit unsaved-changes count, and Discard / Restore-defaults actions beside
 * Save. Styling uses only the `--dsw-alias-*` theme tokens DSH publishes, so the
 * page follows light and dark themes instead of the old `--dsw-color-*`
 * fallbacks (those names do not exist in 0.3, which forced light colors in dark
 * mode).
 */

window.__ModuleLoader__.load({
  id: 'dsh-root-temp-guard',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')

    /** Locale namespace of this page's copy. */
    const NS = 'settings.root-temp-guard'
    /**
     * Loader entry id, which is also this plugin's settings namespace and the
     * key component of `plugins.row.config`. It MUST match the `id` in
     * `cordis.patch.yml`: a profile that renames the row breaks both the served
     * form lookup (`configForms.whileServed`) and the row config key, and the
     * page then reports that no editable configuration is available.
     */
    const ROW_ID = 'root-temp-guard'
    /** Package name; the row config slot key is `<package>#<row id>`. */
    const PACKAGE_NAME = 'dsh-root-temp-guard'

    const zh = {
      summary: '拦截在仓库根目录创建临时文件/目录的工具调用，自动准备临时目录并清扫本轮新增的根目录临时项。',
      title: '临时文件',
      description: '统一临时目录、自动准备、拦截规则、清扫策略与日志。配置分节展示，保存后立即生效，无需重启。',
      loading: '正在读取配置…',
      unavailable: '当前部署未提供可编辑的配置（插件未加载或配置只读）。',
      readOnly: '当前配置只读。',
      save: '保存',
      saving: '保存中…',
      discard: '放弃修改',
      reset: '恢复默认',
      saved: '已保存，立即生效。',
      resetDone: '已恢复为继承值/默认值，立即生效。',
      discarded: '已放弃未保存的修改。',
      noChanges: '没有需要保存的修改。',
      failed: '保存失败，请检查取值后重试；若配置已在别处修改，请刷新页面后再保存。',
      invalid: '有字段格式不正确，请先修正标红的字段。',
      required: '不能为空。',
      invalidDirName: '只能是单层目录名，不能包含斜杠、“.” 或 “..”。',
      invalidRegex: '正则不合法：{pattern}',
      invalidAbsolutePath: '需要绝对路径，或留空表示跟随当前会话。',
      invalidToolName: '工具名不能包含空白字符：{name}',
      unsaved: '有 {count} 项修改未保存。',
      footer: '保存后写入 profile 的 Cordis patch，并立即应用到运行中的插件（无需重启）。',
      'sections.basics': '基本设置',
      'sections.directory': '统一临时目录',
      'sections.rules': '拦截规则',
      'sections.tools': '工具覆盖',
      'sections.sweep': '回合结束清扫',
      'sections.advanced': '高级',
      'sectionHints.basics': '控制插件开关与运行模式；warn 只记录 would-deny，便于灰度观察。',
      'sectionHints.directory': '工作区根目录下允许存在的统一临时目录；缺失时自动创建，并在 .gitignore 中忽略它。',
      'sectionHints.rules': '决定哪些根目录条目算临时产物。名称正则整体替换默认值，留空表示继续使用默认值。',
      'sectionHints.tools': '默认已覆盖 write/edit/apply_patch 与 pwsh/bash 等；只有自定义工具才需要追加。',
      'sectionHints.sweep': 'strict 在回合结束把本轮新增的根目录临时项移入清扫目录；off 只拦截、不清扫。',
      'sectionHints.advanced': '一般保持留空；只有多工作区部署，或需要自定义日志与拒绝文案时才修改。',
      field_enabled: '启用插件',
      field_enabled_hint: '关闭后所有拦截与清扫立即停止（无需重启）。',
      field_mode: '运行模式',
      field_mode_hint: 'deny = 直接拒绝；warn = 只记录 would-deny，便于灰度。',
      field_tmpDirName: '统一临时目录名',
      field_tmpDirName_hint: '仓库根目录下允许的临时目录名，默认 tmp；只能是单层目录名。',
      field_ensureTmpDir: '自动创建临时目录',
      field_ensureTmpDir_hint: '工作区根目录缺少统一临时目录时自动创建它。',
      field_ensureGitignore: '写入 .gitignore',
      field_ensureGitignore_hint: '在工作区根目录的 .gitignore 中忽略统一临时目录；已有等价规则时不重复写入。',
      field_allowRootNames: '额外放行的根目录名',
      field_allowRootNames_hint: '每行一个；在默认规则之上追加。',
      field_denyNamePatterns: '临时目录名规则（正则）',
      field_denyNamePatterns_hint: '每行一个正则，整体替换默认值；留空表示使用默认值。',
      field_denyFileExtensions: '临时文件扩展名',
      field_denyFileExtensions_hint: '每行一个扩展名，如 .log；留空关闭扩展名规则。',
      field_extraWriteTools: '额外的文件类工具',
      field_extraWriteTools_hint: '每行一个工具名（按 file_path/path 参数判定）。',
      field_extraShellTools: '额外的命令类工具',
      field_extraShellTools_hint: '每行一个工具名（按 command/text 参数判定）。',
      field_quarantine: '回合结束清扫',
      field_quarantine_hint: 'strict = 移动本轮新增的根目录临时项；off = 关闭清扫。',
      field_quarantineDirName: '清扫目标子目录',
      field_quarantineDirName_hint: '位于统一临时目录下的子目录，默认 _quarantine。',
      field_workspaceRoot: '固定工作区根目录',
      field_workspaceRoot_hint: '留空表示跟随当前会话；仅多工作区部署需要固定。',
      field_logFile: '日志文件',
      field_logFile_hint: '留空使用用户状态目录下的 root-temp-guard.log；相对路径按用户状态目录解析。',
      field_reasonTemplate: '拒绝文案',
      field_reasonTemplate_hint: '支持 {name} 与 {tmpDir} 占位符；留空使用默认文案。',
      mode_deny: 'deny（拒绝）',
      mode_warn: 'warn（仅记录）',
      quarantine_strict: 'strict（清扫）',
      quarantine_off: 'off（关闭）',
    }

    const en = {
      summary: 'Blocks tool calls that create temporary files/directories in the workspace root, prepares the temp directory, and sweeps new root temp entries at turn end.',
      title: 'Temp file',
      description: 'Unified temp directory, automatic preparation, deny rules, sweep policy and logging — grouped into sections. Saves apply immediately, no restart.',
      loading: 'Loading configuration…',
      unavailable: 'This deployment exposes no editable configuration (plugin not loaded, or configuration is read-only).',
      readOnly: 'Configuration is read-only.',
      save: 'Save',
      saving: 'Saving…',
      discard: 'Discard changes',
      reset: 'Restore defaults',
      saved: 'Saved; applies immediately.',
      resetDone: 'Inherited/default values restored; applies immediately.',
      discarded: 'Unsaved changes discarded.',
      noChanges: 'Nothing to save.',
      failed: 'Save failed; check the values and retry. If the configuration changed elsewhere, refresh the page before saving again.',
      invalid: 'Some fields are invalid; fix the highlighted fields first.',
      required: 'This field is required.',
      invalidDirName: 'Use a single path segment: no slashes, "." or "..".',
      invalidRegex: 'Invalid regular expression: {pattern}',
      invalidAbsolutePath: 'Use an absolute path, or leave empty to follow the session.',
      invalidToolName: 'A tool name cannot contain whitespace: {name}',
      unsaved: '{count} unsaved change(s).',
      footer: 'Saving writes the profile Cordis patch and applies it to the running plugin immediately (no restart).',
      'sections.basics': 'Basics',
      'sections.directory': 'Unified temp directory',
      'sections.rules': 'Deny rules',
      'sections.tools': 'Tool coverage',
      'sections.sweep': 'Turn-end sweep',
      'sections.advanced': 'Advanced',
      'sectionHints.basics': 'The plugin switch and run mode; warn only logs would-deny for a staged rollout.',
      'sectionHints.directory': 'The one temp directory allowed at the workspace root; create it and add it to .gitignore when missing.',
      'sectionHints.rules': 'Decides which root-level entries count as temporary artifacts. Name patterns replace the defaults; empty keeps the defaults.',
      'sectionHints.tools': 'write/edit/apply_patch and pwsh/bash are covered by default; add only custom tools here.',
      'sectionHints.sweep': 'strict moves new root temp entries into the sweep directory at turn end; off only blocks, never sweeps.',
      'sectionHints.advanced': 'Leave these empty normally; pin a root only for multi-workspace deployments, and adjust logging or denial text when needed.',
      field_enabled: 'Enabled',
      field_enabled_hint: 'Turning it off immediately stops all enforcement and sweeping (no restart).',
      field_mode: 'Mode',
      field_mode_hint: 'deny = reject; warn = only log would-deny (staged rollout).',
      field_tmpDirName: 'Unified temp directory',
      field_tmpDirName_hint: 'Allowed temp directory name at the workspace root; default tmp, and it must be a single path segment.',
      field_ensureTmpDir: 'Create the temp directory',
      field_ensureTmpDir_hint: 'Create the unified temp directory at the workspace root when it is missing.',
      field_ensureGitignore: 'Add to .gitignore',
      field_ensureGitignore_hint: 'Ignore the unified temp directory in the workspace-root .gitignore; skipped when an equivalent pattern exists.',
      field_allowRootNames: 'Extra allowed root names',
      field_allowRootNames_hint: 'One per line; appended on top of the defaults.',
      field_denyNamePatterns: 'Temp directory name patterns (regex)',
      field_denyNamePatterns_hint: 'One regex per line, replacing the defaults; empty keeps the defaults.',
      field_denyFileExtensions: 'Temp file extensions',
      field_denyFileExtensions_hint: 'One extension per line, e.g. .log; empty disables the extension rule.',
      field_extraWriteTools: 'Extra file tools',
      field_extraWriteTools_hint: 'One tool name per line (judged by file_path/path arguments).',
      field_extraShellTools: 'Extra shell tools',
      field_extraShellTools_hint: 'One tool name per line (judged by command/text arguments).',
      field_quarantine: 'Turn-end sweep',
      field_quarantine_hint: 'strict = move new root temp entries; off = disable the sweep.',
      field_quarantineDirName: 'Sweep target directory',
      field_quarantineDirName_hint: 'Subdirectory of the unified temp dir; default _quarantine.',
      field_workspaceRoot: 'Pinned workspace root',
      field_workspaceRoot_hint: 'Leave empty to follow the session; pin it only for multi-workspace deployments.',
      field_logFile: 'Log file',
      field_logFile_hint: 'Empty uses root-temp-guard.log in the user state directory; relative paths resolve against it.',
      field_reasonTemplate: 'Denial text',
      field_reasonTemplate_hint: 'Supports {name} and {tmpDir}; empty uses the default text.',
      mode_deny: 'deny (reject)',
      mode_warn: 'warn (log only)',
      quarantine_strict: 'strict (sweep)',
      quarantine_off: 'off (disabled)',
    }

    /**
     * Editable fields, in one canonical order. `wide` fields span the whole
     * section grid (long lists and prose).
     */
    const FIELDS = [
      { key: 'enabled', kind: 'boolean' },
      { key: 'mode', kind: 'select', options: ['deny', 'warn'] },
      { key: 'tmpDirName', kind: 'text', required: true },
      { key: 'ensureTmpDir', kind: 'boolean' },
      { key: 'ensureGitignore', kind: 'boolean' },
      { key: 'denyNamePatterns', kind: 'list', wide: true },
      { key: 'denyFileExtensions', kind: 'list' },
      { key: 'allowRootNames', kind: 'list' },
      { key: 'extraWriteTools', kind: 'list' },
      { key: 'extraShellTools', kind: 'list' },
      { key: 'quarantine', kind: 'select', options: ['strict', 'off'] },
      { key: 'quarantineDirName', kind: 'text', required: true },
      { key: 'workspaceRoot', kind: 'text' },
      { key: 'logFile', kind: 'text' },
      { key: 'reasonTemplate', kind: 'textarea', wide: true },
    ]

    /**
     * The page's sections. Every field belongs to exactly one; a client test
     * asserts that, so adding a field without placing it cannot ship silently.
     */
    const SECTIONS = [
      { id: 'basics', fields: ['enabled', 'mode'] },
      { id: 'directory', fields: ['tmpDirName', 'ensureTmpDir', 'ensureGitignore'] },
      { id: 'rules', fields: ['denyNamePatterns', 'denyFileExtensions', 'allowRootNames'] },
      { id: 'tools', fields: ['extraWriteTools', 'extraShellTools'] },
      { id: 'sweep', fields: ['quarantine', 'quarantineDirName'] },
      { id: 'advanced', fields: ['workspaceRoot', 'logFile', 'reasonTemplate'] },
    ]

    /**
     * Client-side display defaults, mirroring `DEFAULTS` in `lib/guard.mjs`.
     * They let a partial form snapshot render meaningful values; the Host stays
     * authoritative on save.
     */
    const DEFAULT = {
      enabled: true,
      mode: 'deny',
      tmpDirName: 'tmp',
      ensureTmpDir: true,
      ensureGitignore: true,
      allowRootNames: [],
      denyNamePatterns: ['^(?:\\.*_?tmp|\\.*temp|\\.*scratch|\\.*test[-_]?out)(?=$|[._-]|\\d)'],
      denyFileExtensions: ['.log', '.tmp', '.bak', '.orig', '.rej'],
      extraWriteTools: [],
      extraShellTools: [],
      quarantine: 'strict',
      quarantineDirName: '_quarantine',
      workspaceRoot: '',
      logFile: '',
      reasonTemplate: '',
    }

    const FIELD_BY_KEY = new Map(FIELDS.map(field => [field.key, field]))

    const h = React.createElement

    /**
     * The effective value of one field: the form value when present, otherwise
     * the client-side default. Using this both in the draft and in change
     * detection avoids reporting defaults as unsaved changes.
     */
    function effectiveValue(value, key) {
      if (value !== null && typeof value === 'object' && value[key] !== undefined && value[key] !== null) {
        return value[key]
      }
      return DEFAULT[key]
    }

    /** Editable draft: arrays become newline-separated text. */
    function toDraft(value) {
      const draft = {}
      for (const field of FIELDS) {
        const current = effectiveValue(value, field.key)
        if (field.kind === 'list') draft[field.key] = Array.isArray(current) ? current.join('\n') : ''
        else if (field.kind === 'boolean') draft[field.key] = current === true
        else draft[field.key] = current === undefined || current === null ? '' : String(current)
      }
      return draft
    }

    /** Convert one draft field back to the JSON-shaped config value. */
    function fromDraft(field, raw) {
      if (field.kind === 'boolean') return raw === true
      if (field.kind === 'list') {
        return String(raw ?? '')
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(line => line.length > 0)
      }
      return String(raw ?? '').trim()
    }

    function sameJson(a, b) {
      return JSON.stringify(a) === JSON.stringify(b)
    }

    /** Build the `set` operations for every field whose draft differs. */
    function changedOps(draft, value) {
      return FIELDS.flatMap(field => {
        const next = fromDraft(field, draft[field.key])
        return sameJson(next, effectiveValue(value, field.key))
          ? []
          : [{ op: 'set', path: [field.key], value: next }]
      })
    }

    /**
     * Whether a revision change should re-seed the draft from the Host value.
     * A save that landed leaves the draft equal to the new value (re-seed is a
     * harmless normalization); a rejected save or a conflicting reload leaves
     * it dirty, and the user's edits must survive. Restore-defaults forces it.
     */
    function shouldReseedDraft(draft, value, force) {
      return force === true || changedOps(draft, value).length === 0
    }

    /** Whether a configured workspace path is absolute enough to be usable. */
    function isAbsolutePath(value) {
      return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\')
    }

    /**
     * Validate every draft value before hitting the Host. The Host normalizes
     * malformed values silently (a bad regex is ignored, a bad directory name
     * falls back to `tmp`), so the page has to surface those mistakes instead of
     * letting a save look successful while the guard uses other rules.
     *
     * @returns {{ values: Record<string, unknown>, errors: Record<string, string>, ok: boolean }}
     */
    function validateDraft(draft, t) {
      const values = {}
      for (const field of FIELDS) values[field.key] = fromDraft(field, draft[field.key])
      const errors = {}

      for (const key of ['tmpDirName', 'quarantineDirName']) {
        const name = values[key]
        if (name.length === 0) errors[key] = t('required')
        else if (name === '.' || name === '..' || /[\\/]/.test(name) || /[\u0000-\u001f\u007f]/.test(name)) {
          errors[key] = t('invalidDirName')
        }
      }

      for (const pattern of values.denyNamePatterns) {
        try {
          new RegExp(pattern, 'i')
        } catch {
          errors.denyNamePatterns = t('invalidRegex').replace('{pattern}', pattern)
          break
        }
      }

      if (values.workspaceRoot.length > 0 && !isAbsolutePath(values.workspaceRoot)) {
        errors.workspaceRoot = t('invalidAbsolutePath')
      }

      for (const key of ['extraWriteTools', 'extraShellTools']) {
        const bad = values[key].find(name => /\s/.test(name))
        if (bad !== undefined) errors[key] = t('invalidToolName').replace('{name}', bad)
      }

      return { values, errors, ok: Object.keys(errors).length === 0 }
    }

    function label(t, key) {
      const value = t(`field_${key}`)
      return value === `field_${key}` ? key : value
    }

    function hint(t, key) {
      const value = t(`field_${key}_hint`)
      return value === `field_${key}_hint` ? '' : value
    }

    /**
     * Page CSS. Only the alias tokens DSH publishes for themes are referenced,
     * so the cards and controls follow light and dark mode. `#fff` is the one
     * exception: the label on a filled brand button, the same treatment the
     * task-notifier page uses.
     */
    const CSS = `
.rtg-page { display: grid; gap: 18px; width: 100%; max-width: 880px; color: var(--dsw-alias-label-primary, #1f2328); font: inherit; }
.rtg-header { display: grid; gap: 6px; }
.rtg-title { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; }
.rtg-subtitle { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 13px; line-height: 20px; }
.rtg-note { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 12px; line-height: 18px; }
.rtg-section { display: grid; gap: 12px; padding: 14px 16px; border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.28)); border-radius: 10px; background: var(--dsw-alias-bg-layer-1, transparent); }
.rtg-section-head { display: grid; gap: 2px; }
.rtg-section-title { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; }
.rtg-section-hint { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 12px; line-height: 18px; }
.rtg-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap: 12px 18px; align-items: start; }
.rtg-row { display: grid; gap: 5px; min-width: 0; }
.rtg-row--wide { grid-column: 1 / -1; }
.rtg-label { font-size: 12px; line-height: 16px; font-weight: 500; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.98)); }
.rtg-input { width: 100%; box-sizing: border-box; padding: 7px 9px; border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.32)); border-radius: 7px; background: var(--dsw-alias-bg-base, rgba(127, 127, 127, 0.06)); color: var(--dsw-alias-label-primary, inherit); font: inherit; font-size: 13px; line-height: 18px; }
.rtg-input:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.5)); }
.rtg-input:focus-visible { border-color: var(--dsw-alias-brand-primary, #4c8dff); outline: 2px solid var(--dsw-alias-brand-primary, #4c8dff); outline-offset: -1px; }
.rtg-input:disabled { opacity: 0.6; cursor: not-allowed; }
.rtg-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary, #d9534f); }
.rtg-textarea { min-height: 72px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; line-height: 18px; }
.rtg-check { display: flex; align-items: center; gap: 8px; min-height: 32px; font-size: 13px; line-height: 18px; cursor: pointer; }
.rtg-check input { margin: 0; accent-color: var(--dsw-alias-brand-primary, #4c8dff); }
.rtg-hint { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.9)); font-size: 11px; line-height: 16px; }
.rtg-error { margin: 0; color: var(--dsw-alias-state-error-primary, #d9534f); font-size: 11px; line-height: 16px; }
.rtg-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.rtg-footer-note { flex: 1 1 260px; margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.9)); font-size: 12px; line-height: 18px; }
.rtg-button { padding: 7px 16px; border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.32)); border-radius: 7px; background: var(--dsw-alias-bg-layer-2, transparent); color: var(--dsw-alias-label-primary, inherit); font: inherit; font-size: 13px; line-height: 18px; cursor: pointer; }
.rtg-button:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.5)); }
.rtg-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4c8dff); outline-offset: 2px; }
.rtg-button:disabled { opacity: 0.55; cursor: not-allowed; }
.rtg-button--primary { border-color: var(--dsw-alias-brand-primary, #4c8dff); background: var(--dsw-alias-brand-primary, #4c8dff); color: #fff; font-weight: 600; }
.rtg-button--primary:hover:not(:disabled) { filter: brightness(1.06); }
.rtg-message { margin: 0; font-size: 12px; line-height: 18px; }
.rtg-message--success { color: var(--dsw-alias-state-success-primary, #3fa45b); }
.rtg-message--error { color: var(--dsw-alias-state-error-primary, #d9534f); }
.rtg-message--info { color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); }
`

    /** Render the shared section header and its field grid. */
    function renderSection(t, id, children) {
      return h(
        'section',
        { key: id, className: 'rtg-section' },
        h(
          'header',
          { className: 'rtg-section-head' },
          h('h3', { className: 'rtg-section-title' }, t(`sections.${id}`)),
          h('p', { className: 'rtg-section-hint' }, t(`sectionHints.${id}`)),
        ),
        h('div', { className: 'rtg-grid' }, ...children),
      )
    }

    /** Render one labelled field with hint and validation feedback. */
    function renderField(field, { t, value, error, disabled, onChange }) {
      const id = `root-temp-guard-${field.key}`
      // Every list field's own hint already says "one per line", so there is no
      // separate generic line that would repeat it.
      const hintText = hint(t, field.key)
      const hintId = hintText.length > 0 ? `${id}-hint` : undefined
      const errorId = error !== undefined ? `${id}-error` : undefined
      const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
      const message = [
        hintText.length > 0
          ? h('p', { key: 'hint', id: hintId, className: 'rtg-hint' }, hintText)
          : null,
        error !== undefined
          ? h('p', { key: 'error', id: errorId, className: 'rtg-error' }, error)
          : null,
      ].filter(Boolean)

      if (field.kind === 'boolean') {
        return h(
          'div',
          { key: field.key, className: 'rtg-row' },
          h(
            'label',
            { className: 'rtg-check', htmlFor: id },
            h('input', {
              id,
              type: 'checkbox',
              checked: value === true,
              disabled,
              'aria-invalid': error !== undefined ? 'true' : undefined,
              'aria-describedby': describedBy,
              onChange: event => onChange(event.target.checked),
            }),
            h('span', null, label(t, field.key)),
          ),
          ...message,
        )
      }

      let control
      if (field.kind === 'select') {
        control = h(
          'select',
          {
            id,
            className: 'rtg-input',
            value,
            disabled,
            'aria-invalid': error !== undefined ? 'true' : undefined,
            'aria-describedby': describedBy,
            onChange: event => onChange(event.target.value),
          },
          field.options.map(option =>
            h('option', { key: option, value: option }, t(`${field.key}_${option}`)),
          ),
        )
      } else if (field.kind === 'textarea' || field.kind === 'list') {
        control = h('textarea', {
          id,
          className: 'rtg-input rtg-textarea',
          value,
          disabled,
          rows: 3,
          spellCheck: false,
          'aria-required': field.required === true ? 'true' : undefined,
          'aria-invalid': error !== undefined ? 'true' : undefined,
          'aria-describedby': describedBy,
          onChange: event => onChange(event.target.value),
        })
      } else {
        control = h('input', {
          id,
          type: 'text',
          className: 'rtg-input',
          value,
          disabled,
          spellCheck: false,
          autoComplete: 'off',
          'aria-required': field.required === true ? 'true' : undefined,
          'aria-invalid': error !== undefined ? 'true' : undefined,
          'aria-describedby': describedBy,
          onChange: event => onChange(event.target.value),
        })
      }

      return h(
        'div',
        { key: field.key, className: field.wide === true ? 'rtg-row rtg-row--wide' : 'rtg-row' },
        h('label', { htmlFor: id, className: 'rtg-label' }, label(t, field.key)),
        control,
        ...message,
      )
    }

    /** Shallow snapshot hook over one shared Host form controller. */
    function useFormState(form) {
      const [snapshot, setSnapshot] = React.useState(() => form.getSnapshot())
      React.useEffect(() => {
        setSnapshot(form.getSnapshot())
        return form.subscribe(() => setSnapshot(form.getSnapshot()))
      }, [form])
      return snapshot
    }

    function SettingsPage(props) {
      const t = typeof props.t === 'function' ? props.t : key => key
      const form = props.form
      const state = form?.state
      const value = state && typeof state.value === 'object' && state.value !== null ? state.value : undefined
      const writable = state?.writable !== false
      const revision = state?.revision

      // Hooks run on EVERY render, before any early return: a page that mounts
      // while the Host settings document is still loading, and receives it a
      // moment later, must not change its hook count — React rejects that as
      // "Rendered more hooks than during the previous render".
      const [draft, setDraft] = React.useState(() => toDraft(value))
      const [busy, setBusy] = React.useState(false)
      const [message, setMessage] = React.useState(null)
      const [errors, setErrors] = React.useState({})
      const [forceDraftReset, setForceDraftReset] = React.useState(false)

      React.useEffect(() => {
        // A revision change can mean three different things:
        //   - our save landed: the draft already equals the new value, so
        //     re-seeding through `toDraft` is a no-op (and drops stale errors);
        //   - Restore defaults landed: `forceDraftReset` re-seeds explicitly;
        //   - the save was rejected or a conflict reloaded the row: the draft is
        //     still dirty against the new value, so KEEP the user's edits
        //     instead of silently replacing them with the server's copy.
        // The message is deliberately kept: saving changes the revision, and
        // clearing it here would hide the "saved" confirmation immediately.
        if (!shouldReseedDraft(draft, value, forceDraftReset)) return
        setDraft(toDraft(value))
        setErrors({})
        if (forceDraftReset) setForceDraftReset(false)
      }, [revision])

      if (props.view === 'summary') return t('summary')

      const showHeader = props.showHeader !== false
      const header = h(
        'header',
        { className: 'rtg-header' },
        h('h2', { className: 'rtg-title' }, t('title')),
        h('p', { className: 'rtg-subtitle' }, t('description')),
      )
      const note = text => h('p', { className: 'rtg-note' }, text)

      if (!form || !state || state.status === 'loading') {
        return h(
          'section',
          { className: 'rtg-page' },
          h('style', null, CSS),
          showHeader ? header : null,
          note(t('loading')),
        )
      }
      if (value === undefined) {
        return h(
          'section',
          { className: 'rtg-page' },
          h('style', null, CSS),
          showHeader ? header : null,
          note(t('unavailable')),
        )
      }

      const edit = (key, next) => {
        setDraft(current => ({ ...current, [key]: next }))
        setMessage(null)
        setErrors(current => {
          if (!(key in current)) return current
          const nextErrors = { ...current }
          delete nextErrors[key]
          return nextErrors
        })
      }

      const changed = changedOps(draft, value)
      const dirty = changed.length > 0

      const save = async () => {
        if (busy || !writable) return
        const check = validateDraft(draft, t)
        setErrors(check.errors)
        if (!check.ok) {
          setMessage({ kind: 'error', text: t('invalid') })
          // Move the user to the first problem instead of leaving them at the
          // bottom of six cards with no visible cue.
          const firstKey = Object.keys(check.errors)[0]
          if (firstKey !== undefined) {
            try {
              const element = globalThis.document?.getElementById?.(`root-temp-guard-${firstKey}`)
              element?.focus?.()
              element?.scrollIntoView?.({ block: 'nearest' })
            } catch {
              // Focus is best effort; the inline error remains visible.
            }
          }
          return
        }
        const ops = changedOps(draft, value)
        if (ops.length === 0) {
          setMessage({ kind: 'info', text: t('noChanges') })
          return
        }
        setBusy(true)
        setMessage(null)
        try {
          const accepted = await form.mutate(ops, revision)
          setMessage(accepted ? { kind: 'success', text: t('saved') } : { kind: 'error', text: t('failed') })
        } catch {
          setMessage({ kind: 'error', text: t('failed') })
        } finally {
          setBusy(false)
        }
      }

      const discard = () => {
        if (busy || !writable) return
        setDraft(toDraft(value))
        setErrors({})
        setMessage({ kind: 'info', text: t('discarded') })
      }

      const reset = async () => {
        if (busy || !writable) return
        setBusy(true)
        setMessage(null)
        setErrors({})
        setForceDraftReset(true)
        try {
          const accepted = await form.mutate(
            FIELDS.map(field => ({ op: 'unset', path: [field.key] })),
            revision,
          )
          if (!accepted) setForceDraftReset(false)
          setMessage(accepted ? { kind: 'success', text: t('resetDone') } : { kind: 'error', text: t('failed') })
        } catch {
          setForceDraftReset(false)
          setMessage({ kind: 'error', text: t('failed') })
        } finally {
          setBusy(false)
        }
      }

      const messageElement =
        message === null
          ? null
          : h(
              'p',
              {
                className: `rtg-message rtg-message--${message.kind}`,
                role: message.kind === 'error' ? 'alert' : 'status',
              },
              message.text,
            )

      return h(
        'section',
        { className: 'rtg-page', 'aria-busy': busy ? 'true' : undefined },
        h('style', null, CSS),
        showHeader ? header : null,
        writable ? null : note(t('readOnly')),
        ...SECTIONS.map(section =>
          renderSection(
            t,
            section.id,
            section.fields.map(key => {
              const field = FIELD_BY_KEY.get(key)
              return renderField(field, {
                t,
                value: draft[key],
                error: errors[key],
                disabled: !writable || busy,
                onChange: next => edit(key, next),
              })
            }),
          ),
        ),
        messageElement,
        h(
          'div',
          { className: 'rtg-footer' },
          h(
            'button',
            {
              type: 'button',
              className: 'rtg-button rtg-button--primary',
              disabled: busy || !writable || !dirty,
              onClick: save,
            },
            busy ? t('saving') : t('save'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'rtg-button',
              disabled: busy || !writable || !dirty,
              onClick: discard,
            },
            t('discard'),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'rtg-button',
              disabled: busy || !writable,
              onClick: reset,
            },
            t('reset'),
          ),
          h(
            'p',
            { className: 'rtg-footer-note' },
            dirty ? `${t('unsaved').replace('{count}', String(changed.length))} ${t('footer')}` : t('footer'),
          ),
        ),
      )
    }

    /** Required client services. */
    const inject = ['slots', 'locale', 'configForms']

    /**
     * Build the Settings section component. A `settings.section` entry receives
     * no form prop (its owner passes only `close` and the standard props), so
     * the page reads the row's shared Host form controller itself; the
     * controller's snapshot then drives the page.
     * @param ctx - client context providing `configForms`.
     * @param t - localized `t` seat bound to {@link NS}.
     */
    function createSettingsSection(ctx, t) {
      const form = ctx.configForms.get(ROW_ID)
      return function SettingsSection() {
        const state = useFormState(form)
        return h(SettingsPage, {
          view: 'page',
          showHeader: true,
          t,
          form: { state, mutate: (ops, revision) => form.mutate(ops, revision) },
        })
      }
    }

    /**
     * Plugin-manager row page. The Plugins page already shows the package name
     * and description above the row, so the page omits its own header there and
     * keeps it only in the Settings section (the same split the task-notifier
     * page uses).
     */
    function RowConfigPage(props) {
      if (props.view === 'summary') return h(SettingsPage, { ...props, showHeader: false })
      if (props.view !== undefined && props.view !== 'page') return null
      return h(SettingsPage, { ...props, showHeader: false })
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(
        () => ctx.locale.register(NS, { zh, en }),
        'root-temp-guard: settings dictionaries',
      )

      // Plugins → installed package → row → Configure. Only meaningful once
      // settings serves this row's namespace, i.e. for a bundle install.
      ctx.effect(
        () =>
          ctx.configForms.whileServed([ROW_ID], () =>
            ctx.slots.inject('plugins.row.config', () =>
              ctx.slots.register(
                {
                  name: 'plugins.row.config',
                  id: ROW_ID,
                  key: `${PACKAGE_NAME}#${ROW_ID}`,
                  order: 40,
                  locale: NS,
                  label: () => t('title'),
                },
                RowConfigPage,
              ),
            ),
          ),
        'root-temp-guard: row configure page',
      )

      // Settings → one section. This is the sanctioned 0.3 seat for a plugin's
      // own settings page and the only entry an absolute-path insert gets (it
      // is not a bundle, so there is no package or row page). The
      // `plugins.item` list is reserved for the official settings pages, and
      // `settings.plugins.tab` does not exist in 0.3.0-rc.1.
      if (typeof ctx.configForms?.get === 'function') {
        ctx.effect(
          () =>
            ctx.configForms.whileServed([ROW_ID], () =>
              ctx.slots.inject('settings.section', () =>
                ctx.slots.register(
                  {
                    name: 'settings.section',
                    id: ROW_ID,
                    order: 200,
                    label: () => t('title'),
                  },
                  createSettingsSection(ctx, t),
                ),
              ),
            ),
          'root-temp-guard: settings section',
        )
      }
    }

    exports.apply = apply
    exports.inject = inject
    exports.NS = NS

    // Test surface for the settings form: grouping, parsing and validation are
    // pure functions, so they are exercised without a DOM.
    exports.__settings = {
      fields: FIELDS,
      sections: SECTIONS,
      defaults: DEFAULT,
      toDraft,
      fromDraft,
      changedOps,
      shouldReseedDraft,
      validateDraft,
    }
    return module.exports
  },
})
