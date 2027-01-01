# 灵犀桌面控屏热不变量（LESSONS_LEARNED.md）

> 硬上限 50 行；仅保留当前仍有效的实测铁律（已被单测/代码锁死的细节已合并删除）。

1. **PS 5.1 传参防截断**：含中文弯引号 `“...”` 的提示词必须走 `--prompt-file` UTF-8，禁止直塞 CLI 参数。
2. **全屏像素网格 + 禁示例硬编码坐标**：`960×540` 实测点击偏高 `18px`（已回退）；保持 `1280×720`（`gridSpace: "pixel"`、`quality: 74`）。System prompt 严禁写 `click 800 520` 等具体数字示例（模型会照抄导致点偏出窗口）。
3. **关闭隐藏推理 Token**：`thinkingLevel === "off"` 时 OpenAI 中转必传 `thinking: { type: "disabled" }`（`reasoning_tokens: 2306 → 0`，`vlmMs` `-53.5%`）；非写文件任务限 `max_tokens: 512`。
4. **被动 UIA 浏览器地址栏传感器**：浏览器/链接/视频/知识库任务首步直读可见 Chrome/Edge 地址栏（`~39ms` 热读），严禁手抄长 ID。
5. **批量动作与 `wait` 抑制**：批尾多余 `wait` 丢弃、批中 `wait <= 250ms`；`open_app` 留 `280ms` settle、`alt+f4` 前留 `120ms`。
6. **发送严格 fail-closed + 前台会话头核验**：`PREMATURE_DONE_NO_SEND` 绝不放行 `ok: true`；发送前先走 `target-resolver.ts`（精确 → `data/target-aliases.json` → ICU 拼音音近），再用 `getActiveChatContext(preferredApp, foregroundOnly=true)` 强制核验前台窗口与会话标题 === `canonical`（NTQQ 标题取 `ControlType.Button`、`Top+42..Top+100`、`limit=500` 过滤 `条未读`），防止误发后台窗口或飞书/记事本。
7. **防破坏用户窗口 & 真通过双路铁律**：准备 `B` 题绝不最小化 `QQ`；冷启 QQ 必须走 `explorer.exe QQ.lnk` 避免被 shell job object 回收；验收必查 MP4 + `cmd_count > 0` + 外部终态画面（绝不信 `ok: true` 盲判）。
8. **冷账本分离**：每轮指标追加到 `eval/bench_history.jsonl`，平时仅 `grep` 检索，不整份加载。
