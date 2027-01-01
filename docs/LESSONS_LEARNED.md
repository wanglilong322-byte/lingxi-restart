# 灵犀桌面控屏经验教训库（LESSONS_LEARNED.md）

> 自进化闭环记录：每修好一个真根因并实测验证后，用 1–2 行记录「现象 → 根因 → 通用解法」，后续修 Bug 前先核对避免重犯。

- **PS 5.1 传参弯引号截断** → 命令行直接传含中文弯引号 `“...”` 的提示词会被 PowerShell 5.1 截断 → 评测运行器统一使用 `--prompt-file` UTF-8 无损传参。
- **单窗口粘性截屏导致跨窗/弹窗失明** → HTTP `cua-loop` 锁定单窗口截屏，在记事本→QQ、抖音→MUSE、未保存/另存为弹窗下看不到另一侧窗口或模态弹窗 → 统一走全屏网格引擎 `runFastGridCuaLoop`（`realtime-ws-cua.ts` + `win-native-worker.ts`）。
- **DeepSeek 中转站输出多参数 DSML XML** → `deepseek-flash` 将 `write_file`/`click` 包裹在 `<target>` 或多 `<parameter>` 的 `<｜｜DSML｜｜ invoke>` 标签中导致 `UNPARSED_REPLY` → `parseRealtimeCommand` 统一解包单/多参数 XML 标签后再解析。
- **归一化 `0..1000` 网格对非 Omni 视觉模型定位偏** → `deepseek-flash` 习惯读 `1280×720` 像素刻度，在 `0..1000` 网格上易点偏聊天输入框 → HTTP 中转模式启用 `gridSpace: "pixel"`（真实 `100px` 刻度与红十字像素标牌），执行时再精确换算归一化坐标。
- **网页播放器吞掉 `Ctrl+L` 导致 `copy_active_url` 失败** → 抖音等视频页面或未聚焦浏览器时 `ctrl+l` 易失效（`NO_URL_CAPTURED`） → `CopyActiveBrowserUrl` 先确认并自动聚焦浏览器窗口，优先用 `Alt+D` + `Ctrl+C` 并在空结果时回退 `F6` + `Ctrl+C`。
- **聊天历史旧气泡诱发假完成 / `wait` 与 `scroll` 空转** → 切回 QQ 看到旧测试气泡即误报 `done`，或在 `B3`/`C1`/`C3` 连续 `wait`/`scroll`/重复 `write_file` → 增加发送前未输入防假完成守卫（`PREMATURE_DONE_NO_SEND`）、连续 `wait`/`scroll` 催促反馈及 `write_file` 落盘后直接收尾提示。
- **DSML 畸形 `invoke` 标签缺右尖括号 `>`** → `deepseek-flash` 输出 `<｜｜DSML｜｜ invoke name="click" 800 350</...>` 导致 `UNPARSED_REPLY` 熔断 → `parseRealtimeCommand` 增加无 `>` 的 `invokeNoGt` 分支，A1 立即 **`17.12s` 9 步零失误 TRUE PASS**（`15:35` 新气泡、`Fjw` 未动）。
- **发送消息后连等 `wait` 耗尽步数** → `B1` 已于第 8 步精准发进 `MUSE-02`，却连等 `wait 5000` 等对方浏览器完成 → 在发送任务按 `enter` 后注入通用提示「若见新气泡立即 `done`」，`B1` 立即收敛至 **`27.18s` 8 步 TRUE PASS**。
- **深色聊天输入框聚焦反馈弱导致连点** → `B3` 连续 10 次点中 `MUSE-02` 底部 `+ 消息` 仍误判未聚焦，且 `FocusByQuery` 缺反向别名 `douyin → 抖音` → 补齐反向别名并在同一底部输入带连点 2 次时提示「深色输入框仅显细光标，直接 `type` 含链接消息并回车」，`B3` 收敛至 **`39.68s` 10 步 TRUE PASS**。
