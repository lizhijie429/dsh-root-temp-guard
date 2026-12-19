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
    /** Host route that checks for and performs updates (`lib/update.mjs`). */
    const UPDATE_ENDPOINT = '/root-temp-guard/update'
    /**
     * DSH Market's public plugin update API (v1). For a bundle installed from
     * npm this is the update path DSH itself sanctions: it verifies the version
     * pnpm actually placed on disk, waits out the registry release age, keeps a
     * recovery point for rollback, and reports whether a restart is needed.
     * Everything here is capability-detected; a host without the Market simply
     * falls back to the Host route.
     */
    const MARKET_API = '/dsh-market/api/v1'
    const MARKET_SCHEMA = 'dsh-market/update-api/v1'
    /** Poll cadence while a Market update operation runs. */
    const MARKET_POLL_MS = 1000

    const delay = ms =>
      new Promise(resolve => {
        setTimeout(resolve, ms)
      })

    /** Fetch one JSON document; a non-2xx answer rejects with its status and body. */
    async function fetchJson(url, options) {
      const response = await fetch(url, options)
      const payload = await response.json().catch(() => undefined)
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`)
        error.status = response.status
        error.payload = payload
        throw error
      }
      return payload
    }

    /** Capabilities live for a page session; a check forces a fresh read. */
    let marketCapabilities
    let marketCapabilitiesAt = 0

    /**
     * Read the Market update capabilities, or undefined when the Market is not
     * installed, exposes no compatible API, or cannot be reached.
     * @param {{ force?: boolean }} [options]
     * @returns {Promise<object | undefined>}
     */
    async function readMarketCapabilities({ force = false } = {}) {
      const now = Date.now()
      // Cache a positive answer for five minutes and a negative one for one, so
      // a host without the Market is not probed on every render but a Market
      // that appears later is noticed quickly.
      const ttl = marketCapabilities === undefined ? 60 * 1000 : 5 * 60 * 1000
      if (!force && marketCapabilitiesAt > 0 && now - marketCapabilitiesAt < ttl) return marketCapabilities
      marketCapabilitiesAt = now
      try {
        const payload = await fetchJson(`${MARKET_API}/capabilities`)
        marketCapabilities = payload?.schema === MARKET_SCHEMA ? payload : undefined
      } catch {
        marketCapabilities = undefined
      }
      return marketCapabilities
    }

    /**
     * Read one installed package's Market update status.
     * @param {boolean} force - bypass the Market's own short check cache.
     * @returns {Promise<object | undefined>}
     */
    async function readMarketPackage(force) {
      const payload = await fetchJson(
        `${MARKET_API}/updates?name=${encodeURIComponent(PACKAGE_NAME)}${force ? '&force=1' : ''}`,
      )
      const pkg = payload?.package
      if (pkg === null || typeof pkg !== 'object') return undefined
      return {
        installed: typeof pkg.installedVersion === 'string' ? pkg.installedVersion : '',
        latest: typeof pkg.latestVersion === 'string' ? pkg.latestVersion : '',
        updateAvailable: pkg.updateAvailable === true,
        canApply: pkg.updateAvailable === true,
        mode: 'bundle',
        source: 'market',
        channelSwitch: pkg.channelSwitch ?? null,
      }
    }

    /**
     * Start one Market update operation.
     * @param {boolean} force - ignore the registry release-age wait (only after
     *   RELEASE_TOO_FRESH / VERSION_UNCHANGED).
     * @returns {Promise<object | undefined>} the operation the Market acknowledged.
     */
    async function postMarketUpdate(force, { drain = false } = {}) {
      const payload = await fetchJson(`${MARKET_API}/updates`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          packageName: PACKAGE_NAME,
          ...(force ? { force: true } : {}),
          // `drain` lets the Market wait for a safe session boundary instead of
          // refusing while a turn is running; it only exists where the Host
          // reports `features.agentDrain`.
          ...(drain ? { busyPolicy: 'drain' } : {}),
        }),
      })
      return payload?.operation
    }

    /**
     * Read one Market update operation.
     * @param {string} operationId
     * @returns {Promise<object | undefined>}
     */
    async function readMarketOperation(operationId) {
      const payload = await fetchJson(`${MARKET_API}/operations?operationId=${encodeURIComponent(operationId)}`)
      return payload?.operation
    }

    /**
     * Ask the Market to restart the Host. The capabilities' `restart.supported`
     * gates this; a Desktop-managed host reports false and owns restart itself.
     * @returns {Promise<object | undefined>}
     */
    async function requestMarketRestart() {
      const payload = await fetchJson(`${MARKET_API}/restart`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: '{}',
      })
      return payload?.result
    }

    /**
     * Roll one Market update operation back to its recovery point, when the
     * operation reports one. The Market returns the updated operation record.
     * @param {string} operationId
     * @returns {Promise<object | undefined>}
     */
    async function postMarketRollback(operationId) {
      const payload = await fetchJson(`${MARKET_API}/rollback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ operationId }),
      })
      return payload?.operation
    }

    /** Whether one Market operation reached a terminal state. */
    function isTerminalOperation(operation) {
      return ['succeeded', 'failed', 'cancelled', 'rolled-back'].includes(operation?.state)
    }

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
      'sectionHints.update': '检查 npm 或 Git 上游的新版本；组合包安装可以在这里直接更新。',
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
      update_title: '插件更新',
      update_check: '检查更新',
      update_checking: '检查中…',
      update_apply: '立即更新',
      update_applying: '更新中…',
      update_installed: '已安装',
      update_latest: '最新',
      update_up_to_date: '已是最新版本',
      update_available: '有新版本可更新',
      update_behind: '落后 {count} 个提交',
      update_dirty: '工作区有未提交改动',
      update_done_applied: '更新完成，已生效。',
      update_restart: '更新完成，重启 DSH 后生效。',
      update_started: '更新已开始；若页面断开请稍后刷新确认版本。',
      update_unavailable: '当前部署未提供在线更新（非 Web 宿主或接口未注册）。',
      update_failed: '操作失败，请稍后重试。',
      'update_reason_no-update': '已是最新版本。',
      'update_reason_dirty-working-tree': '工作区有未提交改动，已停止更新；请先提交或还原改动。',
      'update_reason_not-updatable': '当前安装方式不支持在线更新：请用插件页更新或手动重新安装。',
      'update_reason_use-plugins-page': '该组合包由插件管理器安装，请在插件页更新。',
      update_reason_offline: '无法访问更新源（网络或代理问题）。',
      'update_reason_git-failed': 'git pull 失败，详情见 Host 日志。',
      'update_reason_update-failed': '更新失败，详情见 Host 日志。',
      update_reason_cancelled: '更新已取消。',
      update_reason_busy: '已有更新在进行中。',
      update_reason_unauthorized: '未通过宿主认证。',
      update_reason_forbidden: '拒绝跨站更新请求。',
      'update_reason_missing-intent': '请求缺少更新意图标识。',
      update_mode_bundle: '组合包安装（插件管理器）',
      update_mode_git: 'Git 检出（git pull --ff-only）',
      update_mode_path: '目录安装（仅检查，需手动更新）',
      update_via_market: '经 DSH Market 更新（安装后校验版本，可回滚）',
      update_progress: '更新中：{phase} {percent}%',
      update_waiting_agents: '等待 {count} 个会话到达安全边界…',
      update_done_refresh: '更新完成，刷新页面后生效。',
      update_cancelled: '更新已取消。',
      update_force: '强制更新',
      update_restart_button: '重启 DSH',
      update_rollback: '回滚此次更新',
      update_rolling_back: '正在回滚…',
      update_rolled_back: '已回滚到更新前的版本；重启 DSH 后生效。',
      update_rollback_failed: '回滚失败，详情见 DSH 日志。',
      update_version_mismatch: '安装到的版本 {installed} 与目标 {target} 不一致，请重新检查。',
      update_restarting: '正在重启…',
      update_restarted: '重启已开始，页面稍后会自动恢复。',
      update_restart_failed: '重启请求失败，请手动重启 DSH。',
      update_timeout: '更新仍在进行，请稍后重新检查。',
      update_market_OPERATION_BUSY: '已有更新任务在运行，请稍后重试。',
      update_market_PLUGIN_NOT_INSTALLED: '该包未安装到当前 profile。',
      update_market_RELEASE_TOO_FRESH: '新版本刚发布，尚未通过发布冷却期；可稍后重试或强制更新。',
      update_market_VERSION_UNCHANGED: '版本未变化；可稍后重试或强制更新。',
      update_market_DOWNGRADE_DETECTED: '安装到的版本低于当前版本，已回滚。',
      update_market_RESOLVED_VERSION_MISMATCH: '安装到的版本低于目标版本，已回滚；请等镜像同步后重试。',
      update_market_AGENTS_RUNNING: '仍有会话在运行，请稍后重试。',
      update_market_TARGET_CHANGED: '目标版本已变化，请重新检查后重试。',
      update_market_UPDATE_TIMEOUT: '更新超时。',
      update_market_UPDATE_FORBIDDEN: '宿主拒绝了更新请求。',
      'update_market_incompatible-version': '新版本与当前 DSH 不兼容。',
      update_market_UPDATE_FAILED: '更新失败，详情见 DSH 日志。',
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
      'sectionHints.update': 'Check npm or the Git upstream for a newer release; a bundle install can update from here.',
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
      update_title: 'Plugin update',
      update_check: 'Check for updates',
      update_checking: 'Checking…',
      update_apply: 'Update now',
      update_applying: 'Updating…',
      update_installed: 'Installed',
      update_latest: 'Latest',
      update_up_to_date: 'Up to date',
      update_available: 'An update is available',
      update_behind: '{count} commit(s) behind',
      update_dirty: 'unsaved work in the checkout',
      update_done_applied: 'Updated and applied.',
      update_restart: 'Updated; restart DSH to apply.',
      update_started: 'Update started; if the page disconnects, refresh shortly to confirm the version.',
      update_unavailable: 'Online update is unavailable in this deployment (no Web Host or route).',
      update_failed: 'The operation failed; try again later.',
      'update_reason_no-update': 'Already up to date.',
      'update_reason_dirty-working-tree': 'The checkout has uncommitted changes, so the update stopped; commit or restore them first.',
      'update_reason_not-updatable': 'This install mode cannot update online: use the Plugins page or reinstall manually.',
      'update_reason_use-plugins-page': 'This bundle is installed by the plugin manager; update it from the Plugins page.',
      update_reason_offline: 'The update source is unreachable (network or proxy).',
      'update_reason_git-failed': 'git pull failed; see the Host log.',
      'update_reason_update-failed': 'The update failed; see the Host log.',
      update_reason_cancelled: 'The update was cancelled.',
      update_reason_busy: 'Another update is already running.',
      update_reason_unauthorized: 'Host authentication failed.',
      update_reason_forbidden: 'Cross-site update requests are refused.',
      'update_reason_missing-intent': 'The request carried no update intent header.',
      update_mode_bundle: 'bundle install (plugin manager)',
      update_mode_git: 'Git checkout (git pull --ff-only)',
      update_mode_path: 'directory install (check only)',
      update_via_market: 'updated through DSH Market (version verified, rollback available)',
      update_progress: 'Updating: {phase} {percent}%',
      update_waiting_agents: 'Waiting for {count} session(s) to reach a safe boundary…',
      update_done_refresh: 'Updated; refresh the page to apply.',
      update_cancelled: 'The update was cancelled.',
      update_force: 'Force update',
      update_restart_button: 'Restart DSH',
      update_rollback: 'Roll back this update',
      update_rolling_back: 'Rolling back…',
      update_rolled_back: 'Rolled back to the version before the update; restart DSH to apply.',
      update_rollback_failed: 'The rollback failed; see the DSH log.',
      update_version_mismatch: 'The installed version {installed} differs from the target {target}; check again.',
      update_restarting: 'Restarting…',
      update_restarted: 'Restart started; the page should reconnect shortly.',
      update_restart_failed: 'The restart request failed; restart DSH manually.',
      update_timeout: 'The update is still running; check again shortly.',
      update_market_OPERATION_BUSY: 'Another update operation is running; try again later.',
      update_market_PLUGIN_NOT_INSTALLED: 'This package is not installed in the current profile.',
      update_market_RELEASE_TOO_FRESH: 'The release is still inside its registry age window; retry later or force the update.',
      update_market_VERSION_UNCHANGED: 'The version did not change; retry later or force the update.',
      update_market_DOWNGRADE_DETECTED: 'The installed version was older than the current one; the update was rolled back.',
      update_market_RESOLVED_VERSION_MISMATCH: 'The installed version was below the target; the update was rolled back. Retry after the registry mirror converges.',
      update_market_AGENTS_RUNNING: 'A session is still running; try again later.',
      update_market_TARGET_CHANGED: 'The target version changed; check again and retry.',
      update_market_UPDATE_TIMEOUT: 'The update timed out.',
      update_market_UPDATE_FORBIDDEN: 'The host refused the update request.',
      'update_market_incompatible-version': 'The new version is incompatible with this DSH.',
      update_market_UPDATE_FAILED: 'The update failed; see the DSH log.',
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
.rtg-update { display: grid; gap: 10px; }
.rtg-update-status { margin: 0; color: var(--dsw-alias-label-secondary, rgba(127, 127, 127, 0.95)); font-size: 12px; line-height: 18px; }
.rtg-update-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.rtg-update-message { margin: 0; font-size: 12px; line-height: 18px; }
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

    /** Localized install-mode hint, or '' when the Host did not report one. */
    function updateModeText(t, status) {
      if (!status || typeof status.mode !== 'string' || status.mode.length === 0) return ''
      const key = `update_mode_${status.mode}`
      const text = t(key)
      return text === key ? '' : text
    }

    /** Localized update failure reason, or undefined when the answer has none. */
    function updateReason(t, payload) {
      const reason = typeof payload?.reason === 'string' ? payload.reason : ''
      if (reason.length === 0) return undefined
      const key = `update_reason_${reason}`
      const text = t(key)
      return text === key ? t('update_failed') : text
    }

    /** Localize one Market failure, falling back to its bounded message. */
    function marketFailureText(t, failure) {
      if (failure === null || typeof failure !== 'object') return t('update_failed')
      const key = `update_market_${String(failure.code ?? '')}`
      const text = t(key)
      if (text !== key) return text
      const message = typeof failure.message === 'string' ? failure.message : ''
      return message.length > 0 ? message.slice(0, 300) : t('update_failed')
    }

    /**
     * Update check / apply state machine. It runs for both seats of the page,
     * and it is independent of `enabled`: a disabled guard should still be
     * updatable.
     */
    function useUpdateController(t, active = true) {
      const [updateState, setUpdateState] = React.useState({ phase: 'idle', status: undefined })
      const [applying, setApplying] = React.useState(false)
      const [updateMessage, setUpdateMessage] = React.useState('')

      async function requestUpdateStatus(force) {
        const response = await fetch(`${UPDATE_ENDPOINT}${force ? '?force=1' : ''}`, {
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return await response.json()
      }

      /**
       * A bundle installed from npm is updated through the Market's public API:
       * it verifies the version that lands on disk, waits out the registry
       * release age, keeps a rollback point and reports restart/refresh. The
       * Host's own answer remains the fallback (and the only source for Git and
       * directory installs).
       */
      async function withMarketStatus(status, force) {
        if (status?.mode !== 'bundle') return status
        try {
          const capabilities = await readMarketCapabilities({ force })
          if (capabilities?.features?.check !== true) return status
          const marketStatus = await readMarketPackage(force)
          if (marketStatus === undefined) return status
          return {
            ...status,
            ...marketStatus,
            market: {
              api: MARKET_API,
              marketVersion: typeof capabilities.marketVersion === 'string' ? capabilities.marketVersion : '',
              stability: typeof capabilities.stability === 'string' ? capabilities.stability : '',
              restartSupported: capabilities?.restart?.supported === true,
              managedBy: typeof capabilities?.restart?.managedBy === 'string' ? capabilities.restart.managedBy : '',
              agentDrain: capabilities?.features?.agentDrain === true,
            },
          }
        } catch {
          // No Market, an incompatible API, or a transient failure: keep the
          // Host's own registry answer instead of hiding the panel.
          return status
        }
      }

      async function checkUpdate(force) {
        // Keep the last operation and its restart/rollback affordances across a
        // re-check: `finishMarketOperation` re-checks to refresh the version,
        // and replacing the whole state here used to drop the Restart/Rollback
        // buttons the instant the operation succeeded.
        setUpdateState(current => ({
          ...current,
          phase: 'checking',
          status: undefined,
        }))
        setUpdateMessage('')
        try {
          const status = await withMarketStatus(await requestUpdateStatus(force), force)
          setUpdateState(current => ({ ...current, phase: 'ready', status }))
        } catch {
          setUpdateState(current => ({ ...current, phase: 'unavailable', status: undefined }))
        }
      }

      /** Record one terminal Market operation and state what happens next. */
      function finishMarketOperation(operation) {
        const outcome = operation.outcome ?? {}
        const status = updateState.status
        if (operation.state === 'succeeded') {
          const canRestart = outcome.restartRequired === true && status?.market?.restartSupported === true
          const target = typeof status?.latest === 'string' ? status.latest : ''
          const installed = typeof operation.installedVersion === 'string' ? operation.installedVersion : ''
          // The Market verifies the resolved version and rolls a mismatch back;
          // comparing the target this page showed also covers another provider's
          // answer, as the API documentation recommends.
          const mismatch = target.length > 0 && installed.length > 0 && target !== installed
          setUpdateState(current => ({ ...current, operation, canRestart, canForce: false }))
          setUpdateMessage(
            mismatch
              ? t('update_version_mismatch').replace('{installed}', installed).replace('{target}', target)
              : outcome.restartRequired === true
                ? t('update_restart')
                : outcome.refreshRequired === true
                  ? t('update_done_refresh')
                  : t('update_done_applied'),
          )
        } else if (operation.state === 'cancelled') {
          setUpdateState(current => ({ ...current, operation, canForce: false }))
          setUpdateMessage(t('update_cancelled'))
        } else if (operation.state === 'rolled-back') {
          const canRestart = outcome.restartRequired === true && status?.market?.restartSupported === true
          setUpdateState(current => ({ ...current, operation, canRestart, canForce: false }))
          setUpdateMessage(t('update_rolled_back'))
        } else {
          const failure = operation.failure
          // The Market only accepts `force` after these two refusal codes.
          const canForce = failure?.code === 'RELEASE_TOO_FRESH' || failure?.code === 'VERSION_UNCHANGED'
          setUpdateState(current => ({ ...current, operation, canForce }))
          setUpdateMessage(marketFailureText(t, failure))
        }
        void checkUpdate(true)
      }

      /** Poll one Market operation until it settles (3 minutes at 1s). */
      async function waitForMarketOperation(operationId) {
        for (let attempt = 0; attempt < 180; attempt += 1) {
          await delay(MARKET_POLL_MS)
          let operation
          try {
            operation = await readMarketOperation(operationId)
          } catch {
            // The Host may unload this plugin's bundle mid-update; the Market
            // keeps the operation, so keep polling until it answers again.
            continue
          }
          if (operation === undefined) continue
          setUpdateState(current => ({ ...current, operation }))
          if (isTerminalOperation(operation)) return operation
        }
        return undefined
      }

      async function applyMarketUpdate(force) {
        const drain = updateState.status?.market?.agentDrain === true
        let operation
        try {
          operation = await postMarketUpdate(force, { drain })
        } catch (error) {
          const failure = error?.payload?.failure
          // A host that advertises drain but refuses this operation falls back
          // to the ordinary update once, rather than surfacing an internal code.
          if (failure?.code === 'AGENT_DRAIN_UNSUPPORTED' && drain) {
            try {
              operation = await postMarketUpdate(force, { drain: false })
            } catch (retryError) {
              setUpdateMessage(marketFailureText(t, retryError?.payload?.failure))
              return
            }
          } else {
            if (failure?.code === 'RELEASE_TOO_FRESH' || failure?.code === 'VERSION_UNCHANGED') {
              setUpdateState(current => ({ ...current, canForce: true }))
            }
            setUpdateMessage(failure === undefined ? t('update_started') : marketFailureText(t, failure))
            return
          }
        }
        if (operation === undefined) {
          setUpdateMessage(t('update_started'))
          return
        }
        setUpdateState(current => ({ ...current, operation }))
        if (isTerminalOperation(operation)) {
          finishMarketOperation(operation)
          return
        }
        const operationId = typeof operation.operationId === 'string' ? operation.operationId : ''
        if (operationId.length === 0) {
          setUpdateMessage(t('update_started'))
          return
        }
        const finished = await waitForMarketOperation(operationId)
        if (finished === undefined) setUpdateMessage(t('update_timeout'))
        else finishMarketOperation(finished)
      }

      async function applyUpdate(options = {}) {
        if (applying) return
        const force = options.force === true
        setApplying(true)
        setUpdateMessage(t('update_applying'))
        setUpdateState(current => ({ ...current, canForce: false, canRestart: false }))
        try {
          const status = updateState.status
          if (status !== undefined && status.source === 'market') {
            await applyMarketUpdate(force)
            return
          }
          const response = await fetch(UPDATE_ENDPOINT, {
            method: 'POST',
            headers: { accept: 'application/json', 'x-root-temp-guard-update': '1' },
            credentials: 'same-origin',
          })
          const payload = await response.json().catch(() => undefined)
          if (payload?.ok === true) {
            setUpdateMessage(payload.application === 'applied' ? t('update_done_applied') : t('update_restart'))
            void checkUpdate(true)
          } else {
            setUpdateMessage(updateReason(t, payload) ?? t('update_failed'))
          }
        } catch {
          // A bundle update can restart this plugin before the response lands;
          // the update itself may still have succeeded, so re-check shortly.
          setUpdateMessage(t('update_started'))
          void checkUpdate(true)
        } finally {
          setApplying(false)
        }
      }

      /** Restart through the Market, only where its capabilities allow it. */
      async function restartHost() {
        setApplying(true)
        setUpdateMessage(t('update_restarting'))
        try {
          await requestMarketRestart()
          setUpdateMessage(t('update_restarted'))
        } catch {
          setUpdateMessage(t('update_restart_failed'))
        } finally {
          setApplying(false)
        }
      }

      /** Roll back the last Market update, when its operation kept a point. */
      async function rollbackUpdate() {
        const operation = updateState.operation
        if (operation === undefined || applying) return
        setApplying(true)
        setUpdateMessage(t('update_rolling_back'))
        try {
          const rolled = await postMarketRollback(operation.operationId)
          if (rolled === undefined) setUpdateMessage(t('update_rollback_failed'))
          else finishMarketOperation(rolled)
        } catch (error) {
          setUpdateMessage(marketFailureText(t, error?.payload?.failure))
        } finally {
          setApplying(false)
        }
      }

      // Check once when the page opens; the Host caches the answer for a few
      // minutes, and the Check button forces a fresh look.
      React.useEffect(() => {
        // The plugin-row summary view renders this page for one line of text,
        // so it must not probe the Host or the Market for an update.
        if (!active) return undefined
        let cancelled = false
        const run = async () => {
          setUpdateState(current => ({ ...current, phase: 'checking', status: undefined }))
          try {
            const status = await withMarketStatus(await requestUpdateStatus(false), false)
            if (!cancelled) setUpdateState(current => ({ ...current, phase: 'ready', status }))
          } catch {
            if (!cancelled) setUpdateState(current => ({ ...current, phase: 'unavailable', status: undefined }))
          }
        }
        void run()
        return () => {
          cancelled = true
        }
      }, [active])

      return {
        updateState,
        applying,
        updateMessage,
        checkUpdate,
        applyUpdate,
        restartHost,
        rollbackUpdate,
      }
    }

    /** Update status, the Check button and the conditional Update actions. */
    function renderUpdateSection(t, controller) {
      const { updateState, applying, updateMessage } = controller
      const status = updateState.status
      const summary = []
      if (updateState.phase === 'unavailable') {
        summary.push(t('update_unavailable'))
      } else if (updateState.phase !== 'ready' || status === undefined) {
        summary.push(t('update_checking'))
      } else {
        summary.push(`${t('update_installed')} ${status.installed ?? '?'}`)
        if (typeof status.latest === 'string' && status.latest.length > 0) {
          summary.push(`${t('update_latest')} ${status.latest}`)
        }
        summary.push(status.updateAvailable === true ? t('update_available') : t('update_up_to_date'))
        if (Number(status.behind) > 0) summary.push(t('update_behind').replace('{count}', String(status.behind)))
        if (status.dirty === true) summary.push(t('update_dirty'))
        const mode = updateModeText(t, status)
        if (mode.length > 0) summary.push(mode)
        if (status.source === 'market') summary.push(t('update_via_market'))
        if (status.updateAvailable !== true && typeof status.reason === 'string') {
          const reason = updateReason(t, status)
          if (reason !== undefined) summary.push(reason)
        }
      }

      const operation = updateState.operation
      const progress = operation?.progress
      const running =
        updateState.phase === 'ready' &&
        operation !== undefined &&
        (operation.state === 'running' || operation.state === 'queued')
      const waitingAgents = Array.isArray(operation?.wait?.activeAgentIds) ? operation.wait.activeAgentIds.length : 0
      const progressText = running
        ? waitingAgents > 0
          ? t('update_waiting_agents').replace('{count}', String(waitingAgents))
          : t('update_progress')
              .replace('{phase}', String(progress?.phase ?? operation.state))
              .replace('{percent}', progress !== undefined && Number.isFinite(progress.percent) ? String(progress.percent) : '')
        : ''
      const canApply =
        updateState.phase === 'ready' && status !== undefined && status.canApply === true && updateState.canForce !== true

      const button = (text, onClick, disabled, primary) =>
        h(
          'button',
          {
            type: 'button',
            className: primary === true ? 'rtg-button rtg-button--primary' : 'rtg-button',
            disabled,
            onClick,
          },
          text,
        )

      return h(
        'section',
        { className: 'rtg-section' },
        h(
          'header',
          { className: 'rtg-section-head' },
          h('h3', { className: 'rtg-section-title' }, t('update_title')),
          h('p', { className: 'rtg-section-hint' }, t('sectionHints.update')),
        ),
        h(
          'div',
          { className: 'rtg-update' },
          h('p', { className: 'rtg-update-status' }, summary.join(' · ')),
          h(
            'div',
            { className: 'rtg-update-actions' },
            button(
              updateState.phase === 'checking' ? t('update_checking') : t('update_check'),
              () => controller.checkUpdate(true),
              updateState.phase === 'checking' || applying,
              false,
            ),
            canApply
              ? button(applying ? t('update_applying') : t('update_apply'), () => controller.applyUpdate(), applying, true)
              : null,
            updateState.canForce === true
              ? button(t('update_force'), () => controller.applyUpdate({ force: true }), applying, true)
              : null,
            updateState.canRestart === true
              ? button(t('update_restart_button'), () => controller.restartHost(), applying, true)
              : null,
            updateState.operation?.state === 'succeeded' && updateState.operation?.outcome?.rollback?.available === true
              ? button(t('update_rollback'), () => controller.rollbackUpdate(), applying, false)
              : null,
          ),
          progressText.length > 0
            ? h('p', { className: 'rtg-update-status', role: 'status', 'aria-live': 'polite' }, progressText)
            : null,
          updateMessage
            ? h('p', { className: 'rtg-update-message', role: 'status', 'aria-live': 'polite' }, updateMessage)
            : null,
        ),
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
      const update = useUpdateController(t, props.view !== 'summary')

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
        renderUpdateSection(t, update),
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
    // Test surface for the Market API client (the browser bundle has no other
    // way to import these helpers); not part of the plugin's public contract.
    exports.__market = {
      readMarketCapabilities,
      readMarketPackage,
      postMarketUpdate,
      readMarketOperation,
      postMarketRollback,
      requestMarketRestart,
      isTerminalOperation,
    }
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
