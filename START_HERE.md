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
**已就绪待实测**：高速快脑 `auto/deepseek-v4.1-flash` + 动作编译器与单一权限源 + 0.5x AI 光标 + 2s 纯文字气泡 + 离线语音 `SenseVoice-Small` + **实连多代理编排**（`Antigravity` 预览确认后真执行 + `git worktree` 隔离 + `review` 待验收，9 套单测 63/63 PASS、`src/**` 覆盖率 88.48%）
## 快速命令
- `npm run shell`：启动预览壳（`http://127.0.0.1:18765`）
- `npm run test:gate` / `test:desktop` / `test:visual` / `test:asr` / `test:slots` / `test:orchestrator` / `test:realtime` / `test:ui-invariants`
- `npm run test:prompt-loop` / `e2e:shell`（UIA 测试需顺序执行）
