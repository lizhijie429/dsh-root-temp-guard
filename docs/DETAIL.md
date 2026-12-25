# 临时文件守卫（dsh-root-temp-guard）详情

> 本文件是仓库内的详情页补充材料，随 **0.15.10** 更新。安装包内随附的完整文档仍是
> [README.md](../README.md) / [README.en.md](../README.en.md)（`docs/` 不进入 npm 包）。

## 功能

在 DSH Host 侧拦截"在工作区根目录创建临时目录 / 临时文件"，并把"临时产物统一放
临时目录"的约定变成执行期拦截。四层覆盖，全部 fail-open（内部异常放行并写日志）：

1. **提前拒绝层**（DSH 0.2.2+）：`tools/pre-execute` 在审批之前返回 `deny`；
2. **单调守卫层**：`ctx.tools.guard()` 用工具参数 + 会话当前工作目录判定，其它插件
   无法把拒绝改回允许；
3. **已解析目标层**：监听 `fs/write-intent` / `fs/edit-intent`（DSH 已解析路径、
   realpath 身份已知），junction / symlink 无法把根目录临时项藏进允许的 `tmp/`；
4. **回合结束清扫**：`turn/end` / `session/disposed` 时把本轮新出现、名字像临时项的
   根目录条目移动（不删除）到 `tmp/_quarantine/<timestamp>-<name>`。

另外：

- **临时目录自动准备**：`turn/start`、拦截命中、固定根挂载时创建 `<tmpDir>/`，并在
  根 `.gitignore` 补 `/<tmpDir>/`（非 Git 目录也写入，之后 `git init` 即生效）；
- **根边界**：默认跟随会话当前工作区边界；边界落在会话原目录的子目录内时回退到原目录
  （`session.header.cwd`），此时该子目录**子树内的目标一律放行**、根目录旁的临时项仍
  拦截，避免把名为 `tmp-wt` / `tmp/<任务名>` 的工作目录整片误拒；
- **日志**：`~/.dsh/root-temp-guard/root-temp-guard.log`；改 `logFile` 立即生效
  （按当前配置懒解析路径，首次写入新路径时轮转一次 >5MB 的旧文件并建目录）。

## 配置

配置项全部可选，Host `Config` schema 根节点 `.volatile()`，设置页保存后立即生效。设置页始终可从「插件」页点击组件行「临时文件 ›」打开；DSH 设置弹窗入口由 `showInSettings` 控制，默认 `false`。设置页分区卡片使用 DSH 通用设置同款的 0.5px 细描边、填充底色、20px 圆角与 16px 内边距，行间以 0.5px 实线分隔。
默认值见 README 的「配置」表；常用项：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关 |
| `showInSettings` | `false` | 是否在 DSH 设置弹窗左侧导航显示「临时文件」；默认关闭，插件页入口始终可用 |
| `mode` | `deny` | `warn` 只记 `would-deny` 日志并放行 |
| `tmpDirName` | `tmp` | 统一临时目录名（单层路径段） |
| `ensureTmpDir` / `ensureGitignore` | `true` | 自动准备临时目录 / 忽略规则 |
| `allowRootNames` | `[]` | 额外放行的根目录名 |
| `denyNamePatterns` / `denyFileExtensions` | 见 README | 根目录临时名 / 临时文件扩展名 |
| `extraWriteTools` / `extraShellTools` | `[]` | 追加覆盖的工具名 |
| `quarantine` | `strict` | `off` 关闭清扫；`quarantineDirName` 默认为 `_quarantine` |
| `workspaceRoot` | 空 | 非空时固定根目录，优先于会话解析；必须存在且可访问，否则工具与 fs-intent 均 fail-closed |
| `logFile` | 状态目录下 `root-temp-guard.log` | 绝对路径或相对状态目录；修改立即生效 |
| `reasonTemplate` | 内置中文文案 | 支持 `{name}` / `{tmpDir}` |

