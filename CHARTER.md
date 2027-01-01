# 灵犀 — 项目立项方案（CHARTER.md）

## 1. 产品宗旨
**灵犀（Lingxi）** 是一个基于开源 Agent 运行时与桌面无障碍底座进行独立二次开发的实时双工桌面数字生命助手：
- **桌面交互**：深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6 四套 Three.js/WebGL 数字生命界面，摒弃繁琐表单与僵硬一问一答。
- **核心通道**：**实时双工流** — 音视频并发输入、可随时打断，关键帧去重看屏；正在推进对标 Skydive 的「静默工作模式 + 指令气泡」。
- **任务目标**：**一句话直接拿结果** — 批量/文件等任务走通用 `tools` 插件扩展提速；界面操控与结果核验走桌面底座。

## 2. 技术架构与开源基座
> 上游开源组件、作者地址与许可证（MIT / Apache-2.0 / ODbL 1.0）统一声明于 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

- **Agent 运行时基座**：基于 MIT 开源 `@earendil-works/pi-coding-agent@1.12.0` 二次开发，负责会话、工具调度与上下文压缩；模型端经 `src/harness/llm-config.ts` 支持 `.env.local` 即插即用及离线 stub 回放。
- **桌面控制单一契约**：`src/desktop/contract.ts` 统一定义 `DesktopRunner`、`DesktopEnvelope` 与 `DesktopHandRouter`：
  - **主力右手**：`agent-desktop` v1.4.1（Rust，Apache-2.0），通过 Windows UIA `snapshot ref` 无头操控；遇 `APP_NOT_FOUND` 时由 `src/desktop/win-app-launch.ts` 兜底解析 `.lnk` 快捷方式、中文别名与托盘进程。
  - **预留备用手插槽**：`DesktopHandRouter.fallback` 留空预留，未来遇自绘界面/纯像素场景时按需补位（如 QQNT 等 `AMBIGUOUS_TARGET` 场景的坐标点击兜底）。
- **UI 壳（四套 WebGL 界面 + 统一横向海豚 logo）**：
  - `ui/public/core/`：深海回响、浮游之庭、城市脉络 0.6.5 及单源 `icons.js`。
  - `ui/public/sculpture/`：声音雕塑 0.7.6（GLSL 着色器与 `thumb.jpg`，复用 `/core/icons.js`）。
  - `ui/public/vendor/lib/`：Three.js、`camera-controls`、`city-tour` 及原有 MIT 许可证文件（零新增 npm 依赖）。
  - **logo 统一**：四套界面全部采用横向右跃海豚 `crest.js`。
  - **原生桌面灵动岛与字幕气泡**：`desktop/main.cjs` + `preload.cjs`（Electron `45.8.3`，仅 `devDependencies`）封装无边框系统级透明可穿透灵动岛（`/island`）、Skydive 式独立透明可拖拽纯白字幕气泡（`/subtitle`）与原生独立指挥台窗口。
  - **后端桥接**：`ui/public/bridge.js` + `bridge.css` 接入 REST/SSE、多代理派单预览 `#dispatch-preview-modal` 与确认弹窗 `#approval-modal`。

## 3. 外层三插槽（`src/slots/`）
1. **`duplex`（实时双工流）**：维护单调递增 `generation` 票据；`interrupt()` 一键停播并触发 `session.abort()`；`ingestFrame()` 做归一化 L1 帧差去重与保活节奏控制，只放行关键帧。
2. **`memory`（习惯记忆）**：在原生 `AGENTS.md` + `compaction` 之外补轻量跨会话习惯存储（`data/habits.json`）；采用「提案 → 轻确认 → 落盘」流程，避免错误习惯固化。
3. **`tools`（通用直达结果工具插件）**：`src/slots/tools.ts` 定义与具体软件解耦的 `ResultToolPlugin` / `ResultToolRegistry` 契约；`examples/obsidian-tool.ts` 仅作可选示例，核心不绑定任何笔记应用。

## 4. 桌面总控授权与精简硬底线（`src/gate/hard-gate.ts`）
- **桌面总控制授权（`fullDesktopControl`，默认全开，类 macOS 单开关）**：在设置页「桌面总控制授权」开启时（持久化于 `data/desktop-permissions.json`），任意窗口的常规桌面操控、打开应用（含 `launch-app`/`open-app` 别名）、**关闭应用/窗口（`close-app`/`close`/`Alt+F4`/`Cmd+Q`）** 与物理键鼠（`--headed`、`drag`、`mouse-click`、`clipboard-set` 等）全部直接放行并写入审计日志，免逐项加白名单。
- **严格白名单模式（关闭总开关后恢复）**：Tier 0 只读放行；Tier 1 常规动作需命中白名单（`launch` 默认放行）；Tier 2（含 `close-app`）需本地弹窗确认。
- **始终保留的核心安全底线**：
  - **无条件拦截**：真实密钥正则（`sk-...` / `sk-ws-...` / `AIza...` / `ghp_...` / 私钥头）与受保护路径（`.env.local`、`lingxi-agi`、`新灵犀开发\源码`）。
  - **二次确认**：删除文档键（`Delete` / `Shift+Delete`）、系统中断键（`Ctrl+Alt+Delete` / `Win+R`）与危险系统命令启动（`cmd` / `powershell` / `pwsh` / `regedit` / `shutdown` / `format` 等）。

