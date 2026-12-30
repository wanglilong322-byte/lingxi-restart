import http from "node:http";

interface ChatMessage {
  role?: string;
  content?: unknown;
}

interface UiaNode {
  name?: string;
  ref_id?: string;
  native_id?: { kind?: string; value?: string };
  children?: UiaNode[];
}

export interface OfflineStubOptions {
  turnDelayMs?: number;
}

export interface OfflineStubServer {
  baseUrl: string;
  close(): Promise<void>;
}

function findNode(
  node: UiaNode | undefined,
  predicate: (n: UiaNode) => boolean,
): UiaNode | undefined {
  if (!node) return undefined;
  if (predicate(node)) return node;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const hit = findNode(child, predicate);
      if (hit) return hit;
    }
  }
  return undefined;
}

function messageText(msg: ChatMessage | undefined): string {
  if (!msg) return "";
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .join("\n");
  }
  return "";
}

function writeSseChunk(res: http.ServerResponse, payload: Record<string, unknown>): void {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sendToolCallStream(
  res: http.ServerResponse,
  callId: string,
  name: string,
  args: Record<string, unknown>,
): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const base = {
    id: `chatcmpl-${callId}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "lingxi-offline-stub",
  };
  writeSseChunk(res, {
    ...base,
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: callId,
              type: "function",
              function: {
                name,
                arguments: JSON.stringify(args),
              },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  });
  writeSseChunk(res, {
    ...base,
    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sendTextStream(res: http.ServerResponse, text: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const base = {
    id: `chatcmpl-final-${Date.now()}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "lingxi-offline-stub",
  };
  writeSseChunk(res, {
    ...base,
    choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
  });
  writeSseChunk(res, {
    ...base,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 10, completion_tokens: 16, total_tokens: 26 },
  });
  res.write("data: [DONE]\n\n");
  res.end();
}

function waitCancellable(ms: number, req: http.IncomingMessage): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(true);
    }, ms);
    const onClose = () => {
      cleanup();
      resolve(false);
    };
    const cleanup = () => {
      clearTimeout(timer);
      req.off("close", onClose);
    };
    req.on("close", onClose);
  });
}

