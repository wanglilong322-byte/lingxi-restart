# 灵犀 — AI 交接精简摘要（≤100 行）
> 用途：供新开会话或压缩恢复后的 AI **默认读取**。完整本地历史原话见 `docs/memory/`（仅本地留存，不默认全读）。

## 1. 项目定位与硬边界
- **工作目录**：`F:\新灵犀-新起跑\`（独立 Git 仓，私有远端 `origin`: `https://wanglilong322-byte@github.com/wanglilong322-byte/lingxi-restart.git`）。
- **产品宗旨**：**灵犀（Lingxi）**——基于开源运行时与桌面无障碍底座独立二次开发的实时双工桌面数字生命助手（开源致谢统一见 `THIRD_PARTY_NOTICES.md`）。四套 WebGL 界面（深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6，统一横向海豚 `crest.js`），实现「一句话直接拿结果」。
- **禁碰红线**：严禁读取/修改 `F:\新灵犀开发\源码`、`F:\新灵犀开发\隔离工作区\`、`F:\新灵犀赛马\`、`G:\antigravity\新灵犀开发\`、`%APPDATA%\lingxi-agi\`、日常安装版、`~/.pi`、真实密钥/声纹、`D01` 与 `Qwen`/`SenseVoice` 权重。
- **密钥与隐私边界**：真实 DashScope API Key 仅在 gitignored `.env.local` 中；个人完整对话备份 `docs/memory/*.md`（除 `README.md`）仅保留本机，不推送远端。

## 2. 当前基线（2026-12-31）
- **在线预览服务**：`http://127.0.0.1:18765/`（`node src/shell/start.ts`，单进程，零构建原生 ESM/WebGL）。
- **核心基座**：`@earendil-works/pi-coding-agent@1.12.0` (MIT) + `agent-desktop` v1.4.1 (Rust, Apache-2.0) + `qwen3.8-omni-flash` / `qwen3.8-omni-flash-realtime` (DashScope) + `ws`。

## 3. 已完成进度（详见 `CHARTER.md` 划横线清单）
- ~~Phase 1–3~~：双底座、单一契约 `src/desktop/contract.ts`、硬权限闸门、离线 stub、三插槽（`duplex`/`memory`/`tools`）。
- ~~Phase 4~~：4 套 WebGL 界面、`1 主核 + 4 副核` 共享项目、城市脉络 8 项属性测试（`test:ui-invariants`）。
- ~~Phase 5~~：多代理编排看板（`src/orchestrator/` + `data/board.json` + 灵犀主控 `board_*` 工具 + `Codex`/`Antigravity`/`DSH` 只读探测 + 「派单草案与原文预览确认」`dry-run / 待授权` 弹窗 `#dispatch-preview-modal`）。
- ~~Phase 6~~：`.env.local` 接入 `qwen3.8-omni-flash`（DashScope `compat` 与 `sk-ws-` 密钥闸门加固）。
- ~~Phase 7~~：
  - 接入 `qwen3.8-omni-flash-realtime` 实时双工语音（`src/duplex/realtime-bridge.ts` + `/api/duplex/ws` + `duplex-mic-worklet.js`）与 `getDisplayMedia` 16×9 帧差去重看屏、桌面工具实时函数调用（`e2e:realtime` 通过）。
  - Windows 应用启动兜底（`src/desktop/win-app-launch.ts`）：自动解析 `.lnk` 快捷方式、中英文别名（QQ/微信/浏览器等）、托盘进程与 `App Paths`。
  - 顶部实时双工总控浮条 `#lx-duplex-hud`（语音 / 看屏 / 语音+看屏 / 打断 + 实时字幕与桌面步骤进度；小抽屉自动沉底避让）。
  - 类 macOS「桌面总控制授权」（`fullDesktopControl` 默认全开，持久化 `data/desktop-permissions.json`，设置页第一行可开关）：任意窗口操控、打开与**关闭应用/窗口（`close-app`/`Alt+F4`）直接放行**；仅拦截密钥/受保护路径，删除键（`Delete`/`Shift+Delete`）与危险系统命令（`cmd`/`powershell`/`regedit`/`shutdown` 等）走二次确认。
  - 安全瘦身（回收 ~2.02 MB，删除重复 `sculpture/icons.js` 统一引用 `/core/icons.js`，测试日志自清理）、规范开源致谢 `THIRD_PARTY_NOTICES.md` 与 GitHub 私有远端建仓。
- ~~Phase 8A / 8B / 9A / 极简静默提速版~~：移除 `#lx-duplex-hud` 与气泡全部按钮，改为**纯文字悬浮气泡 + 停顿 2.0s 自动执行**（隐藏双击 `Esc` 急停，日志静默后台落盘）；默认切换零思考高速快脑 **`auto/deepseek-v4.1-flash`**（支持设置页切回免费 `workbuddy/hy4.1-flash`），集成 **`desktop_batch` 复合批动作 + 常驻热会话 + 按键前自动 `focus-window` + `agent-desktop` 原生「灵犀 AI」蓝色光标 overlay**；本地物理隔离 `SenseVoice-Small (int8) + Silero VAD`（`models/` 不入库）。实测：记事本全流程（开→输入春风测试→撤销→关）**18.69s**（原 57s），热会话第二轮 **0.96s**（KV-Cache 命中 **97.2%**，仅 255 新输入 token）。

## 4. 下一阶段待办（按优先级）
1. **Phase 8B 实机复测**：登录并显示 QQ 主窗口后，通过指令气泡实测「点我的手机 → 输入『这是一条测试』→ 发送」（当前本机 QQ 无可见会话列表，`未验证`）。
2. **Phase 8C / 8D**：Windows 无边框透明灵动岛浮窗封装 + 桌面视觉引导覆盖层与移动鼠标即时接管。
3. **Phase 9B**：按需为单一外部适配器开放受控真派单开关（仍须原文预览+人工确认）。
4. **远端同步**：按用户指示将本地脱敏后的最新提交推送至 `origin/main`（普通推送或洗白历史重推待拍板）。

## 5. 关键工程坑点（勿踩）
- **DashScope realtime 时序**：`input_image_buffer.append` 前必须先发过至少一帧音频（`realtime-bridge.ts` 已自动补发静音帧 `PRIME_SILENCE_B64`）。
- **Windows `agent-desktop launch`**：原生不查 `.lnk` 快捷方式和托盘进程，已通过 `win-app-launch.ts` 兜底；防模型死循环指令已注入 `buildDesktopPolicyPrompt()`。
- **WebSocket `ready` 竞态**：`new WebSocket(...)` 后必须同步绑定 `message` 监听，中间不能插 `await`。
- **测试默认值隔离**：`createShellServer()` 未传白名单时 `fullDesktopControl` 默认 `true`；显式传入 `allowedWindows`/`allowedApps` 的测试（如 `e2e-shell.ts`）自动走严格白名单模式。
- **UIA 回归顺序跑**：`test:prompt-loop`、`e2e:shell`、`e2e:realtime` 都会拉起 `LingxiGateTestTarget`，严禁并发执行。
- **Shell 规范**：Windows PowerShell 5.1 禁用 `&&`/`||`，行数统计加 `-Encoding UTF8`。

## 6. 常用验证命令
- 并发单测：`npm run test:gate` (11/11)、`test:slots` (5/5)、`test:orchestrator` (8/8)、`test:realtime` (3/3)、`test:ui-invariants` (8/8)
- 顺序 UIA：`npm run test:prompt-loop` (2/2)、`npm run e2e:shell` (`ok: true`)、`npm run e2e:realtime` (`LIVE_REALTIME_DESKTOP_VERIFIED`)
- 分类索引：`docs/INDEX.md` | 开源致谢：`THIRD_PARTY_NOTICES.md` | 分存记忆（仅本地，按需检索）：`docs/memory/README.md`
