# 灵犀 — AI 交接精简摘要（≤100 行）
> 用途：供新开会话或压缩恢复后的 AI **默认读取**。完整本地历史原话见 `docs/memory/`（仅本地留存，不默认全读）。

## 1. 项目定位与硬边界
- **工作目录**：`F:\新灵犀-新起跑\`（独立 Git 仓，私有远端 `origin`: `https://wanglilong322-byte@github.com/wanglilong322-byte/lingxi-restart.git`）。
- **产品宗旨**：**灵犀（Lingxi）**——基于开源运行时与桌面无障碍底座独立二次开发的实时双工桌面数字生命助手（开源致谢统一见 `THIRD_PARTY_NOTICES.md`）。四套 WebGL 界面（深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6，统一横向海豚 `crest.js`），实现「一句话直接拿结果」。
- **禁碰红线**：严禁读取/修改 `F:\新灵犀开发\源码`、`F:\新灵犀开发\隔离工作区\`、`F:\新灵犀赛马\`、`G:\antigravity\新灵犀开发\`、`%APPDATA%\lingxi-agi\`、日常安装版、`~/.pi`、真实密钥/声纹、`D01` 与原始外部权重。
- **密钥与隐私边界**：真实密钥仅在 gitignored `.env.local` 中；个人完整对话备份 `docs/memory/*.md`（除 `README.md`）仅保留本机，不推送远端。

## 2. 当前基线（2026-12-31）
- **在线预览服务**：`http://127.0.0.1:18765/`（`node src/shell/start.ts`，单进程，零构建原生 ESM/WebGL）。
- **远端同步**：`origin/main` 已干净快进同步至 **`5fc0e1b`**（不含任何密钥与个人对话归档）；本地领先提交 **`b15c527`**（实连多代理编排）及本次文档清理。
- **核心底座**：Agent 运行时（MIT）+ `agent-desktop` v1.4.1（Apache-2.0，`AGENT_DESKTOP_HOME` 物理隔离于 `data/agent-desktop-home`）+ 本机 Magpie 快脑 `auto/deepseek-v4.1-flash` + 离线语音 `SenseVoice-Small (int8) + Silero VAD`（`models/` 不入库）。

## 3. 已完成进度（详见 `CHARTER.md` 划横线清单）
- ~~Phase 1–5~~：双底座、硬权限闸门、四套 WebGL 皮肤（含城市脉络 8 项属性测试）、多代理看板与 `dry-run` 派单预览底座。
- ~~Phase 6–8A~~：LLM 闭环、实时双工语音与帧差看屏、Windows 快捷方式/托盘启动兜底、类 macOS「桌面总控制授权」（默认全开，仅拦密钥与删除/危险命令）。
- ~~极简静默提速版~~：移除 `#lx-duplex-hud` 与气泡全部按钮，改为**纯文字悬浮气泡 + 停顿 2.0s 自动执行**（双击 `Esc` 急停）；默认高速快脑 `auto/deepseek-v4.1-flash` + 常驻热会话 + `desktop_batch` + 按键自动聚焦 + 0.5x 原生 AI 光标；记事本闭环 **18.69s**、热会话续问 **0.96s**（KV-Cache 97.2%）。
- ~~QQ 实机闭环~~：完成 QQ 打开 → 视觉定位输入 → 粘贴发送 → 关闭全链实测。
- ~~动作编译器 + 单一权限源 + 隔离状态目录~~：新增 `src/desktop/action-compiler.ts`（结构化 `x`/`y`/`windowId`/`key`/`targetRef`/`text` 归一化，闸门后统一注标 `--headed`/`--force`）；修复 JSON 双反斜杠保护路径检查漏洞；隔离 `data/agent-desktop-home` 规避宿主 DACL `PERM_DENIED`；9 套单测 **63/63 PASS**，`src/**` 行覆盖率 **`88.48%`**。
- ~~GitHub 远端同步~~：将 17 个本地提交干净压合为 `5fc0e1b` 普通推送 `origin/main`（无强推、零泄密）。
- ~~Phase 9B — 实连多代理编排（方案 A + 借鉴 B/C）~~：
  - `src/orchestrator/worktree.ts`：每任务独立 `.worktrees/task-*` 分支隔离 + diff 检查 + 防穿越清理（`.worktrees/` 不入库）。
  - `src/orchestrator/runner.ts` + `adapters.ts`：`LiveCliAdapter` 保留**「原文预览 → 人工确认」**硬门禁，确认后真拉起本机 `Antigravity`（`agy.exe --output-format stream-json`），已实测 **`exitCode: 0`、`status: "review"`、`LINGXI_AGY_LIVE_OK`**（12.0s）；`Codex` 已接好 `codex exec --json` 待装 CLI 自动启用；`DSH` 保持只读待命。
  - `pi-board-tools.ts` + `bridge.js`/`bridge.css`：看板新增 `review`（待验收）列、**「实连」**徽章、运行中 **「取消」**、**「通过 / 打回」** 与 **「清分支」**；总控大脑新增 `board_dispatch_preview`（SSE 自动弹确认窗）与 `board_inspect_run`（只读验收）。

## 4. 下一阶段待办
1. **实机体验验收**：用户刷新 `http://127.0.0.1:18765/` 实测「手动/大脑一句话拆单 → 预览确认 → `Antigravity` 执行 → `review` 验收」。
2. **Phase 8C / 8D**：Windows 无边框透明灵动岛浮窗封装 + 桌面视觉引导覆盖层与移动鼠标即时接管。
3. **`Codex` CLI 实连（按需）**：安装 `codex` 或配置 `CODEX_BIN` 后即可自动升级 `live-authorized`。
4. **后续远端同步**：用户确认后再将 `b15c527` 及后续提交推送至 `origin/main`。

## 5. 关键工程坑点（勿踩）
- **勿在边界文案里拼写受保护路径字面量**：`DispatchDraftManager.preview()` 会扫描 `payloadText`，自含受保护字面量会误自拦。
- **`agy.exe` 参数顺序**：`-p` 必须紧跟 prompt，且 `--mode plan` 时不要传 `--disable-slash-commands`。
- **`AGENT_DESKTOP_HOME` 隐私校验**：宿主 `~/.agent-desktop` 含外部沙箱 ACL，本项目统一使用私有 ACL 的 `data/agent-desktop-home`。
- **UIA 回归顺序跑**：`test:prompt-loop` 与 `e2e:shell` 都会拉起测试窗口，严禁并发；PowerShell 5.1 禁用 `&&`/`||`。

## 6. 常用验证命令
- 单测（9 套，63/63 PASS）：`npm run test:gate` | `test:desktop` | `test:visual` | `test:asr` | `test:slots` | `test:orchestrator` | `test:realtime` | `test:ui-invariants` | `test:prompt-loop`
- 端到端：`npm run e2e:shell`（`ok: true`） | 入口：`START_HERE.md` | 索引：`docs/INDEX.md` | 致谢：`THIRD_PARTY_NOTICES.md`
