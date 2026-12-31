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

   桌面壳采用 Electron 原生透明无边框窗口（仅 `devDependencies`）：胶囊外区域系统级透明并可点击穿透到底层应用，支持按住顶部拖拽、系统托盘菜单与置顶切换，并按当前显示器 DPI 与工作区自动定位。

## 离线语音与桌面控制

- **离线 ASR（`SenseVoice-Small`）**：通过 `sherpa-onnx-node` 在本地运行 int8 量化模型与 Silero VAD，无需云端 API。模型文件需自行放置到仓库内 `models/` 目录（不随 Git 分发）。
- **桌面控制（`agent-desktop`）**：桌面操作经由 `HardPermissionGate` 权限闸门分级审核（只读 / 白名单审计 / 本地硬确认）后执行，高危动作（如关闭应用、触碰受保护路径或密钥）会被强制拦截并要求人工确认。

## 编排器环境健康检查与派单安全

- **实时只读探测**：调用 `GET /api/orchestrator/adapters?refresh=1` 可刷新本机适配器健康状态（零外发请求、不干扰正在运行的会话），带短时进程快照缓存：
  - **Codex**：检测 `CODEX_BIN` / `PATH` 中的 `codex` 与运行中进程 `ChatGPT.exe` / `codex.exe`
  - **Antigravity**：检测 `ANTIGRAVITY_CLI` / `PATH` 中的 `agy`、`ANTIGRAVITY_AGENT` 环境变量与运行中进程 `Antigravity.exe`
  - **DSH**：检测 `DSH_BIN` / `PATH` 中的 `dsh`、`DSH_ENDPOINT` 配置与运行中本地进程 `dsh.exe` / `deepseek-harness.exe`
- **派单预览确认（`dry-run` 弹窗）**：未检出 CLI 或未启用实连时严格保持 `readOnly: true` 与 `channelStatus: "dry-run-unauthorized"`，仅生成派单草案供人工预览；即使启用 `LiveCliAdapter`，也必须经过原文预览与人工确认，默认在独立 `.worktrees/` 分支中隔离执行。

## 测试与验证

项目包含 9 套单元测试与 2 套端到端脚本（涉及桌面 UIA 的测试请顺序执行）：

```powershell
# 9 套单元测试
npm run test:gate
npm run test:desktop
npm run test:visual
npm run test:asr
npm run test:slots
npm run test:orchestrator
npm run test:ui-invariants
npm run test:realtime
npm run test:prompt-loop

# 端到端验证
npm run e2e:shell
npm run e2e:realtime
```

## 目录说明

- `src/orchestrator/`：多代理适配器、健康检查探测、看板存储、派单草案与 `git worktree` 隔离执行
- `src/gate/`：硬权限闸门（`HardPermissionGate`）
- `src/desktop/`：`agent-desktop` 统一执行封装
- `src/shell/`：本地预览壳 HTTP / SSE 服务（默认端口 `18765`）
- `tests/`：上述 9 套自动化测试
- `docs/`：索引、立项摘要与本地记录

## 致谢与许可证

第三方开源组件与许可证清单见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
