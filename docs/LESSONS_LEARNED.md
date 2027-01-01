# 灵犀桌面控屏热不变量（LESSONS_LEARNED.md）

> 硬上限 50 行；仅保留当前仍有效的实测铁律（已被单测/代码锁死的细节已合并删除）。

## 结构铁律（先堵死病根）

- **铁律 A · 单一真实通路**：日常灵动岛与评测必须走同一套默认入口与引擎开关（`server.ts` 默认 `useFastGridEngine: true`，禁止按 `!options.runner` 等测试隐式分支撕裂默认链路；仅显式传 `useFastGridEngine: false` 的旧兼容单测走旧引擎）。
- **铁律 B · 零静默丢弃**：前后端任何地方拦截、丢弃、清空或中止用户指令（含前端语音冷却/任务中/重复拦截、停麦/鼠标接管中止、后端 `prompt:ignored` / `prompt:aborted`），必须同时写入 `logs/shell-audit.jsonl` 审计日志并在 UI 显示简短可见提示，严禁静默 `return`。

1. **PS 5.1 传参防截断**：含中文弯引号 `“...”` 的提示词必须走 `--prompt-file` UTF-8，禁止直塞 CLI 参数。
2. **全屏像素网格 + 禁示例硬编码坐标**：`960×540` 实测点击偏高 `18px`（已回退）；保持 `1280×720`（`gridSpace: "pixel"`、`quality: 68`、`maxBytes: 85_000`）。System prompt 严禁写具体坐标示例。
3. **关闭隐藏推理 Token**：`thinkingLevel === "off"` 时 OpenAI 中转必传 `thinking: { type: "disabled" }`（`reasoning_tokens: 2306 → 0`，`vlmMs` `-53.5%`）；非写文件任务限 `max_tokens: 280`。
4. **被动 UIA 浏览器地址栏传感器**：浏览器/链接/视频/知识库任务首步直读可见 Chrome/Edge 地址栏（`~39ms` 热读），严禁手抄长 ID。
5. **批量动作与 `wait` 抑制**：批尾多余 `wait` 丢弃、批中 `wait <= 250ms`；`open_app` 留 `280ms` settle、`alt+f4` 前留 `120ms`。
6. **托盘唤醒 + 原子发送 + 无假回读（`误发=0, 重发=0`）**：`FocusByQuery('QQ')` 支持唤醒托盘隐藏主窗口（`SW_RESTORE` + `AttachThreadInput`）；`AtomicPasteSendChat` 3 次重读 `GetForegroundWindow()` + `QQ.exe` 进程名 + UIA 会话头，优先 UIA `发送` 按钮 `InvokePattern` 与 `uia_send_anchor` 相对窗口比例缓存（`data/input-anchors.json`），剪贴板回读必写随机哨兵并校验 `GetClipboardSequenceNumber()`，焦点丢失立刻中止不抢回，同文本已验证发送去重防重发。
7. **口语意图 3 习惯**：规范化逻辑位于 `spoken-intent.ts`，先保护引号/URL/路径再纠偏（`PPT→QQ`、`反中立→反重力`、`口袋子→Codex`、`零息→灵犀`）、去冗余口语并复用 `data/target-aliases.json`；发送前仍死守前台 `canonical` 核验。
8. **防破坏用户窗口 & 真通过双路铁律**：准备 `B` 题绝不最小化 `QQ`；冷启 QQ 走 `explorer.exe QQ.lnk` 并带 `--force-renderer-accessibility`；验收必查 MP4 + `cmd_count > 0` + 外部终态画面。
9. **冷账本分离**：每轮指标追加到 `eval/bench_history.jsonl`，平时仅 `grep` 检索，不整份加载。

## Backlog

- `A3` 偶发在 `open_app "Notepad" / alt+f4` 同回合提前 `done` 触发 `PREMATURE_DONE_NO_SEND`（已 fail-closed 零误发；后续可在发消息任务未执行 `send_chat` 前忽略尾随 `done`）。
- 中转视觉模型偶发单步 `~10s` RTT 抖动（如 `A2` Step 1 `10.05s`），影响 `step_avg <= 2s` 稳定性。
