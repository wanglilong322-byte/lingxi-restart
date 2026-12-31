# 灵犀 — 全局规则（AGENTS.md）
## 1. 独立空间与硬边界（仅限本项目）
- 唯一工作目录：`F:\新灵犀-新起跑\`。
- 严禁读取修改或污染：`F:\新灵犀开发\源码`（`main@e374747`）、`F:\新灵犀开发\隔离工作区\`、`F:\新灵犀赛马\`、`G:\antigravity\新灵犀开发\`、`%APPDATA%\lingxi-agi\`、日常安装版、`~/.pi`、真实密钥/声纹、`D01` 与 `Qwen`/`SenseVoice` 权重。
- 所有下载、配置、日志、本地偏好（`data/`）均落在 `F:\新灵犀-新起跑\` 内。
## 2. 核心架构（灵犀二次开发架构）
- **交互形态**：灵犀四套原生 ESM/WebGL 数字生命界面（`ui/public/core/` + `ui/public/sculpture/` + `ui/public/vendor/lib/`）：深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6；**四套 logo 全部统一为横向右跃海豚 `crest.js`**；通过 `ui/public/bridge.js` 非侵入接入后端能力与弹窗。
- **桌面原生壳**：`desktop/main.cjs` + `preload.cjs`（Electron 仅 `devDependencies`）提供无边框系统级透明可穿透灵动岛（`/island`）、独立透明可拖拽字幕气泡（`/subtitle`）与原生独立指挥台窗口。
- **底座契约**：`DesktopRunner` / `DesktopEnvelope` 唯一定义在 `src/desktop/contract.ts`，含 `DesktopActionReceipt` 动作完成回执与 `AbortSignal` 停止零续行。主力右手采用开源 `agent-desktop` v1.4.1（Apache-2.0，UIA 无头操控）；预留备用手插槽。
- **运行时基座**：基于开源 Agent 运行时（`@earendil-works/pi-coding-agent@1.12.0`，MIT，致谢见 `THIRD_PARTY_NOTICES.md`）二次开发，外层挂 3 个通用插槽：
  - `src/slots/duplex.ts`：打断联动 `session.abort()` / 停播 + 帧差去重只传关键帧
  - `src/slots/memory.ts`：跨会话习惯/偏好记忆（写入前轻确认，防固化错习惯）
  - `src/slots/tools.ts`：通用直达结果工具插件接口（`examples/obsidian-tool.ts` 仅作可选示例，核心不绑定 Obsidian）
- **模型通道**：统一 `src/harness/llm-config.ts`（`.env.local` 填 Key 即用，无 Key 时走离线 stub 联调）。
## 3. 精简硬权限闸门（Core Safety Gate）
- 扩展在进程内运行、无沙箱隔离；所有桌面调用必过 `src/gate/hard-gate.ts`：
  - **桌面总控制授权**（默认全开，设置页单开关）：任意窗口常规操控、打开与关闭应用直接放行。
  - **严格白名单模式**（关闭总开关时）：Tier 0 默认放行；Tier 1 走白名单（`launch` 默认放行）；Tier 2 本地弹窗确认。
  - **硬底线**：始终拦截真实密钥正则与受保护路径（`.env.local`、`lingxi-agi`、`新灵犀开发\源码`），删除键与危险系统命令走二次确认。
## 4. 工程与验收原则
- 零新增重 npm 依赖；开源基座声明统一收口在 `THIRD_PARTY_NOTICES.md`。
- 结果严、细枝末节务实：以本机实跑输出、审计日志、零孤儿进程、零越界为准；未实测项诚实标注 `未验证`。
- 桌面真机与模拟真人测试必须开启录屏（MP4/逐帧截图），将真实画面与审计日志逐条比对，严禁仅凭日志 `ok: true` 判定通过。
