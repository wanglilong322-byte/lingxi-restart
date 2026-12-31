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
**已就绪待实机验收**：原生无边框透明可穿透 Electron 灵动岛（`Ctrl+Shift+L` 显隐、`Alt+Space` 全局离线语音 `SenseVoice-Small` + Skydive 式纯白可拖拽字幕气泡 `/subtitle`、原生独立指挥台、完整设置与体检配对、原地派单确认、空闲自动隐藏）+ 动作完成回执与停止零续行 + 实连多代理编排（`Antigravity` 预览确认后真执行 + `git worktree` 隔离 + `review` 待验收），9 套单测 **67/67 PASS** + `e2e:shell` 全绿。
## 快速命令
- `npm run shell`：启动预览壳与后端服务（`http://127.0.0.1:18765`）
- `npm run desktop`：启动原生透明可穿透 Electron 灵动岛（自动复用或拉起 `18765`）
- `npm run test:gate` / `test:desktop` / `test:visual` / `test:asr` / `test:slots` / `test:orchestrator` / `test:realtime` / `test:ui-invariants`
- `npm run test:prompt-loop` / `e2e:shell`（UIA 测试需顺序执行）
