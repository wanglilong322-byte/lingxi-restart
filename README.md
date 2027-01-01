# 灵犀（Lingxi）

桌面级多代理编排与实时双工数字生命壳：以轻量悬浮界面承载语音/视觉双工流，通过统一权限闸门调用 `agent-desktop` 与多代理适配器（Codex / Antigravity / DSH），实现一句话拿结果。

## 环境要求

- **操作系统**：Windows 10 / 11（桌面 UIA 探测与 `tasklist` 进程健康检查依赖 Windows）
- **Node.js**：Node.js 22+（直接运行 `.ts` 源码）
- **可选 CLI**：`codex`、`agy`、`dsh`（未安装或未配置时自动降级为只读探测与 `dry-run` 演练）

## 快速开始

1. **安装依赖**

   ```powershell
   npm install
   ```

2. **配置环境变量**

   ```powershell
   Copy-Item .env.local.example .env.local
   ```

   按需修改 `.env.local` 中的模型接口地址与模型名（`.env.local` 已加入 `.gitignore`，切勿提交真实密钥）：

   - 默认模式 A：本机 OpenAI 兼容路由 + 零思考高速快脑（如 `http://127.0.0.1:3425/v1`）
   - 可选模式 B：任意其他 OpenAI 兼容接口（填入对应 `LINGXI_LLM_BASE_URL` / `LINGXI_LLM_MODEL` / `LINGXI_LLM_API_KEY`）

3. **启动预览壳或桌面灵动岛**

   ```powershell
   npm run shell    # 启动本地服务，访问 http://127.0.0.1:18765/（指挥台）或 /island（灵动岛）
   npm run desktop  # 启动原生无边框透明可穿透灵动岛（Electron 悬浮壳，自动复用或拉起 18765 服务）
   ```

   桌面壳采用 Electron 原生透明无边框窗口（仅 `devDependencies`）：胶囊外区域系统级透明并可点击穿透到底层应用，支持按住顶部拖拽、系统托盘菜单、置顶切换、原生独立指挥台窗口、完整「设置 / 体检配对」子面板、灵动岛原地派单确认与 4s 空闲自动隐藏，并按当前显示器 DPI 与工作区自动定位。

   常用全局快捷键：
   - `Ctrl + Shift + L`：全局展开 / 收起灵动岛
   - `Alt + Space`（或展开未打字时单按 `Space`）：全局开始 / 停止离线语音，在桌面底部浮出 Skydive 式纯白可拖拽字幕气泡（`/subtitle`），停顿 2.0s 自动执行
   - 双击 `Esc`：语音或任务执行中急停并隐藏字幕

## 离线语音与桌面控制

- **离线 ASR（`SenseVoice-Small`）**：通过 `sherpa-onnx-node` 在本地运行 int8 量化模型与 Silero VAD，无需云端 API。模型文件需自行放置到仓库内 `models/` 目录（不随 Git 分发）。
- **桌面控制（`agent-desktop`）**：桌面操作经由 `HardPermissionGate` 权限闸门审核后执行。默认开启「桌面总控制授权」单开关，常规窗口操控、打开与关闭应用直接放行并写入审计日志；关闭总开关后恢复严格白名单模式。无论开关状态，真实密钥正则与受保护路径始终无条件拦截，删除文档键与危险系统命令始终需要二次确认。

## 编排器环境健康检查与派单安全

- **实时只读探测**：调用 `GET /api/orchestrator/adapters?refresh=1` 可刷新本机适配器健康状态（零外发请求、不干扰正在运行的会话），带短时进程快照缓存：
  - **Codex**：检测 `CODEX_BIN` / `PATH` 中的 `codex` 与运行中进程 `ChatGPT.exe` / `codex.exe`
  - **Antigravity**：检测 `ANTIGRAVITY_CLI` / `PATH` 中的 `agy`、`ANTIGRAVITY_AGENT` 环境变量与运行中进程 `Antigravity.exe`
  - **DSH**：检测 `DSH_BIN` / `PATH` 中的 `dsh`、`DSH_ENDPOINT` 配置与运行中本地进程 `dsh.exe` / `deepseek-harness.exe`
- **派单预览确认（`dry-run` 弹窗）**：未检出 CLI 或未启用实连时严格保持 `readOnly: true` 与 `channelStatus: "dry-run-unauthorized"`，仅生成派单草案供人工预览；即使启用 `LiveCliAdapter`，也必须经过原文预览与人工确认，默认在独立 `.worktrees/` 分支中隔离执行。

## 测试与验证

项目包含 10 套单元测试与 2 套端到端脚本（涉及桌面 UIA 的测试请顺序执行）：

```powershell
# 10 套单元测试
npm run test:gate
npm run test:desktop
npm run test:cua
npm run test:realtime-cua
npm run test:props
npm run test:asr
npm run test:slots
npm run test:orchestrator
npm run test:ui-invariants
npm run test:prompt-loop

# 端到端验证
npm run e2e:shell
```

## 目录说明

- `desktop/`：原生 Electron 灵动岛桌面壳（`main.cjs`、`preload.cjs`、`lingxi-island.ico`、`hotkey-guard.cjs`、`takeover-guard.cjs`、`win-mouse-hook.cjs`）
- `src/orchestrator/`：多代理适配器、健康检查探测、看板存储、派单草案与 `git worktree` 隔离执行
- `src/gate/`：硬权限闸门（`HardPermissionGate`）
- `src/desktop/`：`agent-desktop` 统一执行封装、单跳真实像素 CUA（`cua-loop.ts`）、原生 Realtime WS / HTTP 网格控屏（`realtime-ws-cua.ts`、`win-native-worker.ts`）、口语意图规范化（`spoken-intent.ts`）、音近与别名目标解析（`target-resolver.ts`）、聊天输入框相对窗口比例锚点（`chat-input-anchor.ts`）、L1/L2 静默预判（`speculation-gate.ts`）、内存 JPEG+刻度 Worker（`jpeg-worker.ts`）与宏重放缓存（`macro-cache.ts`）
- `src/shell/`：本地预览壳 HTTP / SSE 服务（默认端口 `18765`）
- `tests/`：上述 10 套自动化测试
- `docs/`：索引、立项摘要与本地记录

## 已知待办（Backlog）

- **`A3` 偶发提前 `done`**：`deepseek-flash` 偶发在 `open_app "Notepad"` / `press alt+f4` 同回合提前输出 `done`，触发 `PREMATURE_DONE_NO_SEND` fail-closed 拦截（零误发、零重发）；后续可在发消息类任务未执行 `send_chat` 前忽略尾随 `done`。
- **中转视觉模型偶发单步 `~10s` RTT 抖动**：如 `A2` Step 1 单次请求 `10.05s`，影响 `step_avg <= 2s` 稳定性（后续可结合更低 RTT 端点或分步超时策略优化）。

## 致谢与许可证

第三方开源组件与许可证清单见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
