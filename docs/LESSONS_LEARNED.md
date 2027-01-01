# 灵犀桌面控屏热不变量（LESSONS_LEARNED.md）

> 硬上限 50 行；仅保留当前仍有效的实测铁律（已被单测/代码锁死的细节已合并删除）。

1. **PS 5.1 传参防截断**：含中文弯引号 `“...”` 的提示词必须走 `--prompt-file` UTF-8，禁止直塞 CLI 参数。
2. **全屏像素网格 + `1280×720` 下限**：`960×540` 在 `MUSE-02` 实测点击偏高 `18px` 导致漏发（已回退）；非 Omni 模型必须保持 `1280×720` 像素刻度（`gridSpace: "pixel"`）。
3. **关闭隐藏推理 Token**：`llmConfig.thinkingLevel === "off"` 时 OpenAI 中转必传 `thinking: { type: "disabled" }`（`reasoning_tokens: 2306 → 0`，`vlmMs` `-53.5%`）。
4. **被动 UIA 浏览器地址栏传感器**：浏览器/链接/视频/知识库任务在首步（及切窗后）用 `UIAutomationClient` 直读可见 Chrome/Edge 地址栏（`~39ms` 热读），严禁靠像素手抄长 ID（曾少抄 1 位）。
5. **批量动作与 `wait` 抑制**：每轮支持 1–5 行批处理；批尾多余 `wait` 直接丢弃、批中 `wait` 夹紧 `<= 250ms`（`ui_wait_s` `-81.5%`）；`open_app` 匹配前景后留 `280ms` settle、`alt+f4` 前留 `120ms`。
6. **真通过双路铁律**：严禁只看 `ok: true`！必须同时核验 MP4 可解码 + `cmd_count > 0` + 外部终态画面/磁盘（曾抓获 `r4a/B3` 漏点幻觉完成、`opt-final/A1` `PREMATURE_DONE_NO_SEND` 二次跳过及 QQ 登录框阻塞）。
7. **防破坏用户窗口**：准备 `B` 题时绝不最小化 `QQ`（易退回托盘/登录态），仅抬升抖音与 `MUSE-02`；`MUSE-02` 若黑屏先点刷新恢复再开跑。
8. **冷账本分离**：每轮耗时/步数/变更/Keep 或 Revert 追加到 `eval/bench_history.jsonl`，平时仅 `grep` 检索，不整份加载。
