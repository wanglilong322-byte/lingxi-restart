# 灵犀 — AI 交接精简摘要（≤100 行）
> 用途：供新开会话或压缩恢复后的 AI **默认读取**。完整本地历史原话见 `docs/memory/`（仅本地留存，不默认全读）。

## 1. 项目定位与硬边界
- **工作目录**：`F:\新灵犀-新起跑\`（独立 Git 仓，私有远端 `origin`: `https://wanglilong322-byte@github.com/wanglilong322-byte/lingxi-restart.git`）。
- **产品宗旨**：**灵犀（Lingxi）**——基于开源运行时与桌面无障碍底座独立二次开发的实时双工桌面数字生命助手（开源致谢统一见 `THIRD_PARTY_NOTICES.md`）。四套 WebGL 界面（深海回响 / 浮游之庭 / 城市脉络 0.6.5 / 声音雕塑 0.7.6，统一横向海豚 `crest.js`），实现「一句话直接拿结果」。
- **禁碰红线**：严禁读取/修改 `F:\新灵犀开发\源码`、`F:\新灵犀开发\隔离工作区\`、`F:\新灵犀赛马\`、`G:\antigravity\新灵犀开发\`、`%APPDATA%\lingxi-agi\`、日常安装版、`~/.pi`、真实密钥/声纹、`D01` 与原始外部权重。
- **密钥与隐私边界**：真实密钥仅在 gitignored `.env.local` 中；个人完整对话备份 `docs/memory/*.md`（除 `README.md`）仅保留本机，不推送远端。

## 2. 当前基线（2027-01-01）
- **在线服务**：`http://127.0.0.1:18765/`（`node src/shell/start.ts`）+ 原生 Electron 灵动岛（`node scripts/desktop.ts`，含 `subtitleWindow` 与托盘图标）。
- **远端同步**：`origin/main` 已同步至 **`5fc0e1b`**（不含密钥与个人对话归档）；本地领先于 `origin/main`（本次收口合入原生 Realtime WS 控屏、`cua-loop.ts` 多协议 `4096`/截断检测、`island.js` `fetch-models` 错误透传与文档对齐，**未 `git push`**）；完整会话备份见 `data/backups/2027-01-01-eval-handover/`（仅本地，已 gitignore）。
- **核心底座**：Agent 运行时（MIT）+ `agent-desktop` v1.4.1（Apache-2.0，`data/agent-desktop-home`）+ **双通道模型设置**（通道 1：本机 Magpie 号池 `127.0.0.1:3425`；通道 2：指定 API 三标准协议 OpenAI / Anthropic / Gemini，当前启用 `custom / deepseek-flash @ https://www.juapi.net/v1`，Key 仅存 `data/llm-prefs.json`）+ 离线语音 `SenseVoice-Small (int8) + Silero VAD`（`models/` 不入库）+ Electron `45.8.3`（仅 `devDependencies`）。

## 3. 已完成进度（详见 `CHARTER.md` 划横线清单）
- ~~Phase 1–5~~：双底座、硬权限闸门、四套 WebGL 皮肤（含城市脉络 8 项属性测试）、多代理看板与 `dry-run` 派单预览底座。
- ~~Phase 6–8A~~：LLM 闭环、实时双工语音与帧差看屏、Windows 快捷方式/托盘启动兜底、类 macOS「桌面总控制授权」（默认全开，仅拦密钥与删除/危险命令）。
- ~~极简静默提速版~~：移除 `#lx-duplex-hud` 与气泡全部按钮，改为**纯文字悬浮气泡 + 停顿 2.0s 自动执行**（双击 `Esc` 急停）；默认高速快脑 `auto/deepseek-v4.1-flash` + 常驻热会话 + `desktop_batch` + 按键自动聚焦 + 0.5x 原生 AI 光标；记事本闭环 **18.69s**、热会话续问 **0.96s**（KV-Cache 97.2%）。
- ~~QQ 实机闭环~~：完成 QQ 打开 → 视觉定位输入 → 粘贴发送 → 关闭全链实测。
- ~~动作编译器 + 单一权限源 + 隔离状态目录~~：新增 `src/desktop/action-compiler.ts`（结构化 `x`/`y`/`windowId`/`key`/`targetRef`/`text` 归一化，闸门后统一注标 `--headed`/`--force`）；修复 JSON 双反斜杠保护路径检查漏洞；隔离 `data/agent-desktop-home` 规避宿主 DACL `PERM_DENIED`；9 套单测 **63/63 PASS**，`src/**` 行覆盖率 **`88.48%`**。
- ~~GitHub 远端同步~~：将 17 个本地提交干净压合为 `5fc0e1b` 普通推送 `origin/main`（无强推、零泄密）。
- ~~Phase 9B — 实连多代理编排（方案 A + 借鉴 B/C）~~：
  - `src/orchestrator/worktree.ts`：每任务独立 `.worktrees/task-*` 分支隔离 + diff 检查 + 防穿越清理（`.worktrees/` 不入库）。
  - `src/orchestrator/runner.ts` + `adapters.ts`：`LiveCliAdapter` 保留**「原文预览 → 人工确认」**硬门禁，确认后真拉起本机 `Antigravity`（`agy.exe --output-format stream-json`），已实测 **`exitCode: 0`、`status: "review"`、`LINGXI_AGY_LIVE_OK`**（12.0s）；`Codex` 已接好 `codex exec --json` 待装 CLI 自动启用；`DSH` 保持只读待命。
  - `pi-board-tools.ts` + `bridge.js`/`bridge.css`：看板新增 `review`（待验收）列、**「实连」**徽章、运行中 **「取消」**、**「通过 / 打回」** 与 **「清分支」**；总控大脑新增 `board_dispatch_preview`（SSE 自动弹确认窗）与 `board_inspect_run`（只读验收）。
- ~~动作完成回执与停止零续行（`77b27c2`）~~：新增 `DesktopActionReceipt`、`disposition.delivery` 失败闭环、原生 `agent-desktop wait` 事件等待与端到端 `AbortSignal` 停止零续行；9 套单测升至 **67/67 PASS**。
- ~~Phase 8C — 原生 Electron 灵动岛与离线字幕气泡（`b15ddea` → `479b6aa`）~~：
  - 无边框系统级透明可穿透壳（主进程 33ms DIP `hitRect` 追踪）、统一横向海豚与 `desktop/lingxi-island.ico`、桌面快捷方式 `灵犀灵动岛.lnk`、黑曜石玻璃分层与浮动皮肤气泡。
  - **Stage 1（`b442dd6`）**：原生独立指挥台窗口、抽屉重排（`灵犀 / v0.1` + 右上 `Codex/AGY/DSH` 状态点 + 5 图标 + 底栏 `静默/Chat` 与 `语音`）、互斥「设置 / 体检配对」子面板、灵动岛原地派单/高危确认卡。
  - **Stage 2（`479b6aa` → `d6df8ec`）**：Skydive 式透明可拖拽纯白字幕气泡 `/subtitle`、静默零打扰（只弹语音与确认按钮，待机动画清零）、7×24 常驻 VAD 连续收音（取消 12s/20s 截断、停顿 2.5s 提交、跨指令不断麦）、全局 `Ctrl+Shift+L` / `Alt+Space` / `Ctrl+Shift+X`（350ms 防抖）。
- ~~双通道模型设置 + 多协议 CUA + 稳定性补丁（`a6b9bdb` → `d41135e`）~~：保留 **Magpie 号池**通道不变，新增 **指定 API** 通道（OpenAI / Anthropic / Gemini 三协议 + 根域名自动补全 `/v1` & `/v1beta` + 灵动岛设置面板新人引导/拉取列表/测速 + Key 脱敏仅存 `data/llm-prefs.json`）；`cua-loop.ts` 增加循环前 `findSecretOrProtectedViolation` 硬拦截、区分上游超时与用户急停、开局自动拉起最小化目标应用、`max_tokens: 1024` 与发送前视觉确认规范。
- ~~单跳视觉 CUA 换芯（`27e6480`）~~：拆除旧 `visual-grounding.ts` 与 4 个冗余工具（`pi-desktop-extension.ts` 瘦身至仅保留 `desktop_observe`/`desktop_act`），新增极简 **`src/desktop/cua-loop.ts`**（1280px JPEG 压缩、单跳视觉 7 原子动作、硬闸门与熔断护栏），`server.ts` 接入三路分流（`fast-intent` → `cua-loop` → 瘦身 Pi 编排）并在中止后自动重置热会话；`start.ts` 默认关闭 `enableAiCursorOverlay`（裸速点击，环境变量 `LINGXI_AI_CURSOR=1` 可选开启）；`action-compiler.ts` 自动将坐标 `double-click` 转为 `mouse-click --count 2`。
- ~~4 项架构根治 + 冗余清理（`e663c16`）~~：
  - `server.ts`：断连取消改为 **`res.on("close")`**（修复 Node 24 下 `req.on("close")` 提前触发导致旧任务不中止），并启用**新指令抢占旧任务**（零排队延迟）。
  - `llm-config.ts`：对本地 Magpie 透传 `thinkingFormat: "qwen"` 与 **`enable_thinking: false`**（真关隐藏思考，DeepSeek 探针从 `3826ms` 降至 `1349ms`）。
  - `pi-desktop-extension.ts` / `pi-session.ts`：新增 **`RunLoopGuard`**（`maxToolCalls: 8`、`maxRunMs: 35s`、同应用 `launch` ≥3 次与同坐标 `mouse-click` ≥3 次熔断）。
  - `agent-desktop-client.ts` / `fast-intent.ts`：修复 `focus-window` 对已聚焦非最小化窗口误报 `NOT_DELIVERED`；快通道支持「把 QQ 打开 / 帮我把 QQ 打开一下 / 把记事本关掉」；移除废弃云端脚本 `scripts/e2e-realtime.ts` 与死代码。
- ~~A/B/C 工程强化（`d930e5a` → `479a41b` → Stage C）~~：
  - **阶段 A（不变量与属性测试）**：根治 `I1–I5`/`I7`/`I9` 共 7 处真实反例（`maxRunMs` 硬截止、`PROTECTED_PATH_PATTERNS` + 全局斜杠折叠 + `visionModel` 校验、`canonicalizeKeyCombo`、`type(x,y)` 点击熔断、`mapNormalizedToScreenCoords` 有界钳制、`normalizeProtocolBaseUrl` 多尾斜杠幂等、VAD `flush()` 配平），新增零依赖 `tests/properties.test.ts`（`P1–P18`）与 `docs/INVARIANTS.md`。
  - **阶段 B（提速三件套）**：新增常驻内存 JPEG+红十字 Worker（`src/desktop/jpeg-worker.ts`，真机 `168ms → 10ms`，**17.4×**）、活动窗口精准截屏（含 DWM 边框校正）、以及 0-VLM 宏重放缓存（`src/desktop/macro-cache.ts`，支持 `{{TEXT_0}}` 槽位与窗口挪位自适应）。
  - **阶段 C（深度瘦身）**：移除停用的云端 `src/duplex/realtime-bridge.ts`、`tests/realtime-duplex.test.ts`、`/api/duplex/ws`、`REALTIME_TOOLS` 与 `bridge.js`/`bridge.css` 旧云端双工残余，全量回归零功能损失。
- ~~真实像素 CUA + 硬件级接管 + L1/L2 预判与推理模型防截断（`595cade` → `7620c3f`）~~：
  - `desktop/win-mouse-hook.cjs` + `takeover-guard.cjs`：`WH_MOUSE_LL` 过滤 `LLMHF_INJECTED`，物理移动 ≥48px 即时静默交权，AI 移动不再误触发。
  - `src/desktop/speculation-gate.ts` + `server.ts`：关麦统一冲刷（取消任务/预判/待确认弹窗）；L1 静默预热（0 Token）+ L2 只读提前预判。
  - `src/desktop/cua-loop.ts` + `jpeg-worker.ts`：切换真实图像像素坐标 + `100px` 刻度线 + `locate` 先行；执行期锁定环境语音防误抢；OpenAI 视觉 `max_tokens` 提至 `4096`（防推理链截断 `VLM_TRUNCATED_LENGTH`），跨窗口切换自动刷新并清旧红十字，补齐 `cua:summary` 审计；设置页改为可点击模型标签（`ca615a3`）。
  - **实机 MP4 验收**：`deepseek-flash` 热/冷启动 QQ 双轮实测均在录屏中真实发出「这是一段测试」蓝气泡（热启动 `25.8s` 4 步 `ok: true`；冷启动 `29.0s` 第 8 步刚点发送触达 `maxSteps: 8`）。
- ~~原生 Realtime WS 控屏与收口修复~~：
  - 新增纯 TS `src/desktop/realtime-ws-cua.ts` 与 `src/desktop/win-native-worker.ts`（零 Python / 零新 npm 依赖；`copy_active_url` 精确读链、`Shift+Enter` 换行、视频免疫连点守卫、DashScope 顶层 `{code, message}` 错误透传、零操作 `cmd_count === 0` 防假完成）。
  - `src/desktop/cua-loop.ts`：Anthropic / Gemini 分支 `max_tokens` / `maxOutputTokens` 对齐 OpenAI 提至 `4096`，补齐 `stop_reason` / `finishReason` 截断检测（`VLM_TRUNCATED_LENGTH`）。
  - `ui/public/island.js`：`/api/llm/fetch-models` 先判 `!res.ok || data.ok === false` 并透出真实错误原因；`run_src_cua.ts` 增加 `MUSE-02` 非黑屏前置校验与 `cmd_count` 统计。
  - **验证与状态**：10 套单测全绿（含 `test:realtime-cua` 与 `P1–P18`）；实机复测 `B2–C3` 当前受外部 DashScope 账户 `Arrearage` 欠费阻塞，待恢复或切换 Key 后继续。

## 4. 下一阶段待办
1. **宏缓存与冷启动微调**：宏模板去标点归一化、去重连续 `launch`、冷启动场景适当放宽 `maxSteps`。
2. **可选语音口令唤醒**：常驻本地 VAD 监听唤醒词开关（默认关闭，按需启用）。
3. **`Codex` CLI 实连（按需）**：安装 `codex` 或配置 `CODEX_BIN` 后即可自动升级 `live-authorized`。
4. **后续远端同步**：用户确认后再将本地领先提交推送至 `origin/main`。

## 5. 关键工程坑点（勿踩）
- **勿在透明穿透 Electron 窗口使用 `-webkit-app-region: drag`**：会破坏 `setIgnoreMouseEvents`，统一走纯 JS 增量 `win.setPosition()` + 主进程 33ms DIP 命中框追踪。
- **本机热键冲突**：`Ctrl+Alt+L` 与 `Ctrl+Alt+X` 已被本机占用（Win32 1409），本项目固定使用 **`Ctrl+Shift+L`**（显隐）与 **`Alt+Space`**（语音），桌面 `.lnk` 勿配重复快捷键。
- **勿在边界文案里拼写受保护路径字面量**：`DispatchDraftManager.preview()` 会扫描 `payloadText`，自含受保护字面量会误自拦。
- **`agy.exe` 参数顺序**：`-p` 必须紧跟 prompt，且 `--mode plan` 时不要传 `--disable-slash-commands`。
- **`AGENT_DESKTOP_HOME` 隐私校验**：宿主 `~/.agent-desktop` 含外部沙箱 ACL，本项目统一使用私有 ACL 的 `data/agent-desktop-home`（清理数据时切勿删除）。
- **Node 24 断连取消监听**：`req.on("close")` 在读完 JSON 请求体后即触发，真实客户端中止必须监听 **`res.on("close")`**。
- **常用验证命令**：10 套单测 `test:props` | `test:gate` | `test:desktop` | `test:cua` | `test:realtime-cua` | `test:asr` | `test:slots` | `test:orchestrator` | `test:ui-invariants` | `test:prompt-loop`；端到端 `npm run e2e:shell` | 原生壳 `npm run desktop` | 入口 `START_HERE.md` | 索引 `docs/INDEX.md` | 致谢 `THIRD_PARTY_NOTICES.md`
