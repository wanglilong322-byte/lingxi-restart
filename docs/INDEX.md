# 文档目录总引导（docs/INDEX.md）

本目录按「**默认必读**」与「**按需分存记忆**」两层管理，避免上下文被长历史撑爆，同时保证关键事实可精确追溯。

## 1. 默认必读层（新开会话 / 压缩恢复后 AI 先读这些）
| 文件 | 用途 | 行数限制 |
| :--- | :--- | :--- |
| [START_HERE.md](../START_HERE.md) | 项目总入口与快速命令 | ≤ 21 行 |
| [AGENTS.md](../AGENTS.md) | 全局硬规则与禁碰边界 | ≤ 50 行 |
| [docs/AI_SUMMARY.md](AI_SUMMARY.md) | 给其他 AI 读取的精简交接摘要（当前基线、进度、待办、坑点） | ≤ 100 行 |
| [CHARTER.md](../CHARTER.md) | 立项方案与完整进度清单（已完成~~划横线~~ / 待办 `[ ]`） | 不限 |
| [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) | 开源基座项目、仓库地址与许可证声明 | 不限 |

## 2. 分存记忆层（`docs/memory/` — 仅本地留存，禁止默认全量读取）
| 文件 | 用途 | 调用方式 |
| :--- | :--- | :--- |
| [docs/memory/README.md](memory/README.md) | 分存记忆目录规范与检索方法 | 需要查历史原话时先看 |
| `docs/memory/2026-12-30-session-full.md` | 完整会话原文备份（立项至 step 1964，**仅本地留存，已 `.gitignore`**） | **仅按关键词/行号按需检索** |
| `docs/memory/2026-12-31-session-full.md` | 完整会话原文续篇（step 1965–4321，**仅本地留存，已 `.gitignore`**） | **仅按关键词/行号按需检索** |
| `docs/memory/2027-01-01-session-full.md` | 完整会话原文续篇（step 4331–5342，**仅本地留存，已 `.gitignore`**） | **仅按关键词/行号按需检索** |

## 3. 代码与运行目录速查
- `desktop/`：原生 Electron 灵动岛桌面壳（`main.cjs`、`preload.cjs`、`lingxi-island.ico`、`hotkey-guard.cjs`、`takeover-guard.cjs`、`win-mouse-hook.cjs`）
- `src/`：核心源码（`desktop/`、`gate/`、`harness/`、`duplex/`、`slots/`、`orchestrator/`、`shell/`）
- `ui/public/`：零构建原生 ESM/WebGL 四套界面、`bridge.js` / `bridge.css`、`island.{html,css,js}`、`subtitle.{html,css,js}`、`duplex-mic-worklet.js`
- `tests/`：10 套自动化测试（`hard-gate`、`desktop-coverage`、`cua-loop`、`realtime-ws-cua`、`properties`（`P1–P18`）、`local-asr`、`slots`、`orchestrator`、`city-pulse-invariants`、`llm-prompt-loop`）
- `docs/INVARIANTS.md`：核心不变量清单与属性测试对照
- `docs/research/`：技术调研报告（如视觉控屏调研）
- `scripts/`：启动与实测脚本（`desktop.ts`、`e2e-shell.ts`、`harmless-target.ps1`）
- `examples/`：可选示例插件（`obsidian-tool.ts`，核心不绑定 Obsidian）
- `models/`（gitignored）：本地物理隔离的离线语音权重（`sensevoice/` + `silero_vad.onnx`）
- `data/`（gitignored）：本地运行状态（`board.json`、`theme-prefs.json`、`desktop-permissions.json`、`llm-prefs.json`、`cua-macro-cache.json`、`agent-desktop-home/`、`electron-user-data/`、`backups/`、`lingxi-src-eval/`）
- `.worktrees/`（gitignored）：多代理编排隔离工作树（每任务独立分支 `lx/task-*`，验收后可一键清理）
- `vendor/agent-desktop/`：Windows `agent-desktop.exe` v1.4.1（不入库）与 `checksums.txt`（已入库）
