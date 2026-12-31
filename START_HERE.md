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
**已就绪待实机验收**：原生透明可穿透 Electron 灵动岛（静默零打扰 + 常驻 VAD 连续收音 `SenseVoice-Small` + 纯白可拖拽字幕气泡 `/subtitle` + `Ctrl+Shift+L` / `Alt+Space` / `Ctrl+Shift+X`）+ 根治取消断连 (`res.on("close")` 抢占) / Magpie 关思考 (`enable_thinking: false`) / 防死循环熔断 (`RunLoopGuard`) / `focus-window` 已聚焦回执 + 实连多代理编排（9 套单测 **75/75 PASS**）。
## 快速命令
- `npm run shell`：启动预览壳与后端服务（`http://127.0.0.1:18765`）
- `npm run desktop`：启动原生透明可穿透 Electron 灵动岛（自动复用或拉起 `18765`）
- `npm run test:gate` / `test:desktop` / `test:visual` / `test:asr` / `test:slots` / `test:orchestrator` / `test:realtime` / `test:ui-invariants`
- `npm run test:prompt-loop` / `e2e:shell`（UIA 测试需顺序执行）
