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
 * The layout follows the Push Privacy Guard settings page: a hero with a live
 * badge, cards in a responsive two-column grid, label/control rows separated by
 * dashed rules, a footer card with the dirty counter, and a toast for transient
 * feedback. Styling uses only the `--dsw-alias-*` theme tokens DSH publishes, so
 * the page follows light and dark themes.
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

    /** Gap between a hint bubble and the label icon it belongs to. */
    const TIP_GAP = 10

    /** Keep a hint bubble this far away from the viewport edges. */
    const TIP_MARGIN = 8

    /**
     * Scroll handlers installed while a hint bubble is open, keyed by the icon
     * that opened it. The page is rendered inside the settings scroll pane, so
     * scrolling moves the icon away from a fixed bubble; the bubble closes
     * instead of pointing at nothing.
     */
    const TIP_SCROLL_HIDERS = new WeakMap()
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
      badge: '即时生效',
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
      confirmResetDefaults: '确定恢复默认？这会清除该插件在 profile 中的全部配置覆盖。',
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
      'sectionHints.sweep': 'strict 在每个回合结束都清扫"所有活跃会话启动之后新增"的根目录临时项（其他活跃会话启动前已存在的条目不移动）；off 只拦截、不清扫。',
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
      field_quarantine_hint: 'strict = 每个回合结束都清扫"所有活跃会话启动之后新增"的根目录临时项；off = 关闭清扫。',
      field_quarantineDirName: '清扫目标子目录',
      field_quarantineDirName_hint: '位于统一临时目录下的子目录，默认 _quarantine。',
      field_workspaceRoot: '固定工作区根目录',
      field_workspaceRoot_hint: '留空表示跟随当前会话；仅多工作区部署需要固定。',
      field_logFile: '日志文件',
      field_logFile_hint: '留空使用用户状态目录下的 root-temp-guard.log；相对路径按用户状态目录解析；修改立即生效。',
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
      badge: 'Applies live',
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
      confirmResetDefaults: 'Restore defaults? This clears every profile override for this plugin.',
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
      'sectionHints.sweep': 'strict sweeps root temp entries that appeared after every active session started at each turn end (entries that pre-date another active session stay); off only blocks, never sweeps.',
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
      field_quarantine_hint: 'strict = sweep root temp entries that are new to every active session at each turn end; off = disable the sweep.',
      field_quarantineDirName: 'Sweep target directory',
      field_quarantineDirName_hint: 'Subdirectory of the unified temp dir; default _quarantine.',
      field_workspaceRoot: 'Pinned workspace root',
      field_workspaceRoot_hint: 'Leave empty to follow the session; pin it only for multi-workspace deployments.',
      field_logFile: 'Log file',
      field_logFile_hint: 'Empty uses root-temp-guard.log in the user state directory; relative paths resolve against it; changes apply immediately.',
      field_reasonTemplate: 'Denial text',
      field_reasonTemplate_hint: 'Supports {name} and {tmpDir}; empty uses the default text.',
      mode_deny: 'deny (reject)',
      mode_warn: 'warn (log only)',
      quarantine_strict: 'strict (sweep)',
      quarantine_off: 'off (disabled)',
    }

    /**
     * Editable fields, in one canonical order. `wide` fields span the whole
     * section card (long lists and prose).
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
     * Settings-navigation artwork: the same folder+clock as `assets/icon.svg`,
     * scaled to the box the shell provides (it owns the button and the label).
     */
    const SECTION_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="100%" height="100%" fill="none" aria-hidden="true"><defs><linearGradient id="rtg-folder-nav" x1="10" y1="10" x2="26" y2="27" gradientUnits="userSpaceOnUse"><stop stop-color="#7CB7FF"/><stop offset="1" stop-color="#3E58D6"/></linearGradient><linearGradient id="rtg-clock-nav" x1="19.6" y1="17.8" x2="26.4" y2="24.6" gradientUnits="userSpaceOnUse"><stop stop-color="#51CFDB"/><stop offset="1" stop-color="#108792"/></linearGradient><mask id="rtg-gap-nav" maskUnits="userSpaceOnUse" x="0" y="0" width="36" height="36"><rect width="36" height="36" fill="#FFFFFF"/><circle cx="22.9" cy="21.2" r="5.3" fill="#000000"/></mask></defs><path d="M9.4 9.3H13.5C14.2 9.3 14.9 9.6 15.4 10.1L17.2 11.9H26.6C28 11.9 29.1 13 29.1 14.4V24.9C29.1 26.3 28 27.4 26.6 27.4H9.4C8 27.4 6.9 26.3 6.9 24.9V11.8C6.9 10.4 8 9.3 9.4 9.3Z" fill="url(#rtg-folder-nav)" mask="url(#rtg-gap-nav)"/><circle cx="22.9" cy="21.2" r="4.05" fill="url(#rtg-clock-nav)"/><path d="M22.9 18.6V21.2H25.4" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`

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

    /** Compare two editable drafts (the shape `toDraft` returns). */
    function sameDraft(a, b) {
      return sameJson(a, b)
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

    /**
     * Whether the draft must be seeded from the Host value for the first time.
     * A page mounted before `configForms` resolved starts from the client
     * defaults; `changedOps` would otherwise report those defaults as edits and
     * let one Save overwrite the real configuration.
     */
    function shouldSeedDraft(seeded, value) {
      return seeded !== true && value !== undefined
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
     * Geometry for the fixed-position hint bubble. The page is rendered inside
     * the settings pane, whose content column is a scroll container: an
     * absolutely positioned, icon-centred bubble is clipped at that pane's
     * padding edge as soon as it is wider than the space left of the icon, and
     * clipped at the top of the pane for the first row. A fixed bubble escapes
     * that clipping, so this helper clamps it to the viewport and flips it
     * below the icon when there is no room above.
     *
     * @param anchor - the icon's viewport rect (`top`, `bottom`, `left`, `width`).
     * @param size - the bubble's measured size.
     * @param viewport - the window's inner size.
     * @returns viewport coordinates, the chosen side, and the arrow offset.
     */
    function tipPlacement(anchor, size, viewport) {
      const width = Math.min(size.width, Math.max(0, viewport.width - TIP_MARGIN * 2))
      const left = Math.min(
        Math.max(TIP_MARGIN, anchor.left + anchor.width / 2 - width / 2),
        Math.max(TIP_MARGIN, viewport.width - width - TIP_MARGIN),
      )
      const above = anchor.top - size.height - TIP_GAP >= TIP_MARGIN
      const top = above ? anchor.top - size.height - TIP_GAP : anchor.bottom + TIP_GAP
      const maxTop = Math.max(TIP_MARGIN, viewport.height - size.height - TIP_MARGIN)
      const arrow = Math.min(
        Math.max(anchor.left + anchor.width / 2 - left, 14),
        Math.max(14, width - 14),
      )
      return {
        left: Math.round(left),
        top: Math.round(Math.min(Math.max(TIP_MARGIN, top), maxTop)),
        placement: above ? 'above' : 'below',
        arrow: Math.round(arrow),
      }
    }

    /**
     * Reveal one hint bubble. The bubble is invisible while hidden but still
     * laid out, so its size can be measured before it is placed; placing it
     * first at the viewport origin keeps that measurement free of the previous
     * position.
     *
     * @param info - the label icon whose bubble should open.
     */
    function showTip(info) {
      const tip = info.querySelector('.rtg-tip')
      const view = info.ownerDocument?.defaultView
      if (tip === null || view === undefined || view === null) return
      tip.style.maxWidth = ''
      tip.style.left = '0px'
      tip.style.top = '0px'
      const viewport = { width: view.innerWidth, height: view.innerHeight }
      let size = { width: tip.offsetWidth, height: tip.offsetHeight }
      // `100vw` counts the window scrollbar, `innerWidth` does not: shrink to
      // the placement box when the two disagree, then re-measure the height.
      const limit = Math.max(0, viewport.width - TIP_MARGIN * 2)
      if (size.width > limit) {
        tip.style.maxWidth = `${limit}px`
        size = { width: tip.offsetWidth, height: tip.offsetHeight }
      }
      const box = tipPlacement(info.getBoundingClientRect(), size, viewport)
      tip.style.left = `${box.left}px`
      tip.style.top = `${box.top}px`
      tip.style.setProperty('--rtg-tip-arrow', `${box.arrow}px`)
      tip.dataset.placement = box.placement
      tip.dataset.open = 'true'
      const onScroll = () => hideTip(info)
      TIP_SCROLL_HIDERS.set(info, onScroll)
      view.addEventListener('scroll', onScroll, true)
    }

    /**
     * Hide one hint bubble and release the scroll listener installed by
     * {@link showTip}.
     *
     * @param info - the label icon whose bubble should close.
     */
    function hideTip(info) {
      const tip = info.querySelector('.rtg-tip')
      if (tip !== null) {
        delete tip.dataset.open
        delete tip.dataset.placement
        tip.style.left = ''
        tip.style.top = ''
        tip.style.maxWidth = ''
        tip.style.removeProperty('--rtg-tip-arrow')
      }
      const onScroll = TIP_SCROLL_HIDERS.get(info)
      if (onScroll === undefined) return
      info.ownerDocument?.defaultView?.removeEventListener('scroll', onScroll, true)
      TIP_SCROLL_HIDERS.delete(info)
    }

    /**
     * Small info affordance after a field label: hovering reveals the field's
     * hint in a dark bubble that is clamped to the viewport, so a long hint is
     * never cut off by the settings pane. The bubble element also carries the
     * hint id, so the control's `aria-describedby` keeps working for screen
     * readers.
     */
    function fieldInfo(text, id) {
      if (text.length === 0) return null
      return h(
        'span',
        {
          className: 'rtg-info',
          onMouseEnter: event => showTip(event.currentTarget),
          onMouseLeave: event => hideTip(event.currentTarget),
        },
        h(
          'svg',
          { viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
          h('circle', { cx: 8, cy: 8, r: 6.4, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
          h('circle', { cx: 8, cy: 5.1, r: 0.95, fill: 'currentColor' }),
          h('path', {
            d: 'M8 7.3v3.9',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
          }),
        ),
        h('span', { className: 'rtg-tip', id, role: 'tooltip' }, text),
      )
    }

    /**
     * Page CSS, modelled on the Push Privacy Guard page. Only the alias tokens
     * DSH publishes for themes are referenced, so cards and controls follow
     * light and dark mode. `#fff` is the one exception: the label on a filled
     * brand button.
     */
    const CSS = `
.rtg-page { display: grid; gap: 16px; width: 100%; max-width: 1080px; color: var(--dsw-alias-label-primary, inherit); font: inherit; }
.rtg-hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.rtg-title { margin: 0 0 4px; font-size: 22px; line-height: 30px; font-weight: 600; }
.rtg-subtitle { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 13px; line-height: 20px; }
.rtg-badge { flex: 0 0 auto; padding: 4px 10px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1)); color: var(--dsw-alias-brand-primary, #4c8dff); font-size: 12px; font-weight: 600; white-space: nowrap; }
.rtg-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
.rtg-card { display: grid; gap: 10px; min-width: 0; padding: 16px 18px; border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.28)); border-radius: 14px; background: var(--dsw-alias-bg-layer-1, transparent); }
.rtg-card--wide { grid-column: 1 / -1; }
.rtg-card-head { display: grid; gap: 2px; }
.rtg-card-title { margin: 0; font-size: 15px; line-height: 22px; font-weight: 600; }
.rtg-card-hint { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 12px; line-height: 18px; }
.rtg-rows { display: grid; }
.rtg-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 16px; align-items: start; padding: 8px 0; border-bottom: 1px dashed var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.28)); }
.rtg-row:last-child { border-bottom: 0; }
.rtg-row-label { grid-column: 1; grid-row: 1; display: flex; align-items: center; gap: 6px; min-width: 0; padding-top: 6px; font-size: 13px; line-height: 18px; }
.rtg-row-label-text { min-width: 0; cursor: default; }
.rtg-info { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; margin: 0 -4px 0 -2px; border-radius: 50%; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.8)); cursor: help; }
.rtg-info:hover, .rtg-info:focus-within { color: var(--dsw-alias-brand-primary, #4c8dff); }
.rtg-info svg { display: block; width: 14px; height: 14px; }
.rtg-tip { position: fixed; left: 0; top: 0; z-index: 60; box-sizing: border-box; width: max-content; max-width: min(280px, calc(100vw - 16px)); padding: 8px 12px; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 6px; background: #303133; color: #fff; font-size: 12px; line-height: 18px; font-weight: 400; text-align: left; white-space: normal; overflow-wrap: anywhere; box-shadow: 0 8px 20px rgba(0, 0, 0, 0.18); opacity: 0; visibility: hidden; transform: translateY(4px); pointer-events: none; transition: opacity 0.18s ease, transform 0.18s ease, visibility 0.18s; }
.rtg-tip[data-placement="below"] { transform: translateY(-4px); }
.rtg-tip[data-open] { opacity: 1; visibility: visible; transform: translateY(0); }
.rtg-tip::after { content: ""; position: absolute; left: var(--rtg-tip-arrow, 50%); width: 8px; height: 8px; border-radius: 1px; background: #303133; }
.rtg-tip:not([data-placement="below"])::after { top: 100%; transform: translate(-50%, -50%) rotate(45deg); }
.rtg-tip[data-placement="below"]::after { top: 0; transform: translate(-50%, -50%) rotate(45deg); }
.rtg-row-control { display: flex; grid-column: 2; grid-row: 1; justify-content: flex-end; min-width: 0; }
.rtg-row-message { display: grid; grid-column: 2; grid-row: 2; gap: 2px; width: 260px; max-width: 100%; }
.rtg-row--wide { grid-template-columns: minmax(0, 1fr); }
.rtg-row--wide .rtg-row-label { grid-column: 1; grid-row: 1; padding-top: 0; }
.rtg-row--wide .rtg-row-control { grid-column: 1; grid-row: 2; justify-content: flex-start; }
.rtg-row--wide .rtg-row-message { grid-column: 1; grid-row: 3; width: auto; }
.rtg-control { width: 260px; max-width: 100%; }
.rtg-input { width: 100%; max-width: 100%; box-sizing: border-box; height: 32px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l4, rgba(127, 127, 127, 0.38)); border-radius: 12px; background: var(--dsw-alias-bg-layer-1, transparent); color: var(--dsw-alias-label-primary, inherit); font: inherit; font-size: 14px; line-height: 22px; }
.rtg-input:hover:not(:disabled) { border-color: var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.48)); }
.rtg-input:focus-visible { border-color: var(--dsw-alias-state-business-primary, #4176e6); outline: 2px solid var(--dsw-alias-state-business-primary, #4176e6); outline-offset: 1px; }
.rtg-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary, #d9534f); }
select.rtg-input { width: auto; min-width: 164px; max-width: 100%; height: 36px; padding: 0 38px 0 14px; border: 0; border-radius: 12px; background-color: var(--dsw-specific-selector, #f5f6f7); background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 14 14' fill='none'%3E%3Cpath d='M3.5 5.25L7 8.75L10.5 5.25' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 14px center; background-size: 14px 14px; font-size: 14px; line-height: 22px; cursor: pointer; appearance: none; -webkit-appearance: none; }
select.rtg-input:hover:not(:disabled) { background-color: var(--dsw-specific-selector, #f5f6f7); filter: brightness(0.985); }
select.rtg-input:focus-visible { border: 0; outline: 2px solid var(--dsw-alias-state-business-primary, #4176e6); outline-offset: 1px; }
select.rtg-input[aria-invalid="true"] { box-shadow: inset 0 0 0 1px var(--dsw-alias-state-error-primary, #d9534f); }
.rtg-input option { background: var(--dsw-alias-bg-layer-1, #fff); color: var(--dsw-alias-label-primary, #0f1115); }
.rtg-input:disabled { opacity: 0.6; cursor: not-allowed; }
select.rtg-input:disabled { cursor: not-allowed; }
.rtg-input[aria-invalid="true"] { border-color: var(--dsw-alias-state-error-primary, #d9534f); }
.rtg-textarea { height: auto; min-height: 72px; padding: 8px 10px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace; line-height: 18px; }
.rtg-check { width: 34px; height: 18px; margin: 0; accent-color: var(--dsw-alias-brand-primary, #4c8dff); cursor: pointer; }
.rtg-hint { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.9)); font-size: 11px; line-height: 16px; }
.rtg-error { margin: 0; color: var(--dsw-alias-state-error-primary, #d9534f); font-size: 11px; line-height: 16px; }
.rtg-note { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 12px; line-height: 18px; }
.rtg-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.rtg-pill { display: inline-block; padding: 1px 7px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.1)); color: var(--dsw-alias-brand-primary, #4c8dff); font-size: 11px; line-height: 16px; }
.rtg-footer-card { gap: 12px; }
.rtg-button { padding: 6px 14px; border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.32)); border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary, inherit); font: inherit; font-size: 13px; line-height: 18px; cursor: pointer; }
.rtg-button:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary, #4c8dff); color: var(--dsw-alias-brand-primary, #4c8dff); }
.rtg-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4c8dff); outline-offset: 2px; }
.rtg-button:disabled { opacity: 0.55; cursor: not-allowed; }
.rtg-button--primary { border-color: var(--dsw-alias-brand-primary, #4c8dff); background: var(--dsw-alias-brand-primary, #4c8dff); color: #fff; font-weight: 600; }
.rtg-button--primary:hover:not(:disabled) { color: #fff; filter: brightness(1.06); }
.rtg-toast { position: fixed; right: 18px; bottom: 18px; z-index: 30; max-width: 420px; padding: 10px 14px; border: 1px solid var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.28)); border-radius: 10px; background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2, #fff)); color: var(--dsw-alias-label-primary, inherit); font-size: 13px; line-height: 19px; }
.rtg-toast--success { border-color: var(--dsw-alias-state-success-primary, #3fa45b); }
.rtg-toast--error { border-color: var(--dsw-alias-state-error-primary, #d9534f); }
@media (max-width: 860px) {
  .rtg-row { grid-template-columns: minmax(0, 1fr); }
  .rtg-row-label { grid-column: 1; grid-row: 1; }
  .rtg-row-control { grid-column: 1; grid-row: 2; justify-content: flex-start; }
  .rtg-row-message { grid-column: 1; grid-row: 3; width: auto; }
  .rtg-control { width: 100%; }
}
`

    /** Render one section card with its field rows. */
    function renderSection(t, id, children) {
      return h(
        'section',
        { key: id, className: 'rtg-card' },
        h(
          'header',
          { className: 'rtg-card-head' },
          h('h3', { className: 'rtg-card-title' }, t(`sections.${id}`)),
          h('p', { className: 'rtg-card-hint' }, t(`sectionHints.${id}`)),
        ),
        h('div', { className: 'rtg-rows' }, ...children),
      )
    }

    /** Render one labelled field; the hint lives in a label tooltip. */
    function renderField(field, { t, value, error, disabled, onChange }) {
      const id = `root-temp-guard-${field.key}`
      const hintText = hint(t, field.key)
      const hintId = hintText.length > 0 ? `${id}-hint` : undefined
      const errorId = error !== undefined ? `${id}-error` : undefined
      const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
      const message =
        error !== undefined
          ? h('div', { className: 'rtg-row-message' }, h('p', { id: errorId, className: 'rtg-error' }, error))
          : null
      const wide = field.wide === true || field.kind === 'textarea' || field.kind === 'list'
      // Keep the hint off the row: a long "one per line" hint under every list
      // field doubled the row height, so it moves into the label tooltip.
      const labelCell = h(
        'div',
        { className: 'rtg-row-label' },
        h('label', { className: 'rtg-row-label-text', htmlFor: id }, label(t, field.key)),
        fieldInfo(hintText, hintId),
      )

      if (field.kind === 'boolean') {
        return h(
          'div',
          { key: field.key, className: 'rtg-row' },
          labelCell,
          h(
            'div',
            { className: 'rtg-row-control' },
            h('input', {
              id,
              type: 'checkbox',
              className: 'rtg-check',
              checked: value === true,
              disabled,
              'aria-invalid': error !== undefined ? 'true' : undefined,
              'aria-describedby': describedBy,
              onChange: event => onChange(event.target.checked),
            }),
          ),
          message,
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
        { key: field.key, className: wide ? 'rtg-row rtg-row--wide' : 'rtg-row' },
        labelCell,
        wide
          ? h('div', { className: 'rtg-row-control' }, control)
          : h('div', { className: 'rtg-row-control' }, h('div', { className: 'rtg-control' }, control)),
        message,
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
      // Whether the draft has ever been seeded from a real Host value. A page
      // that mounts while `configForms` is still loading starts from the
      // client-side defaults; those must not later look like user edits.
      const [seeded, setSeeded] = React.useState(false)

      React.useEffect(() => {
        // A transient `undefined` (the controller reloading) must not reset the
        // seed flag: the returning value would then overwrite unsaved edits.
        if (value === undefined) return
        if (shouldSeedDraft(seeded, value)) {
          const nextDraft = toDraft(value)
          if (!sameDraft(nextDraft, draft)) setDraft(nextDraft)
          setErrors({})
          setSeeded(true)
          return
        }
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
        const nextDraft = toDraft(value)
        if (!sameDraft(nextDraft, draft)) setDraft(nextDraft)
        setErrors({})
        if (forceDraftReset) setForceDraftReset(false)
      }, [revision, value, seeded])

      React.useEffect(() => {
        if (message === null) return undefined
        const timer = setTimeout(() => setMessage(null), 4600)
        return () => clearTimeout(timer)
      }, [message])

      if (props.view === 'summary') return t('summary')

      const showHeader = props.showHeader !== false
      const hero = h(
        'header',
        { className: 'rtg-hero' },
        h(
          'div',
          null,
          h('h2', { className: 'rtg-title' }, t('title')),
          h('p', { className: 'rtg-subtitle' }, t('description')),
        ),
        h('span', { className: 'rtg-badge' }, t('badge')),
      )
      const note = text => h('p', { className: 'rtg-note' }, text)
      const toast =
        message === null
          ? null
          : h(
              'div',
              {
                className: `rtg-toast rtg-toast--${message.kind}`,
                role: message.kind === 'error' ? 'alert' : 'status',
              },
              message.text,
            )
      const page = children =>
        h(
          'section',
          { className: 'rtg-page', 'aria-busy': busy ? 'true' : undefined },
          h('style', null, CSS),
          showHeader ? hero : null,
          ...children,
          toast,
        )
      const loadingCard = children =>
        h('section', { key: 'status', className: 'rtg-card rtg-card--wide' }, ...children)

      if (!form || !state || state.status === 'loading') {
        return page([loadingCard([note(t('loading'))])])
      }
      if (value === undefined) {
        return page([loadingCard([note(t('unavailable'))])])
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
        if (typeof globalThis.confirm === 'function' && !globalThis.confirm(t('confirmResetDefaults'))) return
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

      const cards = SECTIONS.map(section =>
        renderSection(
          t,
          section.id,
          section.fields.map(key =>
            renderField(FIELD_BY_KEY.get(key), {
              t,
              value: draft[key],
              error: errors[key],
              disabled: !writable || busy,
              onChange: next => edit(key, next),
            }),
          ),
        ),
      )

      const footer = h(
        'section',
        { key: 'footer', className: 'rtg-card rtg-card--wide rtg-footer-card' },
        h(
          'div',
          { className: 'rtg-toolbar' },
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
          dirty ? h('span', { className: 'rtg-pill' }, t('unsaved').replace('{count}', String(changed.length))) : null,
        ),
        h('p', { className: 'rtg-note' }, t('footer')),
      )

      return page([
        writable ? null : note(t('readOnly')),
        h('div', { key: 'grid', className: 'rtg-grid' }, ...cards, footer),
      ])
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
      let form
      try {
        form = typeof ctx.configForms?.get === 'function' ? ctx.configForms.get(ROW_ID) : undefined
      } catch {
        form = undefined
      }
      // A controller can legitimately be absent while the row is still being
      // served; render the page's loading state instead of throwing in render.
      const fallbackForm = {
        getSnapshot: () => ({ status: 'loading' }),
        subscribe: () => () => {},
        mutate: async () => false,
      }
      return function SettingsSection() {
        const state = useFormState(form ?? fallbackForm)
        return h(SettingsPage, {
          view: 'page',
          showHeader: true,
          t,
          form: {
            state,
            mutate: (ops, revision) => (form === undefined ? Promise.resolve(false) : form.mutate(ops, revision)),
          },
        })
      }
    }

    /**
     * Plugin-manager row page. The Plugins page already shows the package name
     * and description above the row, so the page omits its own hero there and
     * keeps it only in the Settings section.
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
      // settings serves this row's namespace, i.e. for a bundle install. Guard
      // the controller the way the settings section below does: a host that
      // does not expose `whileServed` must not turn into a render-time throw.
      if (typeof ctx.configForms?.whileServed === 'function') {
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
      }

      // Settings → one section. This is the sanctioned 0.3 seat for a plugin's
      // own settings page and the only entry an absolute-path insert gets (it
      // is not a bundle, so there is no package or row page). The
      // `plugins.item` list is reserved for the official settings pages, and
      // `settings.plugins.tab` does not exist in 0.3.0-rc.1.
      // Both halves of the controller are required here: `get` drives the form,
      // `whileServed` drives the registration window.
      if (typeof ctx.configForms?.get === 'function' && typeof ctx.configForms?.whileServed === 'function') {
        ctx.effect(
          () =>
            ctx.configForms.whileServed([ROW_ID], () => {
              const offSection = ctx.slots.inject('settings.section', () =>
                ctx.slots.register(
                  {
                    name: 'settings.section',
                    id: ROW_ID,
                    // Settings nav slot: official sections use -10/0/10/20; the
                    // three plugin pages share 60/70/80 so their order is stable.
                    order: 70,
                    label: () => t('title'),
                  },
                  createSettingsSection(ctx, t),
                ),
              )
              // Navigation icon: the shell owns the button and label; the id
              // must equal the section id or the default glyph stays.
              const offIcon = ctx.slots.inject('settings.section.icon', () =>
                ctx.slots.register(
                  { name: 'settings.section.icon', id: ROW_ID },
                  ({ size = 18, active = false } = {}) =>
                    h('span', {
                      'aria-hidden': 'true',
                      style: { display: 'inline-flex', width: size, height: size, opacity: active ? 1 : 0.72 },
                      dangerouslySetInnerHTML: { __html: SECTION_ICON },
                    }),
                ),
              )
              return () => {
                if (typeof offSection === 'function') offSection()
                if (typeof offIcon === 'function') offIcon()
              }
            }),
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
      shouldSeedDraft,
      sameDraft,
      validateDraft,
      tipPlacement,
    }
    return module.exports
  },
})
