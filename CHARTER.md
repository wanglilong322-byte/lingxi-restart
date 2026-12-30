# 灵犀-新起跑 — 项目立项方案（CHARTER.md）

## 1. 产品北极星
**灵犀就是 Pi，Pi 就是灵犀**。本项目在 `F:\新灵犀-新起跑\` 独立演进，彻底与老仓及历史赛马解耦：
- **桌面交互**：1:1 复刻 `灵犀数字生命-20261228` 原版 Three.js/WebGL 四套设计（深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6），摒弃繁琐表单与僵硬一问一答。
- **核心通道**：**实时双工流** — 语音可随时打断（联动 `session.abort()` 与播报停顿），看屏经帧差去重只传关键帧。
- **任务目标**：**一句话直接拿结果** — 批量/文件等任务走通用 `tools` 插件扩展提速；界面操控与结果核验走桌面底座。

## 2. 双底座与单一契约双手策略
- **Agent Harness**：`Pi`（`earendil-works/pi`，`@earendil-works/pi-coding-agent@1.12.0`，MIT）。负责会话、工具调度、压缩（compaction）与 `AGENTS.md` 注入，模型端经 `src/harness/llm-config.ts` 支持 `.env.local` 即插即用及离线 stub 回放。
- **桌面控制单一契约**：`src/desktop/contract.ts` 统一定义 `DesktopRunner`、`DesktopEnvelope` 与 `DesktopHandRouter`：
  - **主力右手**：`vercel-labs/agent-desktop` v1.4.1（Rust，Apache-2.0），通过 Windows UIA `snapshot ref` 无头操控，默认不抢鼠标与焦点。
  - **预留备用手插槽**：`DesktopHandRouter.fallback` 留空预留，不提前混入 MiniSkydive；未来遇自绘界面/纯像素场景时按需补位。
- **UI 壳（原版 WebGL 1:1 复刻 + 统一横向海豚 logo）**：
  - `ui/public/core/`：原版 `城市脉络/俯冲版-0.6.5/设计源文件/`（包含 `deep-echo` 深海回响、`floating-garden` 浮游之庭、`city-pulse` 城市脉络，以及精简浦江数据 `pujiang.json`）。
  - `ui/public/sculpture/`：原版 `声音雕塑/回响版-0.7.6/设计源文件/`（含全部 GLSL 着色器与 `thumb.jpg`）。
  - `ui/public/vendor/lib/`：原版自带 Three.js、`camera-controls`、`city-tour` 及 MIT 许可证文件（零新增 npm 依赖）。
  - **logo 统一**：四套设计全部采用横向右跃海豚 `crest.js`（禁用立姿 `city-mark.js`）。
  - **后端桥接**：`ui/public/bridge.js` + `bridge.css` 非侵入接入 `/api/status`、`/api/events`、`/api/session/prompt`、`/api/duplex/interrupt`、`/api/desktop/*`、`/api/ui/theme`、`/api/orchestrator/*` 与 `#approval-modal`。

## 3. Harness 外层三插槽（`src/slots/`）
1. **`duplex`（实时双工流）**：维护单调递增 `generation` 票据；`interrupt()` 一键停播并触发 `session.abort()`；`ingestFrame()` 做归一化 L1 帧差去重与保活节奏控制，只放行关键帧。
2. **`memory`（习惯记忆）**：在 Pi 原生 `AGENTS.md` + `compaction` 之外补轻量跨会话习惯存储（`data/habits.json`）；采用「提案 → 轻确认 → 落盘」流程，避免错误习惯固化。
3. **`tools`（通用直达结果工具插件）**：`src/slots/tools.ts` 定义与具体软件解耦的 `ResultToolPlugin` / `ResultToolRegistry` 契约；原 `obsidian-tool.ts` 已移至 `examples/obsidian-tool.ts` 仅作可选示例，核心不绑定任何笔记应用。

## 4. 精简硬权限闸门（Hard Permission Gate）
由于 `Pi` 扩展在进程内运行且无沙箱隔离，所有 `Harness → DesktopRunner` 调用必过 `src/gate/hard-gate.ts`：
- **Tier 0 只读放行**：`snapshot`、`list-windows`、`status`、`find`、`get` 等默认放行。
- **Tier 1 白名单 + 审计日志**：常规 UI 动作需同时命中 `allowedTier1Actions` 与 `allowedApps`/`allowedWindows`，并实时写入 JSONL 审计日志与 SSE。
- **Tier 2 高危本地硬确认**：关应用、系统级表面、剪贴板写入、`--headed`、危险按键及所有未识别命令默认拦截，须经浮窗本地确认弹窗显式放行。
- **硬底线精简原则**：仅拦截真实密钥正则（`sk-...` / `AIza...` / `ghp_...` / 私钥头）与受保护路径（`.env.local`、`lingxi-agi`、`新灵犀开发\源码`），不堆砌泛化敏感词拦截。

## 5. 里程碑与验收口径
- **Phase 1（已完成）**：双底座验证 + 硬权限闸门 + 端到端无头 `snapshot ref → click → verify` 闭环。
- **Phase 2（已完成）**：零构建灵犀 UI 壳 + 本地确认弹窗 + 离线 OpenAI SSE 回放通道。
- **Phase 3（已完成）**：立项对齐、`DesktopRunner` 契约收口、三插槽可运行骨架。
- **Phase 4（已完成）**：1:1 复刻灵犀数字生命四套原版 WebGL 设计（统一横向海豚 logo、`1 主核 + 4 副核` 跨皮肤共享项目模型、深海回响/浮游之庭 3D 环绕）并桥接后端与通用 `tools` 插槽。
- **Phase 5（已完成）**：轻量化多代理编排底座（`src/orchestrator/` + `data/board.json` + REST/SSE）、灵犀 Pi 主控 `board_*` 工具、`Codex`/`Antigravity`/`DSH` 只读探测 adapter（含非敏感 `lastProbedAt` 与摘要）、「项目 ↔ 看板」实时联动、assignee 筛选与行内拦截回显，全部 4 套皮肤验收通过。
- **Phase 6（已完成）**：`.env.local` 接入阿里云百炼 DashScope `qwen3.8-omni-flash`（补齐 `compat` 参数与带点号 `sk-ws-` 密钥闸门），跑通 `npm run e2e:llm`（`Clicks: 0 -> 1` + Tier 2 拦截）与 `18765` `/api/session/prompt`（`mode: "live"` 实调 `board_list`）。
- **Phase 7（已完成）**：打通 `qwen3.8-omni-flash-realtime` 实时双工语音流（`src/duplex/realtime-bridge.ts` + `/api/duplex/ws` + `duplex-mic-worklet.js` 16kHz/24kHz 与打断清空）、浏览器屏幕共享关键帧去重（`getDisplayMedia` → 16×9 帧差去重 → 自动音频预热 `input_image_buffer.append`），以及 `desktop_observe`/`desktop_act`/`board_*` 经 `HardPermissionGate` 的实时函数调用闭环；`npm run e2e:realtime` 实测通过（`LIVE_REALTIME_DESKTOP_VERIFIED`）。
- **验收铁律**：硬边界零越界、本机实测全绿、4 套原版 WebGL 场景实机渲染通过且零报错、零孤儿进程；未实测项诚实标注 `未验证`。
