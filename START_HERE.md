# 灵犀（START_HERE）
独立项目目录：`F:\新灵犀-新起跑\`（不碰老仓、历史赛马与日常安装版）。
## 宗旨
**灵犀（Lingxi）**：以四套 WebGL 数字生命界面（深海回响 / 浮游之庭 / 城市脉络 / 声音雕塑，统一横向右跃海豚）承载实时双工流，实现**一句话直接拿结果**。
## 必读入口（分类见 `docs/INDEX.md`）
- 全局规则与硬边界：`AGENTS.md`（≤50 行）
- AI 交接精简摘要：`docs/AI_SUMMARY.md`（≤100 行，默认读取）
- 立项方案与进度清单：`CHARTER.md`（已完成~~划横线~~ / 待办 `[ ]`）
- 开源基座与许可证致谢：`THIRD_PARTY_NOTICES.md`
- 分存记忆目录：`docs/memory/`（仅本地留存，**禁止默认全量读取**，按需检索）
## 当前阶段
**极简静默版已上线：默认高速快脑 `auto/deepseek-v4.1-flash` + 热会话 + `desktop_batch` + 按键自动聚焦 + 原生「灵犀 AI」光标 + 2 秒静默自动执行纯文字气泡（零按钮/已移除 HUD）+ 本地离线语音 SenseVoice-Small (int8)**
## 快速命令
- `npm run shell`：启动预览壳（`http://127.0.0.1:18765`）
- `npm run test:gate`：硬闸门、总控开关与启动兜底单测（12/12）
- `npm run test:visual` / `test:asr` / `test:slots` / `test:orchestrator` / `test:realtime` / `test:ui-invariants`
- `npm run test:prompt-loop` / `e2e:shell` / `e2e:realtime`（UIA 测试需顺序执行）
