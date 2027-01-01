# 灵犀（Lingxi）隐式不变量与形式化证明清单

> 本文档记录灵犀核心安全、时间界、坐标映射、音频状态机与热键防抖的 9 条不变量（`I1–I9`），包括修复前挖出的 **6 个真实反例**、根治方案、证明思路，以及与 `tests/properties.test.ts`（`P1–P18`，确定性随机种子 PBT）的对应关系。

## 汇总表

| 编号 | 不变量 | 状态 | 属性测试 |
| :--- | :--- | :---: | :---: |
| **I1** | `runCuaDesktopLoop(maxRunMs)` 总耗时受硬截止信号约束，超时必返回 `MAX_RUN_MS_EXCEEDED` | 反例已发现 → 已修复 → 已证明 | `P4` |
| **I2** | 红线路径与真实密钥正则在任何分隔符/大小写/JSON 转义下均无条件拦截（含 `server.ts` 各 LLM 接口） | 反例已发现 → 已修复 → 已证明 | `P1` |
| **I3** | 高危/破坏性组合键在任意排列、大小写、空格、重复修饰符及别名下均升级为 `tier2_high_risk` | 反例已发现 → 已修复 → 已证明 | `P2` |
| **I4** | 单轮 CUA 循环内同一坐标半径 `12px` 内的物理点击上限 `≤ 2`（含 `type(x, y)`） | 反例已发现 → 已修复 → 已证明 | `P5` |
| **I5** | `mapNormalizedToScreenCoords` 输出恒为有限整数，且严格落在清理后的 `bounds` 内并保持单调 | 反例已发现 → 已修复 → 已证明 | `P3` |
| **I6** | `maskApiKey` 及 `/api/llm/config` 永不泄露原始 API Key 或超过 4 位的可见片段 | 已证明 | `P10` |
| **I7** | `normalizeProtocolBaseUrl` 满足幂等性 $f(f(u)) \equiv f(u)$ | PBT 发现反例 → 已修复 → 已证明 | `P7` |
| **I8** | `AbortSignal` 触发后不再启动任何新的 `runner.run()` 调用（停止零续行） | 已证明 | `P6` |
| **I9** | `LocalSenseVoiceEngine` 流式会话在 `flush()` 后绝不遗留未闭合的 `speech_started` | 反例已发现 → 已修复 → 已证明 | `P11` |

---

## 逐条反例与证明思路

### I1 — CUA 时间硬上界
- **形式化陈述**：对于任意 `maxRunMs ≥ 0` 与任意 VLM/桌面耗时，当外部未中止时，`runCuaDesktopLoop` 通过 `deadlineController` + `AbortSignal.any([signal, deadlineController.signal])` 将所有异步调用绑定到同一截止时间；超时后返回 `{ ok: false, circuitBroken: true, error: "MAX_RUN_MS_EXCEEDED" }`。
- **修复前反例**：实机 `G1`（`maxRunMs=45s`）实际耗时 `53.27s`。循环仅在顶部检查超时，且 `fetch` 使用固定 `25s` 超时。
- **修复与证明**：在 [src/desktop/cua-loop.ts](../src/desktop/cua-loop.ts) 中新增 `deadlineAt`、`deadlineTimer`（`finally` 中 `clearTimeout` + `.unref?.()`）及 `runSignal`；所有 `runner.run`、`gate.execute`、`compressPngToJpegWindows`、`abortableSleep`、`callCuaVisionModel` 均传入 `runSignal` 与 `min(budget, remainingMs())`。每个 `await` 后优先检查 `isUserAbort(signal)`，再检查 `isDeadlineExceeded()`。

