# 灵犀-新起跑 — 全局规则（AGENTS.md）
## 1. 独立空间与硬边界（仅限本项目）
- 唯一工作目录：`F:\新灵犀-新起跑\`。
- 严禁读取修改或污染：`F:\新灵犀开发\源码`（`main@e374747`）、`F:\新灵犀开发\隔离工作区\`、`F:\新灵犀赛马\`、`G:\antigravity\新灵犀开发\`、`%APPDATA%\lingxi-agi\`、日常安装版、`~/.pi`、真实密钥/声纹、`D01` 与 `Qwen`/`SenseVoice` 权重。
- 所有下载、配置、日志、本地偏好（`data/`）均落在 `F:\新灵犀-新起跑\` 内。
## 2. 核心架构（灵犀就是 Pi，Pi 就是灵犀）
- **交互形态**：1:1 复刻 `灵犀数字生命-20261228` 原版 Three.js/WebGL 源码（`ui/public/core/` + `ui/public/sculpture/` + `ui/public/vendor/lib/`），零构建直载原生 ESM：深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6；**四套 logo 全部统一为横向右跃海豚 `crest.js`**（不用立姿 `city-mark.js`）；通过 `ui/public/bridge.js` 非侵入接入后端 Pi/闸门/SSE/弹窗。
- **底座契约**：`DesktopRunner` / `DesktopEnvelope` 唯一定义在 `src/desktop/contract.ts`。主力右手 `agent-desktop` v1.4.1（Apache-2.0，UIA 无头操控）；预留备用手插槽，不提前混入 MiniSkydive。
- **Harness**：`@earendil-works/pi-coding-agent@1.12.0`（MIT），外层挂 3 个通用插槽：
  - `src/slots/duplex.ts`：打断联动 `session.abort()` / 停播 + 帧差去重只传关键帧
  - `src/slots/memory.ts`：跨会话习惯/偏好记忆（写入前轻确认，防固化错习惯）
  - `src/slots/tools.ts`：通用直达结果工具插件接口（`examples/obsidian-tool.ts` 仅作可选示例，核心不绑定 Obsidian）
- **模型通道**：统一 `src/harness/llm-config.ts`（`.env.local` 填 Key 即用，无 Key 时走离线 stub 联调）。
## 3. 精简硬权限闸门（Core Safety Gate）
- `Pi` 扩展在进程内运行、无沙箱隔离；所有桌面调用必过 `src/gate/hard-gate.ts`：
  - **Tier 0 只读**（snapshot / 窗口枚举 / 状态读取）：默认放行。
  - **Tier 1 常规操控**（点击 / 输入 / 滚动等）：显式白名单 + 审计日志。
  - **Tier 2 高危/未知**（关应用 / 系统级 / `--headed` / 危险按键 / 未识别命令）：本地弹窗硬确认，默认拒绝。
  - **硬底线**：仅拦截真实密钥正则与受保护路径（`.env.local`、`lingxi-agi`、`新灵犀开发\源码`），不加泛化敏感词拦截。
## 4. 工程与验收原则
- 零新增重 npm 依赖；仅只读复用 `灵犀数字生命-20261228` 前端资产与 `R4` 轻量交互思路，不搬重型老编排后端。
- 结果严、细枝末节务实：以本机实跑输出、审计日志、零孤儿进程、零越界为准；未实测项诚实标注 `未验证`。