## 5. 立项进度清单（已完成划横线 / 待办清晰标注）

### 已完成
- [x] ~~**Phase 1**：双底座验证 + 硬权限闸门 + 无头 `snapshot ref → click → verify` 闭环~~
- [x] ~~**Phase 2**：零构建 UI 壳 + 本地高危确认弹窗 + 离线 OpenAI SSE 回放通道~~
- [x] ~~**Phase 3**：立项对齐、统一 `DesktopRunner` 单一契约、外层三插槽（`duplex`/`memory`/`tools`）可运行骨架~~
- [x] ~~**Phase 4**：整合灵犀四套 WebGL 界面（统一横向海豚 logo、`1 主核 + 4 副核` 共享项目、3D 环绕、城市脉络 8 项属性测试 `test:ui-invariants`）~~
- [x] ~~**Phase 5**：多代理编排底座（`src/orchestrator/` + `data/board.json` + 灵犀主控 `board_*` 工具 + `Codex`/`Antigravity`/`DSH` 只读探测 + 「派单草案与原文预览确认」`dry-run / 待授权` 弹窗）~~
- [x] ~~**Phase 6**：接入 DashScope `qwen3.8-omni-flash`（`.env.local` 不入库 + 带点号 `sk-ws-` 密钥闸门加固，`e2e:llm` 通过）~~
- [x] ~~**Phase 7**：接入 `qwen3.8-omni-flash-realtime` 实时双工语音、屏幕共享关键帧去重、桌面操控函数调用闭环、Windows 快捷方式/托盘唤醒兜底（`win-app-launch.ts`）、顶部实时双工 HUD `#lx-duplex-hud`、类 macOS「桌面总控制授权」（默认全开、关闭应用直接放行、仅拦密钥与删除）~~
- [x] ~~**工程治理与远端建仓**：安全瘦身（回收 ~2.02 MB、合并单源 `/core/icons.js`、测试日志自清理）、开源致谢 `THIRD_PARTY_NOTICES.md` 与 GitHub 私有远端建仓~~

