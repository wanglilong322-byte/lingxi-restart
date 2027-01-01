# 分存记忆目录（docs/memory/）

> **调用与隐私原则**：
> - 本目录专门用于在本机备份**完整原始对话记录**（非摘要），**不默认读入上下文**，且已通过 `.gitignore` 排除（`docs/memory/*.md`、`!docs/memory/README.md`），**永远不会推送到 GitHub 远端**。
> - 日常新开会话或压缩恢复后，请优先读取精简摘要：[docs/AI_SUMMARY.md](../AI_SUMMARY.md)（≤100 行）和立项清单：[CHARTER.md](../../CHARTER.md)。
> - 仅在需要回溯用户原话、某次 Bug 现象、权限拍板依据或 Skydive 讨论细节时，再按关键词检索本目录文件并按行号分段读取。
> - 安全原则：归档内容已对 `.env.local` 真实密钥及个人知识库路径自动脱敏。

## 本地归档索引（仅本机留存）
- `2026-12-30-session-full.md` — 灵犀立项至用户 #50（step 1964）的本机原始对话备份（脱敏版，不入库）。
- `2026-12-31-session-full.md` — 续篇：step 1965 至单跳 CUA 换芯与双通道 API 实测阶段（用户 #51–#129 / 助手 #1–#102，截至 step 4321）的本机原始对话备份（脱敏版，不入库）。
- `2027-01-01-session-full.md` — 续篇：step 4331–5342（A/B/C 强化、L1/L2 预判、真实像素 CUA、`WH_MOUSE_LL` 接管、`deepseek-flash` 防截断修复与双轮 MP4 实机验证；用户 #130–#162 / 助手 #1–#39，脱敏版，不入库）。
- `data/backups/2027-01-01-eval-handover/` — 评测与收口会话（`985dd62a-e5a7-40c5-98d8-ed82ac751ce6`）完整脱敏备份（JSONL + Markdown + SHA-256 清单，仅本机留存，已 gitignore）。
