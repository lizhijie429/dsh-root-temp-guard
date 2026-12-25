# dsh-root-temp-guard

[![test](https://github.com/lizhijie429/dsh-root-temp-guard/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/lizhijie429/dsh-root-temp-guard/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/dsh-root-temp-guard.svg)](https://www.npmjs.com/package/dsh-root-temp-guard)
[![release](https://img.shields.io/github/v/tag/lizhijie429/dsh-root-temp-guard?label=release&logo=github)](https://github.com/lizhijie429/dsh-root-temp-guard/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[简体中文](README.md) | [English](README.en.md) | [项目主页](https://lizhijie429.github.io/dsh-root-temp-guard/)

在 DSH 工具执行层拦截“在工作区根目录创建临时目录 / 临时文件”，并自动准备统一的 `tmp/` 目录，把“临时产物不要污染仓库根目录”的项目约定变成可执行规则。

## 解决的问题

- Agent 在仓库根目录随手创建 `_tmp_*`、`scratch/`、`build.log`、`*.bak` 等临时产物。
- 不同任务的临时文件散落在根目录，污染 Git 状态，也容易误提交。
- 只靠 `AGENTS.md` 的文字约定无法保证执行。
- 命令类工具可能绕过普通参数检查，留下临时文件。

## 核心能力

- **四层拦截**：审批前预检、工具守卫、文件写入意图（realpath）、回合结束清扫。
- **统一临时目录**：默认确保 `tmp/` 存在，并向根 `.gitignore` 补 `/tmp/`；非 Git 目录也会写入，之后 `git init` 即可生效。
- **可恢复清扫**：回合结束时将新增的根目录临时项移动到 `tmp/_quarantine/`，不直接删除。
- **并发会话安全**：每个回合结束都可清扫，但不会移动其他活跃会话启动前已存在的条目。
- **可配置规则**：临时目录名、名称正则、扩展名、额外工具、拒绝文案、日志路径等均可修改，保存后即时生效。
- **失败放行**：插件内部异常只记录日志，不阻塞正常工具调用。

## 工作方式

```text
tools/pre-execute        审批前直接拒绝明显的根目录临时项
ctx.tools.guard()        按工具参数与当前工作目录再检查
fs/write-intent          对已解析的 realpath 检查实际写入位置
turn/end / disposed      清扫本回合新增、且符合临时名规则的根项
```

快速拒绝与守卫层覆盖 `write`、`edit`、`str_replace_editor`、`apply_patch`、`pwsh`、`bash`、`terminal_send`；文件写入意图层可识别 junction / symlink 的真实目标。

## 安装

桌面端：**插件页 → 添加插件**，输入 `dsh-root-temp-guard`。

Web / headless / 自建 profile：

```powershell
dsh plugin --profile web add dsh-root-temp-guard
```

安装后，在 **插件** 页找到已安装的插件包，点击「包含的组件」中的 **临时文件 ›** 打开插件设置页。DSH 设置弹窗入口默认关闭（`showInSettings: false`）；如需在 **设置 → 临时文件** 中出现入口，请在插件设置页勾选「在 DSH 设置弹窗中显示入口」并保存。日志默认位于 `~/.dsh/root-temp-guard/root-temp-guard.log`。

> 请从 npm 安装，不要把插件目录用绝对路径插入 profile patch。旧版按绝对路径安装时，先删除残留的 `- insert:` 条目，再重新安装。

## 使用

安装后默认启用，无需额外操作：

1. 拦截根目录下的临时目录和临时文件写入。
2. 缺少统一临时目录时自动创建。
3. 缺少忽略规则时自动写入根 `.gitignore`。
4. 回合结束后把本轮新增的根目录临时项移入 `tmp/_quarantine/`。

默认规则会拦截 `_tmp_probe/`、`tmp_lead/`、`.tmp/`、`scratch/`、`test-out/`、`build.log`、`x.tmp`、`x.bak` 等名称；`tmp/<任务名>/` 内的正常写入放行。

如需先观察再启用，可将 `mode` 设为 `warn`；只想使用拦截、不自动创建目录或修改 `.gitignore` 时，关闭 `ensureTmpDir` / `ensureGitignore`。

## 设置入口

插件设置页始终可以从 **插件** 页打开：进入已安装的插件包，在「包含的组件」中点击 **临时文件 ›**。

**DSH 设置弹窗入口**（`showInSettings`，默认 `false`）：在插件设置页勾选「在 DSH 设置弹窗中显示入口」并保存后，**设置** 弹窗左侧导航会显示「临时文件」；取消勾选并保存即可移除。修改保存后即时生效。

## 基本配置

配置可写在 profile patch 的 `- id: root-temp-guard` 下，也可在设置页修改。

设置页采用标签居左、控件居右的布局；下拉框使用 DSH 共享菜单组件，展开面板、选中勾、悬停和键盘导航与通用设置一致，并与输入框共享右侧对齐边界。分区卡片使用通用设置同款的 0.5px 细描边、填充底色、20px 圆角和 16px 内边距，行间以同款 0.5px 实线分隔。

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `showInSettings` | `false` | 是否在 DSH 设置弹窗左侧导航显示入口；默认关闭，开启后仍保留插件页入口 |
| `mode` | `deny` | `deny` 拦截；`warn` 只记录 `would-deny` 并放行 |
| `tmpDirName` | `tmp` | 统一临时目录名，必须是单层路径段 |
| `ensureTmpDir` | `true` | 缺少临时目录时自动创建 |
| `ensureGitignore` | `true` | 自动向根 `.gitignore` 写入 `/<tmpDir>/` |
| `allowRootNames` | `[]` | 额外放行的根目录名，必须是单层名称 |
| `denyNamePatterns` | 内置临时名正则 | 整体替换默认名称规则 |
| `denyFileExtensions` | `.log`, `.tmp`, `.bak`, `.orig`, `.rej` | 根目录临时文件扩展名；缺少点号会在 profile 配置中自动补齐并告警，设置页会直接拒绝 |
| `extraWriteTools` | `[]` | 追加按文件路径判断的工具 |
| `extraShellTools` | `[]` | 追加按命令文本判断的工具 |
| `quarantine` | `strict` | 回合结束清扫：`strict` / `off` |
| `quarantineDirName` | `_quarantine` | 清扫目标子目录，位于统一临时目录下；非法值告警并回退默认值 |
| `workspaceRoot` | 空 | 留空跟随会话；固定时必须存在且可访问，否则写入 fail-closed |
| `logFile` | 状态目录内日志 | 相对路径按状态目录解析，修改即时生效 |
| `reasonTemplate` | 内置文案 | 支持 `{name}` 与 `{tmpDir}` 占位符 |

## 覆盖范围与限制

- 覆盖 DSH 内置文件工具和命令工具；MCP / 第三方工具需通过 `extraWriteTools` 或 `extraShellTools` 追加。
- 命令类检查是启发式且按独立命令段检查：只有包含创建动词/重定向的段才检查路径，`-match`/`-like` 等比较值和内容参数不会误判为路径；`node -e`、变量展开、管道拼接、脚本内部间接创建目录等仍可能绕过。
- 这是**卫生 / 约定守卫**，不是安全边界；真正的边界是 DSH 沙箱。
- 工作区外路径不干预，交给 DSH 沙箱策略。
- 远程执行主机（`exec.host`）不在覆盖范围。

更完整的清扫语义、并发窗口和排障说明见 [docs/DETAIL.md](docs/DETAIL.md)。

## 兼容性与开发

- DSH `^0.3.0-rc.5`（接受 0.3.x，拒绝 0.4.0），Node.js `>=24.9`；已在 DSH 0.3.0-rc.5 实测，真实运行时门禁 19 项全部通过（含 L4 场景与 L5 卸载）。
- 0.15.10 文档：插件详情页继续回退读取包内 `README.md`；中英文 README 末尾新增「其他插件 / Other plugins」标题链接，指向 DSH 任务通知、推送隐私检查与运行时门禁的 GitHub 仓库；补充回归测试。
- 0.15.9 修复与设置入口：新增可选 DSH 设置弹窗入口 `showInSettings`（默认 `false`，插件页入口始终保留）；纯输出重定向（如 `echo "temp" > notes.txt`）现在只检查重定向目标，不再把输出文本中的临时名称误判为创建目标，带真实创建动词的命令仍检查全部操作数。
- 0.15.8 修复：widened 子目录下面向已解析目标的 `fs/write-intent` / `fs/edit-intent` 检查以 realpath `targetKey` 为准，不再被允许子目录内的 `displayPath` 短路；POSIX/cmd 无空格重定向（如 `echo hi>build.log`）按创建目标解析，Windows PowerShell 的 `hi>file` 仍按字面参数处理。
- 零运行时依赖；Schemastery / cosmokit 以 MIT 副本内嵌。
- 测试：`npm test`。完整检查：`npm run verify`。

## 插件市场与社区收录

- 统一插件市场索引（format 1）：<https://lizhijie429.github.io/dsh-plugins/index.json>。在 DSH **插件 → 实验性插件 → 开启「自定义插件市场」→ 发现 → 添加索引源** 订阅。
- 本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

## License

MIT

## 其他插件

- [DSH 任务通知](https://github.com/lizhijie429/dsh-task-notifier)
- [推送隐私检查](https://github.com/lizhijie429/dsh-push-privacy-guard)
- [运行时门禁](https://github.com/lizhijie429/dsh-plugin-runtime-gate)
