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
**已就绪待远端同步**：原生透明可穿透 Electron 灵动岛（静默零打扰 + 常驻 VAD 连续收音 `SenseVoice-Small` + 纯白可拖拽字幕气泡 `/subtitle` + `WH_MOUSE_LL` 物理鼠标接管 + 关麦零残留打断 + L1/L2 静默预判 `SpeculationGate`）+ 单跳真实像素 CUA（OpenAI/Anthropic/Gemini `max_tokens: 4096` + 截断检测 + 跨窗口清红十字 + `cua:summary`）+ 原生 Realtime WS 控屏（`realtime-ws-cua.ts` + `win-native-worker.ts`、`copy_active_url`、`Shift+Enter`、零操作 `cmd_count === 0` 防假完成）+ 灵动岛 `fetch-models` 真实错误透传（10 套单测全绿，含 `P1–P18` 与 `test:realtime-cua`）。
## 快速命令
- `npm run shell`：启动预览壳与后端服务（`http://127.0.0.1:18765`）
- `npm run desktop`：启动原生透明可穿透 Electron 灵动岛（自动复用或拉起 `18765`）
- `npm run test:gate` / `test:desktop` / `test:cua` / `test:realtime-cua` / `test:props` / `test:asr` / `test:slots` / `test:orchestrator` / `test:ui-invariants`
- `npm run test:prompt-loop` / `e2e:shell`（UIA 测试需顺序执行）
