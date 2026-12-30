# 视觉控屏方案调研 + 本机 MiniSkydive 分析（2026-12-31）

> 只读调研：未运行、未安装、未修改任何外部代码。本机 MiniSkydive 仅静态读源码。

## 0. 起因（灵犀当前缺口，证据：`logs/shell-audit.jsonl` 01:58–01:59）
- 灵犀定位靠 **UIA 无障碍树**，QQNT 聊天输入框在树里不是标准输入框，`find --role edit/textfield` 找不到。
- 模型盲点 `mouse-click 800,650` 后，`clipboard-set` 因未带 `--headed` 被 agent-desktop 拒绝（`POLICY_DENIED`），`type` 又必须绑 `@ref`（`INVALID_ARGS`）。
- 最后只剩搜索栏是标准 `textarea`，于是把「这是一个测试」打进了搜索栏。
- 结论：**缺「看截图出像素坐标」的视觉定位 + 「点哪打哪」的无 ref 直输**。

## 1. 本机 MiniSkydive 是怎么做到的
**位置**：`C:\Users\Administrator\AppData\Local\Programs\MiniSkydive\`（安装版，含 Python 源码；`G:\openskydive研究\MIniskydive研究\` 为空目录）。上游 `MiG-NJU/MiniSkydive`，Apache-2.0。
本机 `config.toml` 已改为 `qwen3.8-omni-flash-realtime`（与灵犀同一模型）、`coord_space = "pixel"`。

| 环节 | 做法 | 源码 |
|---|---|---|
| 看 | 整屏截图（`mss` 或 Win32 `BitBlt`），长边缩到 1280、JPEG 60，画面变化≥3% 才再发 | `actions/windows_executor.py:711-782` |
| 定位 | **纯视觉**：模型直接输出截图像素坐标 `click X Y`，不读 UIA 树 | `agent/prompts.py:14` |
| 换算 | 截图坐标 → 归一化 → 主屏物理像素（Per-Monitor DPI v2）→ `0..65535` 绝对坐标 | `windows_executor.py:785-823` |
| 动手 | Win32 `SendInput`：移动+按下+松开；中文按 UTF-16 `KEYEVENTF_UNICODE` 逐字注入，**不需要控件 ID，打到当前焦点** | `windows_executor.py:916-1000` |
| 校准 | 每次点击后在新截图上画**红色十字**标出实际落点，模型看到点歪会立刻修正 | `agent/runtime.py:133-139,1392-1437` |
| 节奏 | 快模式「一步一动作」：只出一行命令→等新截图→再决定；说话没说完禁止 `type/press/发送` | `prompts.py` FAST_ACTION 段 |
| 验收 | 慢模式反思：动作停后用最新截图严格判断目标是否真达成，未达成给出带坐标的下一步计划 | `agent/reflector.py`、`prompts.py` LOW_THINK_REFLECT 段 |
| 安全 | UIPI 检查（目标窗口是管理员权限时拒绝注入）、Esc 监听急停 | `windows_executor.py:538-596`、`actions/esc_monitor.py` |

**一句话**：MiniSkydive = 「整屏截图 → 多模态模型直接说像素坐标 → SendInput 真鼠标真键盘 → 红十字回看校准 → 慢模型验收」。它不依赖 UIA，所以 QQ/微信这类自绘界面也能点。
**代价**：占用真实鼠标（会抢焦点）、精度依赖模型视觉能力、小图标易点偏（靠红十字补救）；本机配置 `allow_slow_bash = true` 允许慢模型跑 shell，借鉴时不照搬。

## 2. 开源视觉控屏候选（2–3 个）

| 维度 | A. MiniSkydive 式纯视觉闭环 | B. Microsoft OmniParser v2（Set-of-Mark） | C. UI-TARS-desktop（字节） |
|---|---|---|---|
| 仓库/许可 | `MiG-NJU/MiniSkydive`，Apache-2.0 | `microsoft/OmniParser`，代码 CC-BY-4.0；检测权重 v2 起有 MIT 版 | `bytedance/UI-TARS-desktop`，Apache-2.0，约 3 万+ star |
| 原理 | 截图→模型出像素坐标→SendInput | 本地 YOLO 检测把截图上可点元素框出并编号→模型只需说「点 7 号」 | 专用 UI-TARS 视觉模型 + nut.js 键鼠，Operator 抽象 |
| 灵犀接入成本 | **低**：模型沿用 DashScope（同一 key），键鼠复用 agent-desktop `mouse-click --headed` / `clipboard-set` + `ctrl+v`，TS 内实现 | 中高：要装 Python + torch + 约 1GB 权重，本地 GPU/CPU 每帧 0.6–0.8s | 高：Electron 整包，模型需另部署或付费 |
| QQ 类自绘界面 | 能 | 能，且小目标更准 | 能 |
| 安全检查结论 | 本机静态读码未见外联窃密/混淆；只借思路自写，不运行其 bash 工具 | 搜索结果称 OmniTool 虚拟机控制面曾有 RCE 公告（CVE-2025-55322，**待核实**）；只用 parser 不用 OmniTool 可规避 | 搜索结果称其 MCP HTTP 模式曾有未授权执行漏洞且仓库已归档（**待核实**）；不建议整包引入，只借 Operator 设计 |
| 推荐度 | ★★★ 首选 | ★★ 第二阶段精度增强 | ★ 仅参考 |

**模型侧**：DashScope 同一 key 下有 `qwen3-vl-plus` / `qwen3-vl-flash` / `gui-plus` 等专做界面定位的视觉模型（坐标常为 0–1000 归一化）。**可用性与精度未实测**，落地时先做一次 QQ 截图定位探针。

## 3. 推荐落地方案（待拍板）
**选 A，做成「UIA 优先 + 视觉兜底」混合双眼**：
1. 新增 `desktop_screen_locate`：截整屏（agent-desktop `screenshot`）→ 视觉模型返回目标像素坐标 → 换算到物理屏幕。
2. 新增无 ref 直输 `desktop_type_at`：坐标点击聚焦 → `clipboard-set --headed` → `press --headed ctrl+v`（修掉本次 `POLICY_DENIED`）。
3. 点击后截图画红十字回传模型校准；发送类动作（回车/发送按钮）前再截一次图核对输入框内容。
4. 能读到 UIA 的软件（记事本、设置）继续走 UIA，读不到或撞 `AMBIGUOUS_TARGET` 时自动切视觉。
5. 安全：沿用硬闸门；视觉坐标点击默认放行（总授权开启时），发送/删除类仍按现有规则。
**验收**：QQ「我的手机」输入「这是一条测试」并发送，聊天记录出现该条且搜索栏为空。

**需要你拍板**：①选 A 还是 A+B；②视觉模型先试 `qwen3-vl-plus`、`gui-plus` 还是沿用 omni；③视觉点击会**真实移动鼠标**（像 MiniSkydive 一样），是否接受。
