# 灵犀-新起跑（START_HERE）
独立项目目录：`F:\新灵犀-新起跑\`（不碰老仓、老赛马与日常安装版）。
## 北极星
**灵犀就是 Pi，Pi 就是灵犀**：桌面呼出灵犀数字生命浮窗（深海回响 / 浮游之庭 / 城市脉络 / 声音雕塑四套外观与独立 logo），以**实时双工流**（可随时打断语音 + 关键帧去重看屏）实现**一句话直接拿结果**。
## 必读入口
- 全局规则与硬边界：`AGENTS.md`（≤50 行）
- 立项方案与插槽设计：`CHARTER.md`
## 当前阶段
**Phase 4 — 灵犀数字生命四套设计（含 logo 与动景）+ 通用 `tools` 插槽**
## 双手策略（单一契约）
- 统一经 `src/desktop/contract.ts`（`DesktopRunner` / `DesktopEnvelope`）：主力右手 `agent-desktop` v1.4.1（UIA 无头操控）；预留备用手插槽，不提前混入 MiniSkydive。
## 快速命令
- `npm run shell`：启动浮窗壳（`http://127.0.0.1:18765`，含 4 套外观实时切换）
- `npm run test:gate`：硬权限闸门与 Pi 会话单测
- `npm run test:slots`：双工打断/帧差去重、习惯记忆、通用 `tools` 插槽与手部路由单测
- `npm run test:prompt-loop`：`session.prompt()` OpenAI SSE 实链协议测试
- `npm run e2e:shell`：四套外观/logo/双工/记忆/闸门/桌面端到端实测
