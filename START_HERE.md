# 灵犀-新起跑（START_HERE）
独立项目目录：`F:\新灵犀-新起跑\`（不碰老仓、老赛马与日常安装版）。
## 北极星
**灵犀就是 Pi，Pi 就是灵犀**：1:1 复刻 `灵犀数字生命-20261228` 原版 Three.js/WebGL 四套设计（深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6，全部统一为横向右跃海豚 `crest.js`），以**实时双工流**实现**一句话直接拿结果**。
## 必读入口
- 全局规则与硬边界：`AGENTS.md`（≤50 行）
- 立项方案与插槽设计：`CHARTER.md`
## 当前阶段
**Phase 7 — 已接入 `qwen3.8-omni-flash` 与 `qwen3.8-omni-flash-realtime` 实时双工语音流（`/api/duplex/ws`）**
## 双手策略（单一契约）
- 统一经 `src/desktop/contract.ts`（`DesktopRunner` / `DesktopEnvelope`）：主力右手 `agent-desktop` v1.4.1（UIA 无头操控）；预留备用手插槽，不提前混入 MiniSkydive。
## 快速命令
- `npm run shell`：启动浮窗壳（`http://127.0.0.1:18765`，零构建直载原生 ESM/WebGL）
- `npm run test:gate`：硬权限闸门与 Pi 会话单测
- `npm run test:slots`：双工打断/帧差去重、习惯记忆、通用 `tools` 插槽与手部路由单测
- `npm run test:orchestrator`：多代理只读探测、Pi 看板工具契约与 SSE 实时看板测试
- `npm run test:ui-invariants`：城市脉络视角/无滚转/3 地标/右键返回与一键换肤属性测试
- `npm run test:realtime` / `e2e:realtime`：DashScope `qwen3.8-omni-flash-realtime` 实时双工语音测试
- `npm run test:prompt-loop`：`session.prompt()` OpenAI SSE 实链协议测试
- `npm run e2e:shell`：原版资源/四套外观/双工/记忆/闸门/桌面端到端实测