### I2 — 红线路径与密钥无条件拦截
- **形式化陈述**：对任意含 `.env.local`、`lingxi-agi`、`新灵犀开发/源码`、`新灵犀开发/隔离工作区`、`新灵犀赛马`（任意连续/混用 `/` `\` 及大小写）或 `SECRET_PATTERNS` 的输入，`findSecretOrProtectedViolation(input)` 必非空，且 `HardPermissionGate.evaluate()` 恒返回 `allowed: false`（即便 `fullDesktopControl: true` 且 `confirmHandler` 返回 `true`）。
- **修复前反例**：原 `PROTECTED_PATH_PATTERNS` 漏掉 `新灵犀赛马` 与 `新灵犀开发/隔离工作区`；`replace(/\\\\/g, "\\")` 仅折叠一层，导致 3+ 反斜杠绕过；[src/shell/server.ts](../src/shell/server.ts) 中 `POST /api/llm/config` 漏检 `visionModel`，`fetch-models`/`test` 漏检红线。
- **修复与证明**：[src/gate/hard-gate.ts](../src/gate/hard-gate.ts) 扩展 `PROTECTED_PATH_PATTERNS` 并用 `/[\\/]+/g` 全局折叠为单 `/` 后比对；[src/shell/server.ts](../src/shell/server.ts) 补齐 `visionModel`、`fetch-models` `baseUrl` 及 `test` 分支校验。

### I3 — 高危组合键规范化不变性
- **形式化陈述**：对任意键位排列、大小写、空白、重复修饰符与别名（`control/ctl→ctrl`、`option→alt`、`windows/super/meta/gui→win`、`command→cmd`、`del→delete`），`canonicalizeKeyCombo` 输出唯一规范串，且与 `DESTRUCTIVE_KEYS` / `DANGEROUS_KEYS` 精确对齐。
- **修复前反例**：`"delete+shift"`、`"alt+ctrl+delete"`、`"shift+del"`、`"meta+r"` 均因字面量字符串匹配而绕过。
- **修复与证明**：[src/gate/hard-gate.ts](../src/gate/hard-gate.ts) 新增 `canonicalizeKeyCombo`，先拆分/归一化/去重，再按 `["ctrl", "alt", "shift", "win", "cmd"]` + 字典序其余键拼接；`classify()` 对 `press` 的所有非 flag 参数与 `req.key` 均做规范化查表。

### I4 — 同坐标点击熔断上限
- **形式化陈述**：单轮 CUA 循环中，任意半径 `12px` 圆内的物理点击（来自 `click`、`double_click`、`type(x, y)`）总数不超过 `2`，第 `3` 次必在执行前触发 `REPEATED_CLICK_BLOCKED`。
- **修复前反例**：[src/desktop/cua-loop.ts](../src/desktop/cua-loop.ts) 中 `action === "type"` 带 `(x, y)` 时未检查也未写入 `clickCoords`。
- **修复与证明**：在 `type` 的 `hasCoords` 分支内复用相同的 `nearCount >= 2` 检查与 `clickCoords.push({ x: px, y: py })`（前置执行于 `gate.execute` 之前）。

### I5 — 坐标映射有限性、有界性与单调性
- **形式化陈述**：对任意 `normX, normY, bounds`（含 `NaN`、`±Infinity`、负值、非正宽高），`mapNormalizedToScreenCoords` 输出满足 `Number.isFinite ∧ Number.isInteger`，并落在清理后 `[round(bx), round(bx + bw - 1)] × [round(by), round(by + bh - 1)]` 内；对有效有限 `bounds`，`nx₁ ≤ nx₂ ⇒ x₁ ≤ x₂`、`ny₁ ≤ ny₂ ⇒ y₁ ≤ y₂`。
- **修复前反例**：`bounds.x = NaN` 或 `bounds.width = Infinity` 产出 `{ x: NaN, y: NaN }`。
- **修复与证明**：在 [src/desktop/cua-loop.ts](../src/desktop/cua-loop.ts) 中将 `bx/by` 钳制于 `[-1e6, 1e6]`、`bw/bh` 钳制于 `[1, 1e6]`（非有限或非正回退为 `0`/`1`），输出再经 `Math.max(min, Math.min(max, ...))` 钳制。

### I6 — API Key 永不回流
- **证明**：`maskApiKey` 在 [src/harness/llm-config.ts](../src/harness/llm-config.ts) 仅返回 `""`、`****`（长度 `< 8`）或 `****${last4}`（最大长度 `8`）；`server.ts` `/api/llm/config` 与 `/api/status` 使用白名单字段输出，不展开原始 `custom` 对象。

### I7 — `normalizeProtocolBaseUrl` 幂等性
- **PBT 发现的反例（`seed=20270802, iteration=2`）**：原实现使用 `.replace(/\/$/, "")` 仅去掉单个尾斜杠；对 `"https://www.example.com///"`，一次调用得 `"https://www.example.com//"`，二次调用得 `"https://www.example.com//v1"`，破坏幂等性。
- **修复与证明**：在 [src/harness/llm-config.ts](../src/harness/llm-config.ts) 改为全局 `.replace(/\/+$/, "")`。一次调用必去除全部尾斜杠；若 `pathname` 为空则补 `/v1` 或 `/v1beta`，二次调用时无多余尾斜杠且 `pathname` 非空，必原样返回。

### I8 — `AbortSignal` 停止零续行
- **证明**：`gate.execute` 与 `runCuaDesktopLoop` 在每次 `await` 前后及多步 `type` 子步之间均同步检查 `signal.aborted`，一旦触发立即返回 `aborted: true`，后续 `runner.run()` 启动数为 `0`。

### I9 — 流式语音会话 `speech_started`/`speech_stopped` 配平
- **形式化陈述**：在任意合成 VAD 序列结束后调用 `flush()`，会话必须退出 `inSpeech` 状态，即每个未闭合的 `speech_started` 必补发一次 `speech_stopped`。
- **修复前反例**：[src/duplex/local-asr.ts](../src/duplex/local-asr.ts) 在 `flush()` 时，若 `vad.flush()` 未产出分段且残留音频不足 `FLUSH_MIN_SAMPLES` 或转写为空，会直接静默清零 `inSpeech` 而漏发 `speech_stopped`。
- **修复与证明**：`flush()` 开始前记录 `wasInSpeech`，并用 `stoppedEmitted` 追踪是否已发过 `speech_stopped`；结束前若 `wasInSpeech && !stoppedEmitted` 则补发 `{ type: "speech_stopped" }`。同时抽出 `LocalVadLike` 可选依赖注入以便 `P11` 离线全随机验证。

---

## 历史 18 类 Bug / 契约 → 属性测试映射（`tests/properties.test.ts`）

| 测试 | 覆盖的历史 Bug / 不变量 | 随机规模 |
| :--- | :--- | :---: |
| `P1` | 红线路径多重反斜杠/大小写/漏列目录、`visionModel` 漏检、密钥正则 (`I2`) | 400 + 400 + server |
| `P2` | 高危组合键顺序排列/别名绕过 (`I3`) | 400 |
| `P3` | 屏幕坐标映射 `NaN`/`Infinity`/越界与单调性 (`I5`) | 500 + 250 |
| `P4` | `maxRunMs` 超时失控 (`I1`) | 25 async |
| `P5` | `type(x, y)` 绕过同坐标点击熔断 (`I4`) | 40 async |
| `P6` | 外部中止后继续派发动作 (`I8`) | 30 async |
| `P7` | URL 规范化不幂等 (`I7`) | 500 |
| `P8` | `focus-window` 非投递回执误判为成功 | 400 |
| `P9` | 坐标 `double-click` 与 `@ref` 编译分流错误 | 400 |
| `P10` | `maskApiKey` 泄露明文 (`I6`) | 500 |
| `P11` | `flush()` 漏发 `speech_stopped` (`I9`) | 300 |
| `P12` | 全局快捷键 350ms 防抖窗抖动连击 | 400 |
| `P13` | `computeWindowCaptureBounds` DWM 边框归一化与有限正界（Stage B） | PBT |
| `P14` | `buildPromptTemplate` / `matchPromptTemplate` 正则元字符往返安全（Stage B） | PBT |
| `P15` | `CuaMacroCache.record` 拒绝持久化密钥、红线路径、危险键与非法坐标（Stage B） | PBT |
| `P16` | 鼠标接管守卫忽略 AI 宽限期移动与微抖，物理移动 `≥ 48px` 单次触发 | PBT |
| `P17` | `SpeculationGate` 仅执行只读、零密钥泄露且不命中不匹配提示词 | PBT async |
| `P18` | `WH_MOUSE_LL` `reportPhysicalHumanMove` 忽略 AI 跳转/微抖，物理移动 `≥ 48px` 即时触发 | PBT |
