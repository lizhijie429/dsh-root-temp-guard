# dsh-root-temp-guard

[![test](https://github.com/lizhijie429/dsh-root-temp-guard/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/lizhijie429/dsh-root-temp-guard/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/dsh-root-temp-guard.svg)](https://www.npmjs.com/package/dsh-root-temp-guard)
[![release](https://img.shields.io/github/v/tag/lizhijie429/dsh-root-temp-guard?label=release&logo=github)](https://github.com/lizhijie429/dsh-root-temp-guard/releases)

[English](README.en.md) | [简体中文](README.md) | [Project page](https://lizhijie429.github.io/dsh-root-temp-guard/)

A DSH host plugin that intercepts tool calls creating temporary directories/files in the workspace root and prepares the unified temp directory automatically (creating it and adding it to `.gitignore` when missing), turning "keep temporary artifacts under one temp directory" from a **written convention** into an **enforced check**.

**Install**: `dsh plugin --profile web add dsh-root-temp-guard` (published on npm; the desktop app installs it from the Plugins page, see [Install](#install))

> ⚠️ **Scope**: this is a **hygiene/convention guard**, not a security boundary. File tools are checked by an argument layer (early deny + monotonic guard) and a resolved-target layer; shell commands are matched heuristically. Do not rely on it against malicious behaviour — the real boundary is the DSH sandbox.

## What's new

- **0.15.10**: plugin details continue to fall back to the packaged `README.md`; `README.md` / `README.en.md` now end with "其他插件" / "Other plugins" title links to the DSH Task Notifier, Push Privacy Guard and Runtime Gate GitHub repositories. Adds a metadata regression test; package behavior is unchanged.
- **0.15.9**: adds opt-in DSH Settings dialog entry `showInSettings` (default `false`; the plugin-page entry always remains). Pure output redirections such as `echo "temp" > notes.txt` now inspect only their redirect target instead of treating words in the printed content as paths; commands with real creation verbs still inspect their operands.
- **0.15.8**: re-verified against DSH `0.3.0-rc.5` (`engines.dsh ^0.3.0-rc.5`). Fixed two enforcement gaps: (1) in a widened session subdirectory the resolved-target layer (`fs/write-intent` / `fs/edit-intent`) now judges the realpath-derived `targetKey` as authoritative, so a lexical `displayPath` under the allowed subdirectory can no longer re-allow a junction/symlink that escapes into a root-level temp entry; (2) attached POSIX/cmd redirections without spaces (`echo hi>build.log`) are tokenized as creation targets, while Windows PowerShell keeps treating `hi>file` as a literal argument and still catches `2>file` and `>file` forms. Adds `dsh-plugin-runtime-gate.config.json` declaring the turn-start `.gitignore` / `tmp` scaffold, so the real DSH 0.3.0-rc.5 runtime gate passes all 19 checks including an L4 scenario.
- **0.15.0**: concurrent sessions finally sweep — `turn/end` no longer waits for the "last turn" (that behaviour kept writing `quarantine.deferred` under Agent Teams / workflow / multiple windows and never a `quarantine.done`). Every turn end sweeps, but only entries that appeared **after every still-active session started**; an entry that already existed when another active session started is never moved, so the safety floor is unchanged. Also fixed the wholesale false denials when a session was moved into a temp-named subdirectory (`tmp-wt`, `tmp/<task>`): everything below that subdirectory is allowed and root-level temp entries are still denied; `logFile` changes now apply immediately (no restart or remount); config warnings are re-logged after `loader/volatile-update`; the Plugins row page is skipped safely when the host lacks `configForms.whileServed`. `engines.dsh` narrowed to `^0.3.0-rc.4`, `engines.node` to `>=24.9`.
- **0.14.1**: fixed the settings field tooltips being clipped — the bubble moved from absolute positioning centred on the ⓘ icon to fixed positioning placed from the icon's rect: clamped horizontally to the window, flipped below the label when there is no room above, with the arrow following the icon; the width cap is now `min(280px, calc(100vw - 16px))`. Long hints are no longer cut off at the left or top by the settings pane's scroll container. Options, defaults and the save mechanism are unchanged.
- **0.14.0**: every field's explanation moved from the small line under the control into an ⓘ icon after the label, revealed on hover as a dark Element Plus-style bubble (`#303133`, 6px radius, arrow, fade-up, 280px max width); the text stays in the DOM for `aria-describedby` and rows are shorter. The cards also went from a two-column grid to a single column stacked downwards: the settings panel gives the page about 580px while the media query measured the viewport, so two columns squeezed every label column into a vertical string of characters. Options, defaults and the save mechanism are unchanged.
- **0.13.0**: rebuilt the settings page around the **Push Privacy Guard** UI — a hero with the title, subtitle and an “Applies live” badge; the six grouped cards now sit in a responsive two-column grid; fields use the privacy page's label-left/control-right rows (wide inputs such as the regex and denial text still span the full row) separated by dashed rules; a bottom “Save and apply” card collects Save / Discard changes / Restore defaults and the unsaved counter; save, failure and reset feedback is a bottom-right toast while field validation errors stay inline. The save mechanism, options and defaults are unchanged, and the page is still a React component registered in `settings.section` / `plugins.row.config` (no iframe).
- **0.12.0**: removed the settings-page **Plugin update** panel and the `/root-temp-guard/update` route (including the DSH Market update API calls); update the plugin from the Plugins page or with `npm`. Configuration fields, defaults and enforcement are unchanged.
- **0.11.0**: rebuilt the settings page around the task-notifier structure — the 15 options now live in six titled cards (basics, temp directory, deny rules, tool coverage, sweep, advanced) with a one-line hint each and a two-column field grid; values are validated per field before saving (single-segment directory names, compilable regexes, an absolute pinned root, whitespace-free tool names) with inline accessible errors; the footer shows an unsaved-change count and a Discard changes action, and save/reset outcomes are stated explicitly; styling now uses DSH 0.3's published `--dsw-alias-*` theme tokens (the old `--dsw-color-*` names do not exist in 0.3 and forced light colors in dark mode), and the Plugins row page no longer repeats the host's title and description. Configuration fields, defaults and the save mechanism are unchanged.
- **0.10.1**: the UI display name drops “manager” and becomes **“Temp file”**. `ensureGitignore` no longer requires the workspace to be inside a Git repository: a non-Git directory also gets the root `.gitignore`, ready for a later `git init`. The package name, row id, configuration fields and other behavior are unchanged.
- **0.10.0**: the UI display name is shortened from “Root temp guard” to **“Temp file manager”** (the package name, row id and settings namespace are unchanged, so upgrading needs no migration). **Automatic temp-directory setup**: on `turn/start` (and whenever a call is denied) the plugin checks the workspace root, creates the unified temp directory when missing, and adds `/<tmpDir>/` to the workspace-root `.gitignore` when no equivalent rule is present (non-Git directories are skipped); the `ensureTmpDir` / `ensureGitignore` toggles default to on and can be disabled on the settings page. Preparation is fail-open and logs only `prepare.*` lines; a pinned `workspaceRoot` is prepared at mount.
- **0.9.4**: the state directory moved out of the package — the debug log now defaults to the user-level `~/.dsh/root-temp-guard/root-temp-guard.log` (`$DSH_HOME` moves the root), so `npm`/`pnpm` updates no longer drop it; the install docs are now **npm-only**, the desktop app installs and updates from the Plugins page, and the absolute-path mount is demoted to local debugging with a “migrating from the old absolute-path install” note (the leftover row shadows the bundle row and makes updates fail at the enable step).
- **0.9.3**: adapted to DSH **0.3.0-rc.4** — the workspace root is the session's current workspace boundary (`sandboxPolicy.resolve()`, which since 0.2.2-rc.4 follows `enter_worktree` and SDK directory moves); when that boundary lies inside a subdirectory of the session's original directory, it falls back to the original directory (`session.header.cwd`), so a project-root temp entry is neither missed nor confused with a legal write inside `tmp/`. The settings page is a **Settings → "Root temp guard"** section (`settings.section`; 0.3 has no `settings.plugins.tab` slot); the client dependency list drops the removed `@deepseek-ai/dsh-client-ui-settings-plugins` and names `@deepseek-ai/dsh-client-ui-settings-general`; `engines.dsh` widens to `>=0.2.1-0 <0.4.0-0` and `engines.node` follows DSH 0.3's Node `^24.22.3 || >=26.13.1`. **New in the settings page: an update panel** that checks npm / the Git upstream; a Git checkout updates with one click (`git pull --ff-only`); **an npm bundle goes through DSH Market's public update API v1** (post-install version verification, release-age wait, rollback, progress polling, drain), falling back to the plugin manager when the Market is absent; a plain directory install only reports the npm release. It keeps the earlier 0.9.3 fixes: the hook-order fix for a page mounted before the configuration arrives, `session/disposed` releasing the sweep counter (`quarantine.deferred` names the sessions still holding the root), and shell-expansion fragments being skipped.
- **0.9.2**: the plugin-market index installs from **npm** and declares the `dev` category, the workspace / hygiene / settings labels and the GitHub-stars / npm-weekly-downloads sort keys, so the DSH Discover page can filter by label and sort by downloads or stars; the generator refuses to advertise a version that is not published yet.
- **0.9.1**: a **Root temp guard** card under Plugins → "Built-in plugin configuration"; desktop profiles that insert the plugin by absolute path get the settings page too; Plugin Manager display metadata (icon plus English/Chinese title and description); an npm publish whitelist and a root `.npmignore`.
- **0.9.0**: Host Config schema plus a 13-field graphical settings page; saves apply live through the root-`.volatile()` schema, no restart.
- **0.8.0**: concurrent-turn quarantine deferral, pending retries, shell inline operands, and `apply_patch` parser parity.

## Four enforcement layers

1. **Early-deny layer** (DSH 0.2.2+): `tools/pre-execute` runs **before approval resolution** and returns `deny` for a temp-creating call, so the user is not asked to approve something that will be rejected anyway. In `warn` mode it only logs `stage=pre` and continues.
2. **Monotonic guard layer**: `ctx.tools.guard()` runs after approval and before execution, evaluating the arguments together with the session's **current working directory** (`workingDirectory.get(session)`). It is an owner policy, so another plugin cannot turn its denial back into an allow. If the model runs `working_directory { cd: "tmp" }` and then writes `../_tmp_x`, the path is resolved against the real cwd and still denied.
3. **Resolved-target layer**: listens to DSH's `fs/write-intent` / `fs/edit-intent` waterfalls (emitted by `write`, `edit`, `str_replace_editor` and `apply_patch`) and decides after DSH resolved the path but before the write happens. This layer has the **realpath identity**, so a junction/symlink such as `tmp/link` cannot hide a root-level temp entry under the allowed `tmp/`.
4. **Turn-end sweep**: listens to `session/event` (`turn/start` / `turn/end`) and **moves** (never deletes) root entries that are new in this turn and look like temp artifacts into `tmp/_quarantine/<timestamp>-<name>`, where they can be recovered manually. This is the backstop for shell bypasses: even if a shell command slips past the heuristic, the root does not keep a temp entry after the turn. Entries that existed before `turn/start` are never touched.
   - **Concurrent sessions**: when several sessions have an active turn on the same workspace root (Agent Teams / workflow / multiple windows), **every `turn/end` sweeps**, but only entries that appeared after every still-active session started. An entry that already existed when another active session started is never moved (when there is nothing provably new, `quarantine.deferred` names the sessions still holding the root). So 0.15.0 no longer has the old "always deferred, never swept" failure mode. The trade-off: a temp entry created by another session *after* that session started can be swept by the first turn that ends — the filesystem snapshot carries no author, which is the documented window of this mechanism.
   - **Disposal backstop**: a session that leaves the store mid-turn (abort, archive, subagent teardown) is released the same way (`session/disposed`), dropping both its active count and its start snapshot, so one turn that starts and never ends cannot keep its snapshot as a permanent exclusion zone.
   - **Truncation retry**: at most 50 entries are moved per sweep; entries over the cap or whose `rename` failed are remembered as pending and retried by later sweeps (`quarantine.truncated` / `quarantine.move-failed`).

All four layers are fail-open: internal errors allow the call and are logged, so they never wedge the tool pipeline.

**Compatibility**: verified on this machine against DSH `0.3.0-rc.5` for the Host four-layer enforcement (including the `fs/write-intent` realpath decision), the settings-page registration, the sweep and the real runtime-gate verification (19/19 checks, including L4 and L5). `engines.dsh` is `^0.3.0-rc.5`: it accepts 0.3.0-rc.5 and every later 0.3.x release/prerelease and refuses 0.4.0 (0.4.0 prereleases included). The `apply_patch` tool is covered automatically. The host runtime requires Node.js `>=24.9` (`engines.node` and CI declare it; validated here on Node 24).

## Generality

- **Workspace root** is the session's current workspace boundary (`ctx.sandboxPolicy.resolve({session}).workspaceRoot`, which follows `enter_worktree` and SDK directory moves); when that boundary lies inside the session's original directory (`session.header.cwd`) it falls back to the original directory. Only an explicit `workspaceRoot` pins it.
- **A session moved into a subdirectory** (0.15.0): when the boundary falls back to the original directory, every target **below that subdirectory is allowed** — even when the subdirectory itself is temp-named (`tmp-wt`, `tmp/<task>`) — while root-level temp entries beside it are still denied, so the workspace is no longer rejected wholesale.
- **Relative-path base** is the session's current working directory, matching DSH's own file tools.
- **Temp directory name** is configurable (`tmpDirName`, default `tmp`); extra allowed names go in `allowRootNames`.
- **Deny rules, extensions, denial text, mode, extra tools and log location** are all configurable.
- Invalid configuration is reported as `config.warning` log lines instead of silently disabling rules.

## Automatic temp-directory setup

The denial text points at `tmp/<task>/`, so that directory has to be usable. The plugin checks the workspace root at these moments:

- `session/event` `turn/start` (the workspace may just have moved with `enter_worktree`);
- whenever a call is denied (early-deny or monotonic-guard layer), which covers a new root that appears mid-turn;
- at mount when a fixed `workspaceRoot` is configured.

Two independent toggles, both on by default:

1. `ensureTmpDir` creates `<tmpDir>/` when it is missing (`mkdir -p` semantics);
2. `ensureGitignore` reads the workspace-root `.gitignore` and appends `/<tmpDir>/` unless an equivalent rule already exists (`/tmp/`, `tmp`, `tmp/`, `tmp/*`, `/tmp/**`, `**/tmp`, …). Directories that are not Git repositories yet are written too, so a later `git init` is already covered.

Preparation is fail-open: failures only add `prepare.*` log lines and never block a turn. Concurrent sessions on one root share a single task, and a no-op run stays silent so the audit log does not grow every turn.

## How it works

DSH tool pipeline:

```text
tools/pre-execute early deny → ctx.tools.guard() monotonic guard → tool body
   write/edit/str_replace_editor/apply_patch: fs.resolve → fs/write-intent | fs/edit-intent waterfall → ctx.fs write
```

- Both tool gates are registered through `ctx.effect()`, so they unregister on plugin unmount/hot reload.
- Waterfall listeners are registered with `ctx.on(..., { prepend: true })`; a denial throws and short-circuits the remaining listeners.
- Applies to every agent; nested subagent / workflow / PTC `run_code` tool calls share the same registry (**no end-to-end integration test yet**, see "Known limitations").

## Default deny rules

| Category | Examples | Result |
| --- | --- | --- |
| Root-level temp directory (including paths below it) | `_tmp_probe/x.txt`, `tmp_lead/log.txt`, `.tmp/`, `.._tmp/`, `scratch/`, `test-out/` | denied |
| Root-level temp file | `_tmp_notes.md`, `build.log`, `x.tmp`, `x.bak`, `.log` | denied |
| `apply_patch` target | `*** Add File: _tmp_probe/a.txt`, `*** Move to: tmp_lead/b.md` | denied |
| `apply_patch` deletion | `*** Delete File: build.log` | allowed (deletion is not creation) |
| Configured unified temp dir | `tmp/20261103-dialog-design/a.txt` (`tmpDirName: tmp`) | allowed |
| Normal repository paths | `AGENTS.md`, `docs/01-x.md`, `backend/pom.xml` | allowed |
| Paths outside the workspace | `../other/...`, another drive | left alone (sandbox policy applies) |

Covered tools:

- File tools: `write`, `edit`, `str_replace_editor` (the read-only `view` command is allowed), `apply_patch` (paths from `*** Add File:`, `*** Update File:` and `*** Move to:` are checked; `*** Delete File:` is a deletion, not a creation, and stays allowed) — argument layer + fs-intent layer.
- Shell tools: `pwsh`, `bash`, `terminal_send` (`command` / `text`; `workdir` is resolved against the current cwd, and relative names after `cd`/`Set-Location` use the new directory).

Shell heuristic: when the command contains a creation verb (`New-Item`/`mkdir`/`md`/`ni`/`touch`/`Set-Content`/`Add-Content`/`Out-File`/`Tee-Object`/`Copy-Item`/`Move-Item`/`xcopy`/`robocopy`/`cp`/`mv`/`tee`/`install`/`ln`/`>` redirection) and one of its **path operands** resolves to a root-level temp name, the call is denied. Free-text arguments such as `-Value`/`-Content` are skipped to avoid false positives like `Set-Content -Value "console.log"`; inline operands such as `-FilePath:_tmp/a` and `--target-directory=_tmp` are inspected as paths too.

Default denial text (overridable with `reasonTemplate`). The built-in default below is Chinese: the
plugin ships no per-locale copy, and the denial text is part of the configuration, not of the
browser locale. To hand an English denial to the model, set `reasonTemplate`, for example
`'Write temporary artifacts under {tmpDir}/<task-name>/ instead of the repository root: {name}'`.

```text
禁止在仓库根目录创建临时项 "_tmp_probe"。临时产物请写入 tmp/<任务名>/ 下；具体约定见项目约定文件（如 AGENTS.md）中的临时文件规则。
```

## Configuration

The `config:` block is entirely optional:

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch (`false` disables the plugin) |
| `showInSettings` | `false` | Show the plugin in the DSH Settings dialog navigation; off by default, the plugin page remains reachable from the Plugins page row |
| `mode` | `deny` | `deny` rejects; `warn` only logs `would-deny` and allows (staged rollout) |
| `tmpDirName` | `tmp` | Unified temp directory name; must be a single path segment, invalid values fall back to `tmp` |
| `ensureTmpDir` | `true` | Create the unified temp dir when missing (turn start, denial, mounted pinned root) |
| `ensureGitignore` | `true` | Ensure the workspace-root `.gitignore` ignores `/<tmpDir>/`; equivalent rules are not duplicated, and non-Git directories are written too (a later `git init` is already covered) |
| `allowRootNames` | `[]` | Extra allowed root-level names (appended on top of the defaults); entries must be single path segments |
| `denyNamePatterns` | `['^(?:\.*_?tmp\|\.*temp\|\.*scratch\|\.*test[-_]?out)(?=$|[._-]\|\d)']` | Array of root-level temp-name regexes; **replaces the defaults**; `[]` keeps the defaults; a non-array value warns and falls back |
| `denyFileExtensions` | `['.log','.tmp','.bak','.orig','.rej']` | Root-level temp-file extensions; `[]` disables the extension rule. Missing leading dots are normalized with a warning in profile patches and rejected by the settings form |
| `extraWriteTools` | `[]` | Extra "file-path" tool names (added to `write`/`edit`/`str_replace_editor`) |
| `extraShellTools` | `[]` | Extra "shell" tool names (added to `pwsh`/`bash`/`terminal_send`) |
| `quarantine` | `strict` | `strict` = sweep new root-level temp entries at turn end; `off` = disable the sweep |
| `quarantineDirName` | `_quarantine` | Sweep target directory (under `tmpDirName`); invalid values warn and fall back to `_quarantine` |
| `reasonTemplate` | see above | Denial text; supports `{name}` and `{tmpDir}` |
| `workspaceRoot` | empty | **When non-empty it wins over session resolution** (fixed root / multi-workspace deployments). It must exist and be an accessible directory; otherwise writes fail closed until it is repaired |
| `logFile` | `<state dir>/root-temp-guard.log` | Install/deny/config-warning log (default `~/.dsh/root-temp-guard/root-temp-guard.log`; `$DSH_HOME` moves the root); relative paths resolve against the state dir; **changes apply immediately** (each write resolves the current `logFile`), and the first write per path rotates a file over 5 MB to `.1` |

Example — use `scratchpad` as the temp directory and observe in `warn` mode first:

```yaml
- insert:
    - id: root-temp-guard
      name: 'C:\Users\<you>\.dsh\plugins\dsh-root-temp-guard\index.mjs'
      config:
        mode: warn
        tmpDirName: scratchpad
        reasonTemplate: 'Write temporary artifacts under {tmpDir}/<task-name>/ instead: {name}'
```

## Install

The plugin is a DSH **profile bundle**: `package.json` declares `dsh.bundle.patch` → `cordis.patch.yml`, so installing it makes DSH insert the `root-temp-guard` row automatically (defaults: `showInSettings: false`, `tmpDirName: tmp`, `quarantine: strict`). No manual patch edit is required.

> **The npm package is the only supported source.** Do **not** `insert` the plugin directory by absolute path into `cordis.patch.yml`: it ties the plugin to a local directory and, once the npm bundle is installed too, leaves an old row with the same id that shadows the bundle's row — every update then fails at the enable step (see “Migrating from the old absolute-path install” below).

### Desktop / web / headless

- **Desktop app**: **Plugins → Add plugin**, enter `dsh-root-temp-guard` (or install it from the plugin market); use the row's **Update** button for later versions.
- **Web / headless / custom profiles**:

  ```powershell
  dsh plugin --profile web add dsh-root-temp-guard
  ```

  `dsh plugin add` installs the dependency and adds the package to the profile's `dsh.profile.bundles`; the bundled `cordis.patch.yml` is then loaded. Verify:

  ```powershell
  dsh --profile web --dump-config | Select-String -Context 0,6 'dsh-root-temp-guard'
  ```

  The dump should contain `- id: root-temp-guard`, `tmpDirName: tmp`, `quarantine: strict`.

### Overriding defaults

Override them from the profile's own `cordis.patch.yml` by id (this replaces that row's whole `config`):

```yaml
- id: root-temp-guard
  config:
    tmpDirName: scratchpad
```

> ⚠️ Override `config` only; **do not rename `id: root-temp-guard`**. The settings page namespace and the `plugins.row.config` key (`dsh-root-temp-guard#root-temp-guard`) are looked up by that id, so a renamed row makes the page report that no editable configuration is available.

### Migrating from the old absolute-path install (read this if an update fails)

Versions up to 0.9.3 told desktop users to `insert` the plugin directory by absolute path into the `desktop` profile. If that was done and an npm bundle was installed later:

- the profile patch still contains an old `insert` row with `id: root-temp-guard`, composed after the bundle layer;
- once the local directory is moved or deleted, or an npm update replaces the package directory, the `index.mjs` that row names no longer exists;
- the update flow fails when it tries to enable the row, and the rollback reinstall fails the same way.

Fix: open `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`, delete the whole absolute-path `- insert:` block (keep the configuration by converting it to the `- id: root-temp-guard` override shown above), let the profile reload, then reinstall or update. Self-check: the row's module name must be `dsh-root-temp-guard`; if it shows `file:///...`, a stale row is still there.

The old log `<plugin dir>/state/root-temp-guard.log` is not migrated automatically; copy it to `~/.dsh/root-temp-guard/root-temp-guard.log` if it still exists (the new default lives in the user-level state directory, moved by `$DSH_HOME`).

### Local development (debug only, never written into a profile)

```powershell
dsh headless --patch <temporary yaml containing the root-temp-guard insert> "hello"
```

> Only for a one-off `--patch` debug run; install production copies from npm.

## Settings entry

- **Plugin page (always available)**: open **Plugins** → the installed bundle → click **Temp file ›** under its components. The row always registers `plugins.row.config`, so this page works whether or not the DSH Settings dialog entry is shown.
- **DSH Settings dialog entry** (`showInSettings`, default `false`): tick **Show entry in DSH Settings dialog** on the plugin page and save to add **Temp file** to the Settings dialog navigation; clear it and save to remove the entry. The change applies immediately.

## Graphical settings page

Once installed, the DSH Web client loads this package's browser half (`dsh.client`). The plugin page is always available from `plugins.row.config`; the DSH Settings dialog entry is opt-in:

- **Plugins → Installed → `dsh-root-temp-guard` → the `root-temp-guard` row → Configure** (`plugins.row.config`): always registered; opens the settings form.
- **Settings → "Temp file"** (`settings.section`, DSH 0.3's seat for a plugin's own settings page): registered only while `showInSettings` is `true` (default `false`).

> This plugin does not register `plugins.item`: DSH reserves that list for the official settings pages (General / Models / Plugins …), where a third-party entry would be presented as an official one.

The desktop app's embedded Web UI works the same way.

<p align="center">
  <img src="assets/settings-page.png" alt="Temp file graphical settings page" width="520"><br>
  <sub>The screenshot shows the 0.10 page; 0.11 grouped the fields into six cards, 0.13 adopted the privacy-check row layout, and since 0.14 the cards are single-column with a ⓘ tooltip per field — this screenshot is not refreshed yet</sub>
</p>

- The page covers every option across six cards — Basics, Unified temp directory, Deny rules, Tool coverage, Turn-end sweep and Advanced: enabled switch, `deny`/`warn`, unified temp directory, sweep policy and target directory, extra allowed names, name regexes, extensions, extra file/shell tools, pinned root, log file and denial text;
- Cards sit in a **single column stacked downwards** (the settings panel gives the page about 580px, where two columns squeeze every label into a vertical string); each field is one label-left/control-right row, long inputs (regexes, denial text) take the full row, content-sized selects use the shared DSH Menu primitive for General Settings-style popups and align to the same right edge as text inputs and checkboxes, section cards use the same 0.5px settings-card stroke, fill, 20px radius and 16px padding with 0.5px solid row separators, the explanation is an ⓘ hover tooltip after the label, and light/dark themes follow the `--dsw-alias-*` tokens;
- Values are validated per field before saving: directory names must be a single path segment, name regexes must compile, a pinned root must be absolute, and tool names cannot contain whitespace; an invalid draft is never written to the profile, and the error appears under its field;
- The bottom “Save and apply” card shows the number of unsaved changes; **Discard changes** only drops the local draft, **Restore defaults** clears that field's profile override (back to the inherited/default value), and save/validation feedback appears as a bottom-right toast;
- Saving goes through the DSH settings service (`ctx.configForms`) into the profile's Cordis patch; the Host `Config` schema is root-`.volatile()`, so **saved values apply immediately without a restart or remount**;
- Styling uses only DSH's published `--dsw-alias-*` theme tokens, so light and dark themes are both followed; the Plugins row page omits the title and description the host already shows;
- **Restart the host once after upgrading and refresh the page**: the browser half is loaded at startup, so the settings entry above appears only afterwards;
- headless / ACP profiles have no Web client, so they show no page; edit `cordis.patch.yml` as described below;
- `vendor/` contains `@deepseek-ai/schemastery` and `@deepseek-ai/cosmokit` (MIT, see `vendor/README.md`), so a desktop profile inserted by absolute path with no `node_modules` still gets the schema without extra npm dependencies.

> The browser half is a hand-written bundle (`lib/client.js`, DSH `__ModuleLoader__` format, no build step); `dsh.client.platform` is `web` only, so pure CLI hosts never load it.

## Display metadata in the Plugin Manager

The package ships display metadata that the Plugin Manager and the plugin details page read **without activating the bundle**:

- the top-level `icon` in `package.json` → `assets/icon.svg` (the `./icon` export points at the same file), so plugin rows and the details page show the plugin's own icon;
- `meta.title` / `meta.description` in `locale/en.json` and `locale/zh.json`, chosen by the DSH interface language; missing fields fall back to the package name and the `package.json` description;
- no `meta.detail` is declared, so the details page falls back to the package `README.md`, as DSH documents;
- this metadata affects the interface only. The denial text the model sees still comes from `reasonTemplate` (Chinese by default, see above).

## Verify

```powershell
cd <repository checkout>
npm test                        # 122 cases, including real-filesystem quarantine/prepare, Config schema, client bundle, display metadata, release gate and promotion-asset tests
npm run pack:check              # ask npm for the real packed list: 22 files, including cordis.patch.yml and locale/, excluding test/, docs/, state/
npm run verify                  # both of the above; `npm publish` runs it through prepublishOnly
Get-Content "$env:USERPROFILE\.dsh\root-temp-guard\root-temp-guard.log"
```

Example log:

```text
2026-11-03T... plugin.mounted pid=... mode=deny quarantine=strict
2026-11-03T... deny source=tool tool=pwsh reason=...
2026-11-03T... deny source=fs tool=write target=...\tmp\link\_tmp_x\a.txt reason=...
2026-11-03T... quarantine.moved name=_tmp_sneaky -> ...\tmp\_quarantine\2026-11-03T...-_tmp_sneaky
2026-11-03T... quarantine.done moved=1 pending=0 active=0 cause=turn dir=...\tmp\_quarantine
2026-11-03T... quarantine.deferred root=... active=1 cause=turn sessions=session-b   # nothing new since every active start
2026-11-03T... plugin.disposed
```

In `mode: warn` the same lines start with `would-deny` (logged, not blocked); the sweep layer logs `quarantine.would-move` instead.

## Release (maintainers)

With a clean working tree, in this order:

```powershell
npm run verify                                     # 1) gate: tests + real packed file list
npm publish                                        # 2) publish first: the index only lists published versions
npm run market:index                               # 3) rebuild it from the npm versions, times and metrics
git add docs && git commit -m "chore: refresh market index"
git tag v<version> && git push origin main --tags   # 4) tag; must equal the package.json version
```

- **`npm run pack:check`** (`scripts/check-pack.mjs`) does not restate the `files` whitelist; it asks npm for the real list (`npm pack --dry-run --json`) and asserts three things: every runtime file is present (`index.mjs`, `cordis.patch.yml`, `lib/client.js`, both locale files, the icon, the vendored schemastery/cosmokit copies, README/LICENSE); nothing dev-only or repository-local is published (`state/`, `docs/`, `test/`, `scripts/`, `.github/`, dotfiles, `*.log`, `*.tgz`); and no `files` entry has gone stale by matching nothing.
- **`docs/index.json` is registry-driven now**: `npm run market:index` regenerates it from the npm registry, so **never edit it by hand**; after publishing, run `npm run market:index` and commit `docs/` (GitHub Pages refreshes automatically).
- **`prepublishOnly`** is `npm run verify`, so `npm publish` cannot ship an untested tarball or a leaked file without anyone remembering to check. Locally the token comes from `~/.npmrc`.
- **CI publishing**: pushing a `v*` tag runs `.github/workflows/publish.yml`, which first checks that the tag equals the `package.json` version and then publishes with `--provenance --access public`. Authentication is either **Trusted Publishing** on npmjs.com (recommended, no secret) or a granular token in the `NPM_TOKEN` secret with the matching comment in the workflow uncommented. A version that is already on npm is skipped instead of re-published; a local `npm publish` needs the account's one-time password.
- This repository deliberately has **no** `.npmrc`: it is gitignored so a publish token cannot be committed to a public repository.

## Plugin market and community listings

- **Project page (GitHub Pages)**: <https://lizhijie429.github.io/dsh-root-temp-guard/> — the four layers, the graphical settings page, and both installation modes on one page
- **DSH Plugin authorization**: This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.
- **DSH plugin-market index (format 1)**: <https://lizhijie429.github.io/dsh-root-temp-guard/index.json>; the unified index for all four plugins: <https://lizhijie429.github.io/dsh-plugins/index.json>
  - Subscribe in DSH: **Plugins → Experimental plugins → enable "Custom plugin market" → "Discover" → "Add index source"**, then paste the URL
  - The index installs from **npm**: it lists every published, non-deprecated version that declares `dsh.bundle`, with that version's real publish time and `engines.dsh`; it also declares the `dev` category, the workspace / hygiene / settings labels and the `github_stars` + `npm_weekly_downloads` sort keys (a metric that cannot be read is omitted, as the format defines)
  - Regenerate: **`npm publish` first, then** `npm run market:index` — the script refuses to advertise a version the registry does not serve, and copies the icon into `docs/icons/`; committing `docs/` refreshes Pages automatically
  - The index is validated with the official `@deepseek-ai/dsh-plugin-market-index@0.2.2-rc.5` (`parseMarketIndex` + `marketInstallTarget`)
- **awesome-dsh-plugin**: listed as `data/plugins/lizhijie429__dsh-root-temp-guard.yml` ([PR #11726](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/11726), merged)
- **DSH Plugin Hub**: <https://dshpluginhub.ai/zh/plugins/dsh-root-temp-guard> (third-party directory, auto-listed from GitHub)
- **DSH Hub**: <https://dsh-hub.cc/plugins/lizhijie429/dsh-root-temp-guard> (third-party directory, synced from the repo/README)
- **deepseekplugin.org**: auto-listed in the community directory at <https://deepseekplugin.org/plugins/submitted?slug=lizhijie429-2f-dsh-2d-root-2d-temp-2d-guard>; submission form: <https://deepseekplugin.org/submit>
- **npm**: <https://www.npmjs.com/package/dsh-root-temp-guard> — published; `dsh plugin --profile web add dsh-root-temp-guard` works directly.
- **Publish whitelist**: `files` in `package.json` decides what ships (currently 23 runtime files, including `dsh-plugin-runtime-gate.config.json`; `npm run pack:check` lists them); the root `.npmignore` is the backstop and takes over if `files` is removed or loosened.

## Changelog

| Version | Highlights |
| --- | --- |
| `0.15.10` | Plugin details continue to fall back to the packaged `README.md`; both READMEs now end with sibling-plugin title links to their GitHub repositories; adds metadata regression coverage |
| `0.15.9` | Adds opt-in `showInSettings` (default `false`) for the DSH Settings dialog while keeping the plugin-page entry; pure output redirections check only the redirect target, avoiding false positives from echoed content |
| `0.15.8` | Re-verified on DSH 0.3.0-rc.5; widened `fs/*-intent` decisions now trust realpath `targetKey` over lexical `displayPath`; attached POSIX redirections are parsed while PowerShell literal arguments are not misclassified; ships a runtime-gate config declaring the `.gitignore` / `tmp` activation scaffold (real rc.5 gate: 19 checks pass) |
| `0.15.7` | Landing page now includes a DSH plugin family section linking the other three plugins while marking this page as current; package behavior is unchanged |
| `0.15.6` | Settings section cards now use DSH General Settings' 0.5px settings-card stroke and fill, 20px radius and 16px padding, with 0.5px solid row separators; tests assert the card tokens and spacing |
| `0.15.5` | Pinned `workspaceRoot` now fails closed when missing/unreadable/non-directory; shell checks are scoped to mutating command segments and ignore comparison/content operands; missing leading dots in `denyFileExtensions` are normalized with warnings; `allowRootNames` rejects multi-segment values; invalid `quarantineDirName` now warns |
| `0.15.4` | Replaced native selects with the shared DSH Menu primitive so the open dropdown matches General Settings' rounded surface, selected check, hover and keyboard navigation; the trigger keeps its filled style and right-edge alignment |
| `0.15.3` | Settings dropdowns now use DSH General Settings' filled-selector background, hover and radius tokens, shrink to their content and align flush with text inputs and checkboxes on the right; labels remain left-aligned |
| `0.15.2` | Settings navigation now uses a 16×16 DSH-style monochrome outline folder SVG (`currentColor`, 1.3px stroke, no gradients or custom opacity); the full-colour plugin-row and market-card icon is unchanged |
| `0.15.0` | Concurrent sessions now really sweep: every `turn/end` sweeps, moving only entries that appeared after every still-active session started (an entry that pre-dates another active session is never moved), instead of deferring forever as before; a session moved into a `tmp-wt` / `tmp/<task>` subdirectory keeps that subtree usable while root-level temp entries stay denied; `logFile` changes apply immediately; config warnings are re-logged after `loader/volatile-update`; the row page is skipped when the host lacks `configForms.whileServed`; `engines.dsh` → `^0.3.0-rc.4`, `engines.node` → `>=24.9` |
| `0.14.1` | Fixed clipped settings tooltips: the bubble is fixed-positioned and placed from the ⓘ rect (clamped to the window, flipped below the label when there is no room above, arrow follows the icon), with a viewport-aware width cap; options, defaults and the save mechanism are unchanged |
| `0.14.0` | Field explanations became label tooltips (ⓘ icon, dark bubble with arrow, fade-up) and left the row; the card grid dropped to one column, fixing labels stacked one character per line in the narrow settings panel; options, defaults and the save mechanism are unchanged |
| `0.13.0` | Settings page rebuilt around the Push Privacy Guard UI: hero with an “Applies live” badge, two-column card grid, label/control rows, bottom save card and toast feedback; options, defaults and the save mechanism are unchanged |
| `0.12.0` | Removed the settings-page **Plugin update** panel and the `/root-temp-guard/update` route (including the DSH Market check/update/rollback/restart calls) with their copy and styles; update the plugin from the Plugins page or with `npm`; guards, sweep, temp-directory setup and configuration are unchanged |
| `0.11.0` | Settings page rebuilt in the task-notifier structure: six titled cards with hints and a two-column grid, per-field validation, an unsaved-change count, Discard changes, and clearer save/reset feedback; styling moved to `--dsw-alias-*` theme tokens (fixing dark mode and duplicate row-page titles); a post-update re-check no longer drops the Restart / Rollback buttons |
| `0.10.1` | UI display name drops “manager”, changing from “Temp file manager” to “Temp file”; `ensureGitignore` also writes the root `.gitignore` for non-Git workspaces; package name, row id and other behavior are unchanged |
| `0.10.0` | UI display name shortened to “Temp file manager”; automatic temp-directory setup: `ensureTmpDir`/`ensureGitignore` default to on and create `tmp/` plus a `/<tmpDir>/` entry in the repository-root `.gitignore` at turn start, on a denial and for a pinned root; preparation is fail-open, deduplicated and silent when it changes nothing |
| `0.9.3` | Adapted to DSH 0.3.0-rc.4: the workspace root is the session's current boundary, widened back to the original directory when nested inside it; the settings page is a `settings.section`; the client dependency is `dsh-client-ui-settings-general` (0.3 removed `dsh-client-ui-settings-plugins`); `engines.dsh` → `>=0.2.1-0 <0.4.0-0`, `engines.node` → 24.22.3+; **a settings-page update check and online update** (`git pull --ff-only` for a checkout, DSH Market's public update API for an npm bundle, check-only for a directory install); plus the earlier 0.9.3 fixes (settings hook order, `session/disposed` releasing the sweep counter, shell-expansion fragments skipped, the format-1 `dist-tags` member removed from the market index) |
| `0.9.2` | Market index installs from npm and declares a category, labels and the GitHub-stars / npm-weekly-downloads sort keys; the generator refuses unpublished versions; the publish workflow supports OIDC trusted publishing and skips an already-published version; docs now say npm is live |
| `0.9.1` | `plugins.item` settings card so absolute-path desktop profiles get the page; Plugin Manager display metadata (top-level `icon` + `locale/*.json`); publish whitelist and root `.npmignore`; `mode: warn` audit lines now read `would-deny`; `denyNamePatterns` warns and falls back when it is not an array; docs cover both entry points and the display metadata |
| `0.9.0` | Host `Config` schema (root `.volatile()`) + Web graphical settings page; vendored schemastery/cosmokit; live saves |
| `0.8.0` | Concurrent-turn quarantine deferral, pending retries, shell inline operands, `apply_patch` parser parity |
| `0.7.0` | Adapted to DSH 0.2.2 pipeline changes (`fs/delete-intent`, etc.) |

## Known limitations

- **Not a security boundary**: shell checks are heuristic text matching; `node -e "fs.mkdirSync(...)"`, shell variables/functions/aliases, PowerShell pipeline composition and scripts that create directories indirectly can bypass it. The creation verbs listed above (including `xcopy`/`robocopy`) match literal command text only, so a variable or an indirect call defeats them.
- **Shell checks are heuristic and segment-scoped**: only operands in a command segment that contains a creation verb/redirection are inspected, comparison flags such as `-match`/`-like` and content flags are ignored, and a literal in a later `Write-Output`/`Get-ChildItem` command is not treated as a path. The checker still only tracks simple `cd`/`Set-Location`: `pushd` stacks and variable expansion (`$DIR`, `%TEMP%`, `~`) cannot be evaluated statically; an unknown `cd` target falls back to the workspace-root base (deny-biased, may cause false positives), while an ordinary argument containing a shell expansion (`$VAR`, `%VAR%`, backticks, `$(...)`, `${...}`) is skipped as unknowable instead of being guessed as a literal path; `cd` inside pipeline subcommands is not tracked.
- **Symlinks / junctions**: file-tool writes go through the fs-intent layer and are judged by realpath identity, so a root temp entry hidden behind `tmp/link` is denied; **shell text** is still matched literally and cannot see junctions. Plain UNC paths (`\\server\share`) are treated as outside the workspace and left alone.
- **The fs-intent layer only covers write/edit intents**: `fs/write-intent` and `fs/edit-intent` cover `write`/`edit`/`str_replace_editor`/`apply_patch`; the 0.2.2 `fs/delete-intent` and `fs/observed` events are not observed here (deletion is not creation, observation is not mutation). Other plugins calling the `ctx.fs` service directly (no intent event) are not covered.
- **Only known tools/pipelines are covered**: built-ins `write`/`edit`/`str_replace_editor`/`apply_patch`/`pwsh`/`bash`/`terminal_send` are covered by default; new path-shaped tools can be added via `extraWriteTools` and new shell tools via `extraShellTools`; patch-shaped third-party tools need parser support in code.
- **MCP / third-party plugin tools are not covered by default**: arbitrary tool names registered by `dsh-mcp-client` or other plugins (e.g. a filesystem MCP's `write_file`/`create_directory`) are outside the default sets, and they usually do not go through `ctx.fs` intents either, so only the turn-end sweep (when the name matches) or the sandbox stops them. Add them explicitly with `extraWriteTools`/`extraShellTools` when needed.
- **Direct filesystem calls inside PTC `run_code` programs**: nested **tool** calls go through the same policy pipeline (guarded), but code that calls `fs` directly (e.g. `require('fs').mkdirSync`) bypasses `ctx.tools`/`ctx.fs` and is only covered by the sweep/sandbox.
- **Agentless calls are not checked**: without a session there is no workspace context, so the guard allows the call (fail-open).
- **Remote execution hosts (`exec-host`) are outside its scope**: since DSH 0.3 a tool call can target a remote execution host, where both the workspace root and the `fs/*-intent` targets are remote paths; comparing them with the local root makes the guard treat them as outside the workspace and allow the call (fail-open). The host's own sandbox/workspace policy owns those files.
- **The graphical settings page only exists in the Web client**: the entry points are an installed package's row configuration (`plugins.row.config`, always available) and the opt-in Settings → Temp file section (`settings.section`, default off via `showInSettings`); headless / ACP profiles have no browser half, so they neither show the page nor load `lib/client.js` — edit `cordis.patch.yml` there. The page also needs DSH's settings/config-editor services (the 0.2.2 base bundle and later provide them).
- **The workspace root follows the session directory**: after `enter_worktree` / SDK `setWorkingDirectory` moves a session to another checkout, the guard protects the NEW checkout's root (the sandbox boundary owns the original project); a move into a subdirectory of the original directory widens the boundary back to it and allows writes below that subdirectory. Pin `workspaceRoot` when a deployment needs one fixed root.
- **The Config schema is intentionally permissive**: root `.volatile()` plus `any` fields keep legacy configs loadable and make every field editable by the page; invalid values are still reported by `normalizeConfig` at runtime and fall back to defaults, so a bad value may save but behave as the fallback.
- **Subagent / workflow / PTC coverage is not end-to-end tested**: they share the same registry in principle, but there is no integration test yet; do not treat it as a guarantee. (Concurrent sessions are handled by sweeping at every turn end for entries new to all active sessions, see "Four enforcement layers".)
- **Sweep semantics**: every `turn/end` / `session/disposed` attempts a sweep; only entries that appeared after every still-active session started, are not allow-listed and look like temp artifacts are moved — an entry that already existed when another active session started is never moved, and when nothing is provably new `quarantine.deferred` names the sessions still holding the root. Documented window: a temp entry created by another session after that session started may be swept by the first turn that ends. A failed baseline/start-snapshot read skips that root; entries are moved (recoverable under `tmp/_quarantine/`), at most 50 per sweep, and entries over the cap or whose rename failed become pending and are retried by later sweeps (up to 500 remembered per root); in `mode: warn` only `would-move` is logged. If a background process still writes into the directory, the rename can fail and is logged as `quarantine.move-failed` (also retried).
- **Automatic `.gitignore` edit**: only the workspace root's `.gitignore` is touched (never a parent repository's); a non-Git workspace is written too, and a read-only or unwritable file only logs `prepare.ignore-write-failed`.
- **Logging**: the first write per path rotates a file over 5 MB to `.1`; no rotation while running; changing `logFile` applies immediately (each write resolves the current value); write failures are swallowed.
- **Fail-open**: internal errors allow the call and are logged as `guard.error` / `pre-execute.error` / `fs-intent.error`.

## Uninstall

Remove the corresponding `insert` entry from `cordis.patch.yml`, or set `config.enabled` to `false` and restart.

## License

MIT — see [LICENSE](LICENSE).

## Other plugins

- [DSH Task Notifier](https://github.com/lizhijie429/dsh-task-notifier)
- [Push Privacy Guard](https://github.com/lizhijie429/dsh-push-privacy-guard)
- [Runtime Gate](https://github.com/lizhijie429/dsh-plugin-runtime-gate)
