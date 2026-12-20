# dsh-root-temp-guard

[![test](https://github.com/lizhijie429/dsh-root-temp-guard/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/lizhijie429/dsh-root-temp-guard/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/dsh-root-temp-guard.svg)](https://www.npmjs.com/package/dsh-root-temp-guard)
[![release](https://img.shields.io/github/v/release/lizhijie429/dsh-root-temp-guard?display_name=tag)](https://github.com/lizhijie429/dsh-root-temp-guard/releases)

[English](README.en.md) | 简体中文 | [项目主页](https://lizhijie429.github.io/dsh-root-temp-guard/)

DSH Host 插件：在工具调用层拦截"在工作区根目录创建临时目录 / 临时文件"，并自动准备统一临时目录（缺失时创建、写入 `.gitignore`），把"临时产物统一放临时目录"的项目约定从**文字规则**升级为**执行期拦截**。

**安装**：`dsh plugin --profile web add dsh-root-temp-guard`（已发布到 npm；桌面端从插件页安装，见[安装](#安装)）

> ⚠️ **定位说明**：这是一个**卫生/约定守卫**，不是安全边界。文件类工具走参数层（提前拒绝 + 单调守卫）与已解析目标层，命令类只做启发式文本匹配。不要依赖它防御恶意行为——真正的边界是 DSH 沙箱。

## 版本亮点

- **0.15.0**：并发会话下清扫真正执行——`turn/end` 不再等待"最后一个回合"（旧行为在 Agent Teams / workflow / 多窗口下会一直写 `quarantine.deferred`，审计日志里从未出现 `quarantine.done`）。现在每个回合结束都清扫，但只移动"**所有仍活跃会话启动之后才出现**"的临时项：另一个活跃会话启动前已存在的条目不会被移动，安全底线不变。同时修复会话被移入名为 `tmp-wt` / `tmp/<任务名>` 的子目录时的整片误拒（该子目录子树内放行，根目录旁的临时项仍拦截）；`logFile` 改为即时生效（无需重启或重挂载）；配置告警在 `loader/volatile-update` 后重新写入日志；插件行配置页在宿主缺少 `configForms.whileServed` 时安全跳过；设置导航注册 `settings.section.icon`（与分栏同 id，使用 `assets/icon.svg` 的文件夹+时钟图形）。`engines.dsh` 收紧为 `^0.3.0-rc.4`、`engines.node` 改为 `>=24.9`。
- **0.14.1**：修复设置页字段说明 tooltip 被裁剪——气泡从「相对 ⓘ 图标绝对定位、水平居中」改为固定定位并按图标位置计算坐标：横向夹在窗口内、上方空间不足时翻到标签下方、箭头跟随图标；宽度上限改为 `min(280px, calc(100vw - 16px))`。长说明不会再被设置面板滚动区（`overflow`）截掉左半截或顶部。配置项、默认值与保存机制不变。
- **0.14.0**：设置页每个配置项的说明从控件下方的小字改为标签后的 ⓘ 图标，鼠标悬停显示深色 tooltip（参考 Element Plus：`#303133` 深色底、6px 圆角、底部小箭头、淡入并上浮 4px、最大宽度 280px）；说明文字仍保留在 DOM 中供 `aria-describedby` 引用，行高也因此收紧。同时卡片由两列改为单列、一块一块向下排布——设置弹窗内容区只有约 580px，媒体查询按窗口宽度判断不会触发，两列会把标签挤成竖排。配置项、默认值与保存机制不变。
- **0.13.1**：插件图标按 DSH 官方插件图标的语言重绘——36×36 画布、浅蓝到深蓝的短渐变、白色细节与少量青色点缀，不画底板（圆角底砖由 Plugin Manager 绘制）；图标格式由 PNG 换成 SVG（`assets/icon.svg`，同步更新顶层 `icon`、`./icon` 导出、市场与文档图标），旧 `assets/icon.png` 删除。功能、配置与默认值不变。
- **0.13.0**：设置页按**隐私检查**的 UI 重构——顶部改为标题 + 副标题 + 「即时生效」徽标，6 张分组卡片放进自适应两列网格；字段改成「左侧标签、右侧控件」的隐私检查式行布局（宽字段如正则/拒绝文案仍独占整行），行间用虚线分隔；底部「保存与生效」卡片集中放置保存 / 放弃修改 / 恢复默认，并显示未保存计数；保存、失败、恢复默认等反馈改为右下角临时提示（toast），字段校验错误仍就地标红。保存机制、配置项与默认值不变，页面仍是注册在 `settings.section` / `plugins.row.config` 的 React 组件（不使用 iframe）。
- **0.12.0**：移除设置页的「插件更新」面板与 `/root-temp-guard/update` 路由（含对 DSH Market 更新 API 的调用）；更新插件请使用插件页或 `npm`。其余配置项、默认值与拦截行为不变。
- **0.11.0**：设置页按「任务通知」的结构重做——15 项配置分入 6 张分组卡片（基本、临时目录、拦截规则、工具覆盖、清扫、高级），每张卡片带一句说明，字段按两列排布；保存前逐字段校验（目录名必须是单层目录、正则必须可编译、固定根目录必须是绝对路径、工具名不能含空白），错误就地标红并带无障碍描述；底部显示未保存修改数，并新增「放弃修改」，保存成功 / 失败 / 恢复默认都有明确提示；样式改用 DSH 0.3 发布的 `--dsw-alias-*` 主题令牌（旧的 `--dsw-color-*` 在 0.3 中不存在，深色模式会退回浅色），插件行配置页也不再重复宿主已显示的标题与描述。配置项、默认值与保存机制不变。
- **0.10.1**：界面显示名再去掉「管理」，改为 **「临时文件」**（英文 `Temp file`）。`ensureGitignore` 不再要求工作区已经是 Git 仓库：非 Git 目录也会写入根 `.gitignore`，之后 `git init` 即可生效。包名、行 id、配置项与其余行为不变。
- **0.10.0**：界面显示名由「根目录临时文件守卫」缩短为 **「临时文件管理」**（英文 `Temp file manager`；包名、行 id、设置命名空间均不变，升级无需迁移）。新增**临时目录自动准备**：`turn/start`（以及任意一次拦截发生时）检查工作区根目录，缺少统一临时目录就创建，并在工作区根目录的 `.gitignore` 中补上 `/<tmpDir>/`（已有等价规则不重复写、非 Git 目录跳过）；两个开关 `ensureTmpDir`、`ensureGitignore` 默认开启，可在设置页关闭。准备过程 fail-open，只记录 `prepare.*` 日志；配置了固定 `workspaceRoot` 时挂载即准备。
- **0.9.4**：状态目录移出安装包——调试日志改到用户级 `~/.dsh/root-temp-guard/root-temp-guard.log`（设置 `$DSH_HOME` 时随根目录变化），`npm`/`pnpm` 更新不再清掉日志；安装文档改为 **npm 唯一来源**，桌面端用插件页安装/更新，绝对路径挂载降级为仅本地调试，并补充“从旧版绝对路径安装迁移”的排障说明（旧行会覆盖 bundle 行，使更新停在启用阶段）。
- **0.9.3**：适配 DSH **0.3.0-rc.4**——工作区根目录以会话的当前工作区边界（`sandboxPolicy.resolve()`，0.2.2-rc.4 起随 `enter_worktree` / SDK 目录移动）为准；该边界若落在会话原目录的子目录内，则回退到会话原目录（`session.header.cwd`），避免漏判项目根、也避免误杀 `tmp/` 内的合法写入。设置页入口改为 **设置 → 「根目录临时文件守卫」**（`settings.section`；0.3 没有 `settings.plugins.tab` 插槽）；客户端依赖移除 0.3 已删除的 `@deepseek-ai/dsh-client-ui-settings-plugins`，改为 `@deepseek-ai/dsh-client-ui-settings-general`；`engines.dsh` 放宽到 `>=0.2.1-0 <0.4.0-0`，`engines.node` 对齐 DSH 0.3 的 Node `^24.22.3 || >=26.13.1`。**新增设置页「插件更新」面板**：检查 npm / Git 上游的新版本；Git 检出可一键 `git pull --ff-only`；**npm 组合包优先走 DSH Market 公共更新 API v1**（安装后版本校验、发布冷却、回滚、进度轮询、drain），Market 缺失时回退插件管理器；目录安装只检查并提示手动更新。同时保留：设置页在配置文档到达前挂载的 Hook 顺序修复、会话在回合中被销毁时释放清扫计数（`quarantine.deferred` 会列出仍占用该根目录的会话）、shell 展开片段跳过。
- **0.9.2**：插件市场索引改为从 **npm** 安装，并声明分类 `dev`、标签（workspace / hygiene / settings）与排序键（GitHub 星标 / npm 周下载量）——DSH「发现」页可按标签筛选、按下载量或星标排序；索引生成器拒绝写入尚未发布的版本。
- **0.9.1**：插件页「内置插件配置」新增 **根目录临时文件守卫** 卡片；按绝对路径手动插入的桌面 profile 也能打开图形化设置页；新增 Plugin Manager 显示元数据（图标 + 中英文标题/描述），并补齐 npm 打包白名单与根 `.npmignore`。
- **0.9.0**：新增 Host Config schema 与图形化设置页（13 项配置）；保存通过 `.volatile()` 配置实时生效，无需重启。
- **0.8.0**：并发会话清扫延迟、pending 重试、shell 内联参数、`apply_patch` 解析对齐等工作管线修复。

## 四层拦截

1. **提前拒绝层**（DSH 0.2.2+）：`tools/pre-execute` 在**审批之前**运行，命中临时项时直接返回 `deny`，不会先弹审批再拒绝；`warn` 模式下只记 `stage=pre` 日志并继续。
2. **单调守卫层**：`ctx.tools.guard()` 在审批之后、执行之前运行，用工具参数 + 会话**当前工作目录**（`workingDirectory.get(session)`）判定。它是 owner policy，其它插件无法把拒绝改回允许。模型执行 `working_directory { cd: "tmp" }` 后再写 `../_tmp_x`，也会按真实 cwd 解析并拦截。
3. **已解析目标层**：监听 DSH 的 `fs/write-intent` / `fs/edit-intent` waterfall（`write` / `edit` / `str_replace_editor` / `apply_patch` 都会触发），在 DSH 完成路径解析后、真正写盘前判定。这一层拿到 **realpath 身份**，因此 `tmp/link` 这类 junction/symlink 也无法把根目录临时项藏进允许的 `tmp/` 里。
4. **回合结束清扫**：监听 `session/event` 的 `turn/start` / `turn/end`，把"本轮新出现、且名字像临时项"的根目录条目**移动**（不删除）到 `tmp/_quarantine/<timestamp>-<name>`，可人工恢复。这是对命令类绕过的兜底：即使某条 shell 命令绕过了启发式，回合结束后根目录也不会留下临时项。turn/start 之前已存在的条目不会被动。
   - **并发会话**：同一 workspace 同时有多个活跃回合（Agent Teams / workflow / 多窗口）时，**每个 `turn/end` 都会清扫**，但只移动"所有仍活跃会话启动之后才出现"的临时项；另一个活跃会话启动前已存在的条目不会被移动（无新条目可扫时记 `quarantine.deferred` 并列出仍占用该根目录的会话 id）。因此 0.15.0 起不会再有"只延迟、从不清扫"的旧问题。代价是一个会话启动**之后**才由别的会话创建的临时项可能被先结束的回合清扫——文件系统快照不带作者信息，这是该机制的已知窗口。
   - **销毁兜底**：会话在回合中被销毁（中止、归档、子代理回收）时按同样的语义释放（`session/disposed`），释放活跃计数与该会话的启动快照，因此单个"有开始无结束"的回合不会让后续清扫一直把它的启动快照当成禁区。
   - **截断重试**：单次最多移动 50 个；超出上限或 `rename` 失败的条目会记入 pending，由后续回合继续清扫（日志 `quarantine.truncated` / `quarantine.move-failed`）。

四层都 fail-open：插件内部异常一律放行并写日志，不会卡死工具调用。

**兼容性**：已在本机 DSH `0.3.0-rc.4` 上验证 Host 四层拦截（含 `fs/write-intent` 的 realpath 判定）、设置页注册与清扫。`engines.dsh` 为 `^0.3.0-rc.4`：接受 0.3.0-rc.4 及后续 0.3.x（含预发布），拒绝 0.4.0（含 0.4.0 预发布）。`apply_patch` 工具自动纳入覆盖。宿主运行时要求 Node.js `>=24.9`（`engines.node` 与 CI 同步声明；本机验证使用 Node 24）。

## 通用性

- **工作区根目录**取会话当前的工作区边界（`ctx.sandboxPolicy.resolve({session}).workspaceRoot`，会随 `enter_worktree` / SDK 目录移动），换项目/换 worktree 自动生效；该边界若位于会话原目录（`session.header.cwd`）之内则回退到原目录；只有显式配置 `workspaceRoot` 时才固定根目录；
- **会话被移入子目录**（0.15.0）：边界回退到会话原目录时，该子目录**子树内的目标一律放行**——即使子目录本身名为 `tmp-wt`、`tmp/<任务名>` 这类临时名，也不会整片误拒；原目录旁的根级临时项仍照常拦截；
- **相对路径基址**取会话当前工作目录，与 DSH 内置文件工具一致；
- **临时目录名**可配置（`tmpDirName`，默认 `tmp`），额外放行名用 `allowRootNames`；
- **拦截规则、扩展名、拒绝文案、模式、额外工具、日志位置**均可配置；
- 非法配置会写 `config.warning` 日志，而不是静默失效。

## 临时目录自动准备

拒绝文案指向 `tmp/<任务名>/`，所以该目录必须真的可用。插件在以下时机检查工作区根目录：

- `session/event` 的 `turn/start`（工作区可能刚被 `enter_worktree` 切走）；
- 任意一次拦截命中时（提前拒绝层 / 单调守卫层），覆盖"回合中途才出现的新根目录"；
- 配置了固定 `workspaceRoot` 时，插件挂载即检查一次。

检查做两件事，分别由 `ensureTmpDir` / `ensureGitignore` 控制（默认都开）：

1. 缺少 `<tmpDir>/` 就创建它（`mkdir -p` 语义）；
2. 读取工作区根目录的 `.gitignore`，缺少等价规则时追加 `/<tmpDir>/`。等价规则覆盖 `/tmp/`、`tmp`、`tmp/`、`tmp/*`、`/tmp/**`、`**/tmp` 等常见写法；已有规则不重复写。目录还不属于 Git 仓库时也会写入，之后 `git init` 即可生效。

失败一律 fail-open：只写 `prepare.*` 日志，不阻塞回合；同一根目录上的并发会话共享一次准备任务；成功且无变化时保持静默，避免日志每回合膨胀。

## 工作原理

DSH 工具执行管线：

```text
tools/pre-execute 提前拒绝 → ctx.tools.guard() 单调守卫 → 执行工具
   write/edit/str_replace_editor/apply_patch: fs.resolve → fs/write-intent | fs/edit-intent waterfall → ctx.fs 写盘
```

- 提前拒绝层与单调守卫层都通过 `ctx.effect()` 注册，插件卸载/热重载时自动注销；
- waterfall 监听器用 `ctx.on(..., { prepend: true })` 注册，拒绝时抛错并短路后续监听器；
- 对所有 agent 生效，子代理 / workflow / PTC `run_code` 的内部工具调用走同一注册表（**未做端到端集成验证**，见"已知限制"）。

## 默认拦截规则

| 类别 | 例子 | 结果 |
| --- | --- | --- |
| 根目录临时目录（含其下层路径） | `_tmp_probe/x.txt`、`tmp_lead/log.txt`、`.tmp/`、`.._tmp/`、`scratch/`、`test-out/` | 拒绝 |
| 根目录临时文件 | `_tmp_notes.md`、`build.log`、`x.tmp`、`x.bak`、`.log` | 拒绝 |
| `apply_patch` 补丁目标 | `*** Add File: _tmp_probe/a.txt`、`*** Move to: tmp_lead/b.md` | 拒绝 |
| `apply_patch` 删除 | `*** Delete File: build.log` | 允许（删除不是创建） |
| 配置的统一临时目录 | `tmp/20261103-dialog-design/a.txt`（`tmpDirName: tmp`） | 允许 |
| 正常仓库路径 | `AGENTS.md`、`docs/01-x.md`、`backend/pom.xml` | 允许 |
| 工作区外路径 | `../other/...`、其他盘符 | 不干预（交给沙箱策略） |

覆盖工具：

- 文件类：`write`、`edit`、`str_replace_editor`（`view` 只读命令放行）、`apply_patch`（解析 `*** Add File:` / `*** Update File:` / `*** Move to:` 的路径；`*** Delete File:` 是删除而非创建，放行），参数层 + fs-intent 层；
- 命令类：`pwsh`、`bash`、`terminal_send`（`command` / `text`；`workdir` 按当前 cwd 解析，"cd/Set-Location 后的相对名"按新目录解析）。

命令类启发式：命令中出现创建动词（`New-Item`/`mkdir`/`md`/`ni`/`touch`/`Set-Content`/`Add-Content`/`Out-File`/`Tee-Object`/`Copy-Item`/`Move-Item`/`xcopy`/`robocopy`/`cp`/`mv`/`tee`/`install`/`ln`/`>` 重定向），且某个**路径操作数**解析到根目录下的临时名时拒绝；`-Value`/`-Content` 等自由文本参数会被跳过（避免 `Set-Content -Value "console.log"` 之类误报）；`-FilePath:_tmp/a`、`--target-directory=_tmp` 这类"参数内嵌值"也会作为路径检查。

默认拒绝文案（可用 `reasonTemplate` 覆盖）：

```text
禁止在仓库根目录创建临时项 "_tmp_probe"。临时产物请写入 tmp/<任务名>/ 下；
具体约定见项目约定文件（如 AGENTS.md）中的临时文件规则。
```

## 配置

`config:` 块全部可选：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关（`false` 关闭） |
| `mode` | `deny` | `deny` 拒绝；`warn` 只记 `would-deny` 日志并放行（灰度上线用） |
| `tmpDirName` | `tmp` | 统一临时目录名；必须是单个路径段，非法值回退 `tmp` |
| `ensureTmpDir` | `true` | 缺少统一临时目录时自动创建（`turn/start`、拦截命中、固定根挂载时） |
| `ensureGitignore` | `true` | 在工作区根目录的 `.gitignore` 中确保忽略 `/<tmpDir>/`；已有等价规则不重复写，非 Git 目录也会写入 |
| `allowRootNames` | `[]` | 额外放行的根目录名（在默认规则之上追加） |
| `denyNamePatterns` | `['^(?:\.*_?tmp\|\.*temp\|\.*scratch\|\.*test[-_]?out)(?=$|[._-]\|\d)']` | 根目录临时名正则数组；**整体替换默认值**；`[]` 表示保留默认；非数组值会告警并回退默认 |
| `denyFileExtensions` | `['.log','.tmp','.bak','.orig','.rej']` | 根目录临时文件扩展名；`[]` 表示关闭扩展名规则 |
| `extraWriteTools` | `[]` | 额外的"文件路径类"工具名（追加到 `write`/`edit`/`str_replace_editor`） |
| `extraShellTools` | `[]` | 额外的"命令类"工具名（追加到 `pwsh`/`bash`/`terminal_send`） |
| `quarantine` | `strict` | `strict` = 回合结束清扫本轮新增的根目录临时项；`off` = 关闭清扫 |
| `quarantineDirName` | `_quarantine` | 清扫目标目录（位于 `tmpDirName` 下），移动而非删除 |
| `reasonTemplate` | 见上 | 拒绝文案，支持 `{name}`、`{tmpDir}` |
| `workspaceRoot` | 空 | **非空时优先于会话解析**（固定根/多工作区部署）；建议绝对路径 |
| `logFile` | `<用户状态目录>/root-temp-guard.log` | 安装/拒绝/配置告警日志（默认 `~/.dsh/root-temp-guard/root-temp-guard.log`，设置 `$DSH_HOME` 时随根目录变化）；相对路径按用户状态目录解析；**修改立即生效**（每次写入按当前 `logFile` 解析目标），按路径首次写入时若超过 5MB 轮转为 `.1` |

示例：临时目录统一叫 `scratchpad`、先灰度观察再拦截：

```yaml
- insert:
    - id: root-temp-guard
      name: 'C:\Users\<你>\.dsh\plugins\dsh-root-temp-guard\index.mjs'
      config:
        mode: warn
        tmpDirName: scratchpad
        reasonTemplate: '临时产物请写入 {tmpDir}/<任务名>/，不要污染仓库根目录：{name}'
```

## 安装

本插件是一个 DSH **profile 组合包（bundle）**：`package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，安装后 DSH 会自动插入 `root-temp-guard` 行（默认 `tmpDirName: tmp`、`quarantine: strict`），无需手工改 patch。

> **唯一受支持的来源是 npm 包。** 不要把插件目录用绝对路径 `insert` 进 `cordis.patch.yml`：这样既依赖本机目录，又会在之后安装 npm 包时留下同 id 的旧行、覆盖 bundle 自己插入的行，更新流程会在「启用插件」阶段失败（现象与修复见下面的「从旧版绝对路径安装迁移」）。

### 桌面端 / Web / headless

- **桌面端**：插件页 → **添加插件**，输入 `dsh-root-temp-guard`（或从插件市场安装）；升级用该行的「更新」。
- **Web / headless / 自建 profile**：

  ```powershell
  dsh plugin --profile web add dsh-root-temp-guard
  ```

  `dsh plugin add` 会安装依赖并把包加入 profile 的 `dsh.profile.bundles`，包自带的 `cordis.patch.yml` 随即被加载。验证：

  ```powershell
  dsh --profile web --dump-config | Select-String -Context 0,6 'dsh-root-temp-guard'
  ```

  预期出现 `- id: root-temp-guard`、`tmpDirName: tmp`、`quarantine: strict`。

### 覆盖默认配置

在 profile 自己的 `cordis.patch.yml` 里按 id 覆盖（会整体替换该行的 `config`）：

```yaml
- id: root-temp-guard
  config:
    tmpDirName: scratchpad
```

> ⚠️ 只覆盖 `config`，**不要改 `id: root-temp-guard`**：设置页的命名空间、`plugins.row.config` 的 key（`dsh-root-temp-guard#root-temp-guard`）都按这个 id 查找，改名后设置页会显示“当前部署未提供可编辑的配置”。

### 从旧版绝对路径安装迁移（更新失败时先看这里）

0.9.3 及更早的文档让桌面端把插件目录按绝对路径 `insert` 到 `desktop` profile。这样装过、后来又装了 npm 包时：

- profile patch 里会留下一条 `id: root-temp-guard` 的旧 `insert` 行，合成时排在 bundle 层之后；
- 本地目录被删掉/移动后，或 npm 更新替换了包目录，该行指向的 `index.mjs` 就不存在；
- 更新流程在「启用插件」阶段重新加载它失败 → 更新失败并回滚，回滚重装同版本也会失败。

处理：打开 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml`，删除整段绝对路径的 `- insert:`（要保留配置就改成上面的 `- id: root-temp-guard` 覆盖形式），等 profile 重载后重新安装/更新。自查：插件列表里该行的模块名应为 `dsh-root-temp-guard`，出现 `file:///...` 就是还有残留。

旧版日志 `<插件目录>/state/root-temp-guard.log` 不会自动迁移；如果它还在，复制到 `~/.dsh/root-temp-guard/root-temp-guard.log` 即可（新版本默认日志在用户级状态目录，设置 `$DSH_HOME` 时随根目录变化）。

### 本地开发（仅调试，不要写进 profile）

```powershell
dsh headless --patch <含 root-temp-guard insert 的临时 yaml> "hello"
```

> 仅用于一次性的 `--patch` 调试；正式使用请从 npm 安装。

## 图形化设置页

安装后 DSH Web 界面会加载本包的浏览器半侧（`dsh.client`），设置页有两个入口：

- **设置 → 「临时文件」**（`settings.section`，DSH 0.3 的插件设置页席位）：**不要求把包安装为组合包**，临时按路径挂载的调试 profile 也能打开；正式使用请从 npm 安装；
- **插件页 → 已安装 → `dsh-root-temp-guard` → 行 `root-temp-guard` 的「配置」**（`plugins.row.config`）：仅以组合包安装时出现，和上面的设置页打开同一个表单。

> 本插件不注册 `plugins.item`：DSH 把该列表保留给官方设置页（General / Models / Plugins …），第三方插件放在那里会被当作官方条目。

桌面端内嵌的 Web UI 同样可用。

<p align="center">
  <img src="assets/settings-page.png" alt="临时文件图形化设置页" width="520"><br>
  <sub>图为 0.10 版的设置页；0.11 起改为 6 张分组卡片，0.13 起改为隐私检查式行布局，0.14 起改为单列卡片 + 字段 ⓘ tooltip —— 上图尚未更新</sub>
</p>

- 页面覆盖全部配置项，并分入「基本设置 / 统一临时目录 / 拦截规则 / 工具覆盖 / 回合结束清扫 / 高级」6 张卡片：启用开关、`deny`/`warn`、统一临时目录与自动准备开关、清扫策略与目标目录、额外放行名、名称正则、扩展名、额外文件/命令工具、固定根目录、日志与拒绝文案；
- 卡片**单列向下排布**（设置弹窗内容区只有约 580px，两列会把标签挤成竖排）；每个字段是「左侧标签、右侧控件」的一行，正则/拒绝文案等长输入独占整行，字段说明是标签后的 ⓘ 悬停 tooltip，浅色和深色主题都跟随 DSH 的 `--dsw-alias-*` 令牌；
- 保存前做逐字段校验：目录名必须是单层目录、名称正则必须能编译、固定根目录必须是绝对路径、额外工具名不能含空白；不合法时不会写入 profile，错误显示在对应字段下方；
- 底部「保存与生效」卡片显示未保存修改数；「放弃修改」只丢弃当前草稿，「恢复默认」清除该字段的 profile 覆盖层（回到继承值/默认值）；保存结果与校验汇总通过右下角提示反馈；
- 保存通过 DSH 设置服务（`ctx.configForms`）写入 profile 的 Cordis patch；Host `Config` schema 根节点是 `.volatile()`，**保存后立即生效，无需重启或重挂载**；
- 样式只使用 DSH 发布的 `--dsw-alias-*` 主题令牌，浅色 / 深色模式都跟随宿主；插件行配置页自动省略标题和描述，避免与插件页已有内容重复；
- **升级后需要重启一次宿主并刷新页面**：浏览器半侧在启动时加载，之后才会出现上面的设置页/配置入口；
- headless / ACP 等没有 Web 客户端的 profile 不显示设置页，仍按下文的 `cordis.patch.yml` 编辑；
- `vendor/` 内置了 `@deepseek-ai/schemastery` 与 `@deepseek-ai/cosmokit`（MIT，见 `vendor/README.md`），因此按绝对路径插入、没有 `node_modules` 的桌面 profile 也能提供 schema，无需额外 npm 依赖。

> 浏览器半侧是手写 bundle（`lib/client.js`，遵循 DSH `__ModuleLoader__` 格式，无需构建步骤）；`dsh.client.platform` 仅声明 `web`，纯 CLI 宿主不会加载它。

## 插件管理器中的显示信息

包内自带显示元数据，Plugin Manager 与插件详情页**无需激活插件**即可读取：

- `package.json` 顶层 `icon` → `assets/icon.svg`（同时导出 `./icon`），插件行与详情页显示插件自己的图标；
- `locale/en.json`、`locale/zh.json` 的 `meta.title` / `meta.description`，按 DSH 界面语言选择中英文标题与描述；字段缺失时回退到包名与 `package.json` 的 `description`；
- 未声明 `meta.detail`，因此插件详情页按 DSH 约定回退到本 README；
- 这些元数据只影响界面显示；模型看到的拒绝文案仍由 `reasonTemplate` 决定（默认中文，见上文）。

## 验证

```powershell
cd <仓库检出目录>
npm test                        # 122 个用例，含真实文件系统 quarantine/prepare、Config schema、客户端 bundle、显示元数据、发布门禁与推广资产测试
npm run pack:check              # 直接问 npm 要真实打包清单：应为 22 个文件，含 cordis.patch.yml 与 locale/，不含 test/、docs/、state/
npm run verify                  # 上面两步的合集；npm publish 前的 prepublishOnly 会自动执行它
Get-Content "$env:USERPROFILE\.dsh\root-temp-guard\root-temp-guard.log"
```

日志示例：

```text
2026-11-03T... plugin.mounted pid=... mode=deny
2026-11-03T... deny source=tool tool=pwsh reason=禁止在仓库根目录创建临时项 "_tmp_probe"...
2026-11-03T... deny source=fs tool=write target=...\tmp\link\_tmp_x\a.txt reason=...
2026-11-03T... quarantine.moved name=_tmp_sneaky -> ...\tmp\_quarantine\2026-11-03T...-_tmp_sneaky
2026-11-03T... quarantine.done moved=1 pending=0 active=0 cause=turn dir=...\tmp\_quarantine
2026-11-03T... quarantine.deferred root=... active=1 cause=turn sessions=session-b   # 无"所有活跃会话启动后新增"的条目时
2026-11-03T... plugin.disposed
```

`mode: warn` 时两层守卫的同一行前缀是 `would-deny`（只记录、不拦截），清扫层对应 `quarantine.would-move`。

## 发布（维护者）

工作区干净时按顺序执行：

```powershell
npm run verify                                     # 1) 门禁：测试 + 真实打包清单
npm publish                                        # 2) 先发布（市场索引只列 npm 上已发布的版本）
npm run market:index                               # 3) 用 npm 上的版本、发布时间与指标重建索引
git add docs && git commit -m "chore: refresh market index"
git tag v<版本> && git push origin main --tags      # 4) 打 tag（必须与 package.json 的 version 一致）
```

- **`npm run pack:check`**（`scripts/check-pack.mjs`）不重复 `files` 白名单，而是直接问 npm 要真实清单（`npm pack --dry-run --json`），断言三件事：运行时文件齐全（`index.mjs`、`cordis.patch.yml`、`lib/client.js`、两份 locale、图标、vendored schema、README/LICENSE）；开发与本地文件未被打包（`state/`、`docs/`、`test/`、`scripts/`、`.github/`、点文件、`*.log`、`*.tgz`）；`files` 里没有已经匹配不到任何文件的失效条目；
- **`docs/index.json` 已改为 registry 驱动**：它由 `npm run market:index` 从 npm registry 重新生成，**不要手改**；发布后先运行 `npm run market:index`，再提交 `docs/`（GitHub Pages 自动刷新）；
- **`prepublishOnly`** 已设为 `npm run verify`：`npm publish` 之前测试与打包清单必然通过，不依赖人工记得跑；本地发布时 token 来自 `~/.npmrc`；
- **CI 发布**：推送 `v*` tag 触发 `.github/workflows/publish.yml`，先校验 tag 与 `package.json` 版本一致，再以 `--provenance --access public` 发布。认证二选一：npmjs.com 上配置 **Trusted Publishing**（推荐，无需密钥、无需 OTP），或把 granular token 存成 `NPM_TOKEN` secret 并取消工作流里对应注释。已在 npm 上的版本会被跳过而不是重复发布；本地 `npm publish` 需要账号的一次性密码（OTP）。
- 本仓库**不放** `.npmrc`：它已被 `.gitignore` 忽略，避免发布 token 被提交进公开仓库。

## 插件市场与社区收录

- **项目主页（GitHub Pages）**：<https://lizhijie429.github.io/dsh-root-temp-guard/> —— 一页了解四层拦截、图形化设置页与两种安装方式
- **DSH 插件市场索引（format 1）**：<https://lizhijie429.github.io/dsh-root-temp-guard/index.json>；作者三个插件的统一索引：<https://lizhijie429.github.io/dsh-plugins/index.json>
  - 在 DSH 中订阅：**插件 → 实验性插件 → 打开「自定义插件市场」→「发现」→「添加索引源」**，粘贴上面的地址
  - 索引从 **npm** 安装：列出所有未弃用、声明了 `dsh.bundle` 的已发布版本（含各自真实发布时间与 `engines.dsh`）；并声明分类 `dev`、标签（workspace / hygiene / settings）与排序键 `github_stars`、`npm_weekly_downloads`（指标读取失败时按格式省略该项）
  - 生成/更新：**先 `npm publish`，再** `npm run market:index`——脚本会拒绝把尚未发布的版本写进索引，并同时把图标复制到 `docs/icons/`；提交 `docs/` 后 Pages 自动刷新
  - 索引已用 DSH 0.3.0-rc.4 自带的 `@deepseek-ai/dsh-plugin-market-index` 的 `parseMarketIndex` + `marketInstallTarget` 校验通过
- **awesome-dsh-plugin**：条目 `data/plugins/lizhijie429__dsh-root-temp-guard.yml` 已收录（[PR #11726](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/11726)，已合并）
- **DSH Plugin Hub**：<https://dshpluginhub.ai/zh/plugins/dsh-root-temp-guard>（第三方目录，按 GitHub 仓库自动收录）
- **DSH Hub**：<https://dsh-hub.cc/plugins/lizhijie429/dsh-root-temp-guard>（第三方目录，按仓库/README 自动同步）
- **deepseekplugin.org**：已自动收录到社区目录：<https://deepseekplugin.org/plugins/submitted?slug=lizhijie429-2f-dsh-2d-root-2d-temp-2d-guard>；提交入口 <https://deepseekplugin.org/submit>
- **npm**：<https://www.npmjs.com/package/dsh-root-temp-guard> —— 已发布，可直接 `dsh plugin --profile web add dsh-root-temp-guard`
- **打包白名单**：发行内容由 `package.json` 的 `files` 决定（当前 22 个运行时文件，`npm run pack:check` 会列出）；根 `.npmignore` 作为后备，一旦 `files` 被移除或放宽即接管打包规则

## 版本记录

| 版本 | 主要内容 |
| --- | --- |
| `0.15.0` | 并发会话下清扫真正执行：每个 `turn/end` 都清扫，只移动"所有仍活跃会话启动之后才出现"的临时项（另一个活跃会话启动前已存在的条目不移动），不再像以前那样一直 `quarantine.deferred`；会话被移入 `tmp-wt` / `tmp/<任务名>` 子目录时该子树内目标放行、根级临时项仍拦截；`logFile` 修改立即生效；配置告警在 `loader/volatile-update` 后重新写日志；行配置页在缺少 `configForms.whileServed` 时安全跳过；`engines.dsh` → `^0.3.0-rc.4`、`engines.node` → `>=24.9` |
| `0.14.1` | 修复设置页 tooltip 被裁剪：气泡改为固定定位并按 ⓘ 图标位置计算，横向夹在窗口内、上方无空间时翻到下方、箭头跟随图标；宽度上限改为视口自适应。配置项、默认值与保存机制不变 |
| `0.14.0` | 设置页字段说明改为标签后的 ⓘ 悬停 tooltip（深色气泡 + 箭头 + 淡入），去掉控件下方小字；卡片由两列改为单列向下排布，修复窄设置面板里的标签竖排；配置项、默认值与保存机制不变 |
| `0.13.0` | 设置页按隐私检查的 UI 重构：标题 + 「即时生效」徽标、两列卡片网格、标签/控件行布局、底部保存卡片与 toast 反馈；配置项、默认值与保存机制不变 |
| `0.12.0` | 移除设置页「插件更新」面板与 `/root-temp-guard/update` 路由（含 DSH Market 更新 API 的检查/更新/回滚/重启调用）及对应文案与样式；更新插件改用插件页或 `npm`；拦截、清扫、临时目录准备与配置项不变 |
| `0.11.0` | 设置页按「任务通知」重做为 6 张分组卡片（含说明与两列字段），新增逐字段校验、未保存计数、「放弃修改」与更明确的保存/恢复提示；样式改用 `--dsw-alias-*` 主题令牌，修复深色模式与插件行标题重复；修复更新完成后重新检查丢掉「重启 / 回滚」按钮 |
| `0.10.1` | 界面显示名去掉「管理」，由「临时文件管理」改为「临时文件」（`Temp file`）；`ensureGitignore` 对非 Git 工作区也写入根 `.gitignore`；包名、行 id 与其余行为不变 |
| `0.10.0` | 界面显示名改为「临时文件管理」（`Temp file manager`）；新增临时目录自动准备：`ensureTmpDir`/`ensureGitignore` 默认开启，`turn/start`、拦截命中与固定根挂载时创建 `tmp/`，并在 Git 仓库根 `.gitignore` 补 `/<tmpDir>/`；准备过程 fail-open、并发去重、无变化时静默 |
| `0.9.3` | 适配 DSH 0.3.0-rc.4：工作区根目录以会话当前边界为准、嵌套在原目录内时回退；设置页入口改为 `settings.section`；客户端依赖改为 `dsh-client-ui-settings-general`（0.3 删除 `dsh-client-ui-settings-plugins`）；`engines.dsh` → `>=0.2.1-0 <0.4.0-0`、`engines.node` → 24.22.3+；**设置页新增更新检查与在线更新**（Git `git pull --ff-only`、npm 组合包经 DSH Market 公共更新 API、目录安装仅检查）；并含设置页 Hook 顺序、`session/disposed` 释放清扫计数、shell 展开片段跳过、市场索引去掉 format 1 未定义的 `dist-tags` |
| `0.9.2` | 市场索引改用 npm 源，并声明分类、标签与排序键（GitHub 星标、npm 周下载量）；索引生成器拒绝广告未发布版本；发布工作流支持 OIDC 可信发布并对已发布版本自动跳过；文档更新为 npm 已发布 |
| `0.9.1` | 新增 `plugins.item` 设置卡片，绝对路径手动插入的桌面 profile 也能打开设置页；新增 Plugin Manager 显示元数据（顶层 `icon` + `locale/*.json`）；补齐打包白名单与根 `.npmignore`；`mode: warn` 审计文案改为 `would-deny`；`denyNamePatterns` 非数组时告警并回退默认；文档补充双入口与显示元数据说明 |
| `0.9.0` | Host `Config` schema（根 `.volatile()`）+ Web 图形化设置页；内置 vendored schemastery/cosmokit；实时保存 |
| `0.8.0` | 并发会话清扫延迟、pending 重试、shell 内联参数、`apply_patch` 解析对齐 |
| `0.7.0` | 适配 DSH 0.2.2 的 `fs/delete-intent` 等新管线变化 |

## 已知限制

- **不是安全边界**：命令类是启发式文本匹配，`node -e "fs.mkdirSync(...)"`、shell 变量/函数/别名、PowerShell 管道拼接、脚本内部间接建目录均可绕过；上文列出的创建动词（含 `xcopy`/`robocopy`）只匹配字面命令文本，改用变量或间接调用即失效。
- **命令类只跟踪简单 `cd`/`Set-Location`**：`pushd` 栈、变量展开（`$DIR`、`%TEMP%`、`~`）无法静态求值；`cd` 的未知目标按"回到根目录基准"处理（deny-biased，可能误伤），而普通参数里含 shell 展开（`$VAR`、`%VAR%`、反引号、`$(...)`、`${...}`）的片段按"未知"跳过，不再当作字面路径猜测；管道子命令里的 cd 不跟踪。
- **符号链接 / junction**：文件类工具的写盘走 fs-intent 层，用 realpath 身份判定，`tmp/link` 藏根目录临时项会被拒绝；但**命令类**（shell 文本）仍按字面判定，无法感知 junction。普通 UNC 路径（`\\server\share`）被视为工作区外，不干预。
- **fs-intent 层只覆盖写/编辑类 intent**：`fs/write-intent`、`fs/edit-intent` 覆盖 `write`/`edit`/`str_replace_editor`/`apply_patch`；0.2.2 新增的 `fs/delete-intent` 与 `fs/observed` 不在本插件监听范围（删除不是创建，观测不是变更）。其它插件直接调用 `ctx.fs` 服务（不触发 intent）不在覆盖范围。
- **只覆盖已知工具与工具管线**：DSH 内置的 `write`/`edit`/`str_replace_editor`/`apply_patch`/`pwsh`/`bash`/`terminal_send` 默认覆盖；`apply_patch` 已内置；其它新文件工具可通过 `extraWriteTools`（`file_path`/`path` 参数）或 `extraShellTools` 追加，补丁型工具需在代码中按 `input` 解析。
- **MCP / 第三方插件工具默认不覆盖**：`dsh-mcp-client` 或其它插件注册的任意工具名（如 filesystem MCP 的 `write_file`/`create_directory`）不在默认工具集内；它们通常也不走 `ctx.fs` intent，只能靠回合结束清扫（名称匹配时）或沙箱兜底。需要时用 `extraWriteTools`/`extraShellTools` 显式追加。
- **PTC `run_code` 内的直接文件系统调用**：嵌套**工具**调用会经过同一策略流水线（守卫生效），但程序代码若直接调用 `fs`（如 `require('fs').mkdirSync`）不经过 `ctx.tools`/`ctx.fs`，插件看不到，只有清扫/沙箱兜底。
- **agentless 调用不拦截**：没有 session 的调用拿不到工作区上下文，守卫直接放行（fail-open）。
- **远程执行主机（exec-host）不在覆盖范围**：DSH 0.3 起工具调用可切到远程执行主机，此时工作区根与 `fs/*-intent` 的 target 都是远端路径；本插件按本地根比较会视为"工作区外"而放行（fail-open），远端临时项由该主机的沙箱/工作区策略负责。
- **图形化设置页只在 Web 客户端可用**：入口是「设置 → 临时文件」（`settings.section`，绝对路径插入也有）与已安装包的插件行配置（`plugins.row.config`）；headless / ACP 等没有浏览器半侧的 profile 不显示设置页，也不会加载 `lib/client.js`，这些部署仍用 `cordis.patch.yml` 编辑。设置页还要求 DSH 自带的 settings/config-editor 服务（0.2.2 及以后的基础组合包均提供）。
- **工作区根目录随会话目录移动**：`enter_worktree` / SDK `setWorkingDirectory` 把会话切到另一个检出后，守卫保护的是**新检出**的根目录（原项目由沙箱边界负责）；若只是被移到原目录的子目录，则边界回退到原目录，并放行该子目录子树内的写入。需要固定时配置 `workspaceRoot`。
- **Config schema 有意宽松**：根节点 `.volatile()` + 字段 `any` 让旧配置不会因类型不符而加载失败，也保证设置页可编辑；非法值仍由运行时 `normalizeConfig` 告警并按默认值回退，因此表单里填错不会"存不进去"，但运行时行为按回退值执行。
- **子代理 / workflow / PTC 覆盖未做端到端验证**：机制上走同一注册表，但未集成测试；不要把这条当保证（并发会话的清扫已按"所有活跃会话启动之后新增"的语义执行，见"四层拦截"）。
- **清扫语义**：每个 `turn/end` / `session/disposed` 都尝试清扫；只移动"所有仍活跃会话启动之后才出现"、不在 allowlist、符合临时名规则的根目录条目——另一个活跃会话启动前已存在的条目不会被移动；无新条目时记 `quarantine.deferred`（列出仍占用该根目录的会话）。已知窗口：别的会话启动之后才由其它会话创建的临时项，可能被先结束的回合清扫。baseline / 启动快照读取失败时跳过该 root；移动而非删除（`tmp/_quarantine/` 可恢复）；单次最多移动 50 个，超出/失败项进入 pending 由后续回合重试（最多记 500 个/root）；`mode: warn` 下只记 `would-move` 不移动。若某后台进程仍在写该目录，重命名可能失败并记录 `quarantine.move-failed`（同样进入 pending）。
- **自动修改 `.gitignore`**：只写工作区根目录的 `.gitignore`（不会去改父仓库的）；工作区不在 Git 仓库内也会写入，只读或不可写时只记录 `prepare.ignore-write-failed`。
- **日志**：按路径首次写入时轮转一次（>5MB → `.1`），运行期间不轮转；修改 `logFile` 立即生效（每次写入按当前配置解析目标）；写失败被吞。
- **fail-open**：内部异常放行并记录 `guard.error` / `pre-execute.error` / `fs-intent.error`。

## 卸载

删除 `cordis.patch.yml` 中对应 `insert` 段，或把 `config.enabled` 设为 `false` 后重启。

## License

MIT，见 [LICENSE](LICENSE)。