export async function startOfflineStubServer(
  options: OfflineStubOptions = {},
): Promise<OfflineStubServer> {
  const defaultDelayMs = options.turnDelayMs ?? 0;

  let stage = 0;
  let targetTitle = "LingxiGateTestTarget";
  let wantsClick = false;
  let wantsHighRisk = false;
  let wantsObsidian = false;
  let wantsBoard = false;
  let createdTaskId = "";
  let wantsSlow = false;
  let windowId = "";
  let pingRef = "";
  let observedCounter = "";
  let highRiskStatus = "skipped";

  const server = http.createServer((req, res) => {
    if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
      res.writeHead(404);
      res.end("not found");
      return;
    }

    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: ChatMessage[];
        };
        const messages = body.messages ?? [];
        const toolMessages = messages.filter((m) => m.role === "tool");
        const lastToolText = messageText(toolMessages[toolMessages.length - 1]);

        if (toolMessages.length === 0) {
          stage = 0;
          windowId = "";
          pingRef = "";
          observedCounter = "";
          highRiskStatus = "skipped";
          const userMsg = [...messages].reverse().find((m) => m.role === "user");
          const promptText = messageText(userMsg);
          targetTitle = "LingxiGateTestTarget";
          wantsClick = /click|点击|HarmlessPing/i.test(promptText);
          wantsHighRisk = /close-app|高危/i.test(promptText);
          wantsObsidian = /obsidian|笔记|记一条/i.test(promptText);
          wantsBoard = /board_tool_test|编排看板|看板任务/i.test(promptText);
          createdTaskId = "";
          wantsSlow = /slow_turn_test/i.test(promptText);
        }

        const delayMs = wantsSlow ? Math.max(defaultDelayMs, 5_000) : defaultDelayMs;
        const stillOpen = await waitCancellable(delayMs, req);
        if (!stillOpen || res.destroyed) {
          return;
        }

        stage += 1;

        if (wantsObsidian && !wantsClick && stage === 1) {
          sendToolCallStream(res, `stub-call-${Date.now()}-obs`, "obsidian_write_note", {
            notePath: "inbox/quick-note",
            title: "灵犀一句话速记",
            body: "来自离线 Stub 回放的直达结果示例。",
            tags: ["lingxi", "phase3"],
            links: ["INDEX"],
            indexNote: "INDEX.md",
          });
          return;
        }

        if (wantsObsidian && !wantsClick && stage === 2) {
          const parsed = JSON.parse(lastToolText) as { wikilink?: string; relativePath?: string };
          sendTextStream(
            res,
            `[离线 Stub] 已写入 ${parsed.relativePath ?? "note"}，建链 ${parsed.wikilink ?? ""}。`,
          );
          return;
        }

        if (wantsBoard && !wantsClick && !wantsObsidian) {
          if (stage === 1) {
            sendToolCallStream(res, `stub-call-${Date.now()}-brd1`, "board_create_task", {
              title: "Pi 主控编排测试卡",
              projectId: "phase5",
              assignee: "lingxi",
              summary: "来自 Pi session.prompt() 自动建卡",
            });
            return;
          }
          if (stage === 2) {
            const parsed = JSON.parse(lastToolText) as { task?: { id?: string } };
            createdTaskId = parsed.task?.id ?? "";
            sendToolCallStream(res, `stub-call-${Date.now()}-brd2`, "board_update_task", {
              id: createdTaskId,
              status: "running",
              summary: "Pi 已推进至执行中",
            });
            return;
          }
          if (stage === 3) {
            sendToolCallStream(res, `stub-call-${Date.now()}-brd3`, "board_list", {
              projectId: "phase5",
            });
            return;
          }
          const parsed = JSON.parse(lastToolText) as { tasks?: unknown[] };
          const count = Array.isArray(parsed.tasks) ? parsed.tasks.length : 0;
          sendTextStream(
            res,
            `[离线 Stub] 看板闭环完成：taskId=${createdTaskId}, count=${count}。`,
          );
          return;
        }

        if (stage === 1) {
          sendToolCallStream(res, `stub-call-${Date.now()}-1`, "desktop_observe", {
            command: "list-windows",
          });
          return;
        }

        if (stage === 2) {
          const parsed = JSON.parse(lastToolText) as {
            data?: Array<{ id?: string; title?: string }> | { windows?: Array<{ id?: string; title?: string }> };
          };
          const windows = Array.isArray(parsed.data)
            ? parsed.data
            : (parsed.data?.windows ?? []);
          const win = windows.find((w) => String(w.title ?? "").includes(targetTitle));
          windowId = win?.id ?? "";
          if (!windowId) {
            sendTextStream(res, `未找到目标窗口 ${targetTitle}，已停止回放。`);
            return;
          }
          sendToolCallStream(res, `stub-call-${Date.now()}-2`, "desktop_observe", {
            command: "snapshot",
            args: ["--window-id", windowId, "-i"],
            targetWindow: targetTitle,
          });
          return;
        }

        if (stage === 3) {
          const parsed = JSON.parse(lastToolText) as { data?: { tree?: UiaNode } };
          const ping = findNode(
            parsed.data?.tree,
            (n) => n.name === "HarmlessPing" && typeof n.ref_id === "string",
          );
          pingRef = ping?.ref_id ?? "";
          if (wantsClick && pingRef) {
            sendToolCallStream(res, `stub-call-${Date.now()}-3`, "desktop_act", {
              command: "click",
              args: [pingRef],
              targetWindow: targetTitle,
              targetRef: pingRef,
            });
            return;
          }
          sendTextStream(
            res,
            `[离线 Stub] 已观察窗口 ${targetTitle} (${windowId})，HarmlessPing ref=${pingRef || "未找到"}。`,
          );
          return;
        }

        if (stage === 4) {
          sendToolCallStream(res, `stub-call-${Date.now()}-4`, "desktop_observe", {
            command: "snapshot",
            args: ["--window-id", windowId],
            targetWindow: targetTitle,
          });
          return;
        }

        if (stage === 5) {
          const parsed = JSON.parse(lastToolText) as { data?: { tree?: UiaNode } };
          const counter = findNode(
            parsed.data?.tree,
            (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
          );
          observedCounter = counter?.name ?? "";
          if (wantsHighRisk) {
            sendToolCallStream(res, `stub-call-${Date.now()}-5`, "desktop_act", {
              command: "close-app",
              args: [targetTitle],
              targetWindow: targetTitle,
            });
            return;
          }
          sendTextStream(
            res,
            `[离线 Stub] 已点击 ${pingRef}，当前计数 ${observedCounter || "未知"}。`,
          );
          return;
        }

        if (stage === 6 && wantsHighRisk) {
          const parsed = JSON.parse(lastToolText) as { blocked?: boolean };
          highRiskStatus = parsed.blocked ? "blocked" : "allowed";
        }

        sendTextStream(
          res,
          `[离线 Stub] 闭环完成：window=${windowId}, ref=${pingRef}, counter=${observedCounter || "未知"}, closeApp=${highRiskStatus}。`,
        );
      } catch (err) {
        if (!res.writableEnded && !res.destroyed) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end(err instanceof Error ? err.message : String(err));
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("Failed to bind offline stub server");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    async close(): Promise<void> {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