## 清扫语义（0.15.0 起）

- 每个 `turn/start` 记录该会话启动时的根目录快照；第一个活跃会话的快照同时作为该根
  目录的 baseline。
- 每个 `turn/end` / `session/disposed` 都尝试清扫，**不再等待最后一个回合**（旧行为在
  并发会话下会把清扫永久推迟，审计日志里只有 `quarantine.deferred`）。
- 候选 = 当前根目录中：不在 baseline、**不在任何仍活跃会话启动快照中**、不在 allowlist、
  且符合临时名 / 扩展名规则的条目。安全底线是"另一个活跃会话启动前已存在的条目不会被
  移动"。
- 仍保留：`mode: warn` 只记 `would-move`；baseline / 启动快照读取失败则跳过该根目录；
  单次最多移动 50 个，超出或失败项进入 pending 由后续回合重试（每根目录最多记 500 个）。
- 已知窗口：并发会话**启动之后**才出现的临时项可能被先结束的会话清扫（文件系统快照不带
  作者信息）；不移动的是"另一个活跃会话启动前已存在"的条目。

## 限制

- **不是安全边界**：命令类只做启发式文本匹配，`node -e`、shell 变量 / 函数 / 别名、
  管道拼接、脚本内部间接建目录都可绕过；真正的边界是 DSH 沙箱。
- **命令类只跟踪简单 `cd` / `Set-Location`**；`pushd` 栈、变量展开、`~` 无法静态求值；
  未知 `cd` 目标按 deny-biased 处理，普通参数里的 shell 展开片段按"未知"跳过。
- **符号链接 / junction**：文件类走 fs-intent 层用 realpath 判定；命令类按字面判定。
- **只覆盖已知工具**：内置 `write` / `edit` / `str_replace_editor` / `apply_patch` /
  `pwsh` / `bash` / `terminal_send`；MCP 或第三方插件工具需用 `extraWriteTools` /
  `extraShellTools` 追加。
- **agentless 调用不拦截**；**远程执行主机（exec-host）** 不在覆盖范围（远端路径按本地
  根比较会视为工作区外而放行）。
- **设置页只在 Web 客户端可用**；headless / ACP profile 用 `cordis.patch.yml` 编辑。
- **日志**：同一路径首次写入时检查一次大小并轮转（>5MB → `.1`），运行期间不轮转；
  写失败被吞。
- 子代理 / workflow / PTC 内部工具调用走同一注册表，但未做端到端集成验证。

## 兼容性

- 版本：`0.15.10`；
- `engines.dsh`: `^0.3.0-rc.5`（0.3.0-rc.5 及后续 0.3.x，拒绝 0.4.0）；
- 0.15.10：插件详情页保持回退读取包内 `README.md`，中英文 README 末尾新增其他插件标题链接并补充回归测试；无运行时行为变化；
- 0.15.9：新增可选 `showInSettings`（默认 `false`）设置弹窗入口；纯输出重定向只检查重定向目标，不再把 `echo` 内容中的临时名称误判为路径，带真实创建动词的命令仍检查全部操作数；
- 0.15.8 修复：widened 会话子目录下的 resolved-target 检查以 realpath `targetKey` 为权威，词法 `displayPath` 不得把逃逸到根目录临时项的 junction/symlink 重新放行；POSIX/cmd 紧贴式重定向（`echo hi>build.log`）作为重定向目标解析，Windows PowerShell 的 `hi>file` 保留字面参数语义；
- 0.15.8 随包提供 `dsh-plugin-runtime-gate.config.json`，声明回合开始自动创建 `.gitignore` / `tmp`，使真实运行时门禁可将这两项识别为已声明的工作区准备；rc.5 实测 19 项检查全部通过。
- `engines.node`: `>=24.9`；
- 零运行时依赖，仅用 Node 内置模块；schemastery / cosmokit 以 `vendor/` 副本提供。