- [x] ~~**Phase 8A — 对标 Skydive 的「静默工作模式（Silent Operator）」**：协议层分离「工作模式（`modalities: ["text"]` + `create_response: false`，默认）」与「陪聊模式（`chat`）」；上线悬浮指令气泡 `#lx-command-bubble`（只录转写、换气不抢话、**手动点「执行」/ 按 `Enter` 触发**）、顶部 HUD 模式切换 `#lx-hud-mode` 与双击 `Esc` 急停~~
- [x] ~~**Phase 8B — 坐标点击、中文剪贴板粘贴兜底与 QQ 实机闭环**：`click`/`type` 遇 `AMBIGUOUS_TARGET` 等自动降级 `mouse-click --headed --xy` / `clipboard-set` + `ctrl+v`；完成 QQ 打开 → 视觉定位输入 → 粘贴发送 → 关闭全链实测~~
- [x] ~~**Phase 9A — 看板规范化与诚实约束**：`store.ts` 自动将 `Codex`/`Antigravity`/`DSH`/`Lingxi` 归一化小写；系统提示词与工具描述明确禁止模型谎称未授权代理已在后台运行~~
- [x] ~~**动作编译器、单一权限源与覆盖率提升（`a5b9740`、`26200ad`）**：新增 `src/desktop/action-compiler.ts` 归一化结构化意图并统一在闸门后注标 `--headed`/`--force`；隔离 `data/agent-desktop-home`；修复 JSON 双反斜杠保护路径检查；9 套单测 **63 / 63 PASS**、`src/**` 行覆盖率 **`88.48%`**~~
- [x] ~~**远端同步（`5fc0e1b`）**：干净压合本地提交并普通推送至私有 `origin/main`（无强推、零泄密、个人对话归档未入库）~~
- [x] ~~**Phase 9B — 实连多代理编排（方案 A + 借鉴 B/C，`b15c527`）**：新增 `worktree.ts`（独立分支隔离与清理）与 `runner.ts`（零轮询流式运行器）；`LiveCliAdapter` 保留「原文预览 → 人工确认」硬门禁并打通本机 `Antigravity`（`agy.exe` 只读实测 `LINGXI_AGY_LIVE_OK`），`Codex` 预备就绪；看板新增 `review`（待验收）列、**「取消 / 通过 / 打回 / 清分支」** 与总控工具 `board_dispatch_preview` / `board_inspect_run`~~
- [x] ~~**动作完成回执与停止零续行（`77b27c2`）**：新增 `DesktopActionReceipt`、`disposition.delivery` 失败闭环、原生 `agent-desktop wait` 事件等待与端到端 `AbortSignal` 停止零续行；9 套单测 **67 / 67 PASS**~~
- [x] ~~**架构根治与 7×24 常驻收音（`ea99495` → `d6df8ec` → 本次提交）**：静默模式零打扰与气泡内确认、7×24 常驻 VAD 连续收音、`res.on("close")` 真实断连取消 + 新指令抢占、Magpie `enable_thinking: false`、`RunLoopGuard` 防死循环熔断、`focus-window` 已聚焦回执与清理废弃脚本 `e2e-realtime.ts`（**75/75 PASS**）~~
- [x] ~~**Phase 8C — 原生 Windows 透明可穿透 Electron 灵动岛与离线字幕气泡（`b15ddea` → `479b6aa`）**：Electron `45.8.3` 无边框透明可穿透悬浮壳、`desktop/lingxi-island.ico` 与桌面快捷方式、全局 `Ctrl+Shift+L` 显隐与 `Alt+Space` 离线语音、黑曜石玻璃质感与统一横向海豚、原生独立指挥台窗口、完整「设置 / 体检配对」互斥子面板、灵动岛原地派单/高危确认、Skydive 式纯白可拖拽字幕气泡 `/subtitle`（`SenseVoice-Small` 停顿 2.0s 自动执行、双击 `Esc` 急停）与 4s 空闲自动隐藏~~
- [x] ~~**Phase 8D — 物理移动鼠标即时接管（`595cade` → `1c0319b`）**：通过 `desktop/win-mouse-hook.cjs`（Win32 `WH_MOUSE_LL` 过滤 `LLMHF_INJECTED`）配合 `takeover-guard.cjs`，物理移动 ≥48px 即时静默交权，AI 自操作绝不误触~~
- [x] ~~**单跳真实像素 CUA + L1/L2 预判 + 推理视觉防截断与 MP4 双轮验收（`f046bd6` → `7620c3f`）**：关麦统一冲刷 + `SpeculationGate` L1/L2 静默预热预判；真实像素坐标 + `100px` 刻度线 + `locate` 先行；执行期环境语音锁；设置页可点模型标签；OpenAI 视觉 `max_tokens: 4096` 防截断 + 跨窗口刷新/清红十字 + `cua:summary` 审计；`deepseek-flash` 热/冷启动 QQ 双轮 FFmpeg MP4 录屏真实发出消息气泡~~
- [x] ~~**原生 Realtime WS 控屏合入与 3 处收口修复（本次本地里程碑）**：纯 TS 合入 `realtime-ws-cua.ts` / `win-native-worker.ts`（`copy_active_url`、`Shift+Enter`、视频免疫连点守卫、顶层 `{code, message}` 错误透传、零操作 `cmd_count === 0` 防假完成）；`cua-loop.ts` Anthropic/Gemini `max_tokens` 对齐 `4096` 并补 `stop_reason`/`finishReason` 截断检测；`island.js` `fetch-models` 失败透出真实原因；`run_src_cua.ts` 增加 `MUSE-02` 非黑屏前置校验；10 套单测全绿（含 `P1–P18` 与 `test:realtime-cua`）~~

### 未完成 / 下一阶段待办
- [ ] **宏缓存与冷启动微调**：宏模板去标点归一化、去重连续 `launch`、冷启动场景适当放宽 `maxSteps`。
- [ ] **可选语音口令唤醒**：常驻本地 VAD 监听唤醒词开关（默认关闭，按需开启）。
- [ ] **`Codex` CLI 实连（按需）**：安装 `codex` 或配置 `CODEX_BIN` 后自动升级 `live-authorized`。
- [ ] **远端同步推送**：待用户确认后将本地领先提交推送至私有 `origin/main`。

## 6. 文档入口与验收口径
- **文档分类引导**：见 `docs/INDEX.md`（区分默认必读文档与 `docs/memory/` 仅本地分存记忆）。
- **验收铁律**：硬边界零越界、本机实测全绿、4 套 WebGL 场景实机渲染通过且零报错、零孤儿进程；未实测项诚实标注 `未验证`。
