import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";
import { AgentDesktopClient } from "../src/desktop/agent-desktop-client.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import { loadLlmConfig } from "../src/harness/llm-config.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const AUDIT_LOG_PATH = path.join(PROJECT_ROOT, "logs", "test-llm-prompt-audit.jsonl");
const TARGET_SCRIPT = path.join(PROJECT_ROOT, "scripts", "harmless-target.ps1");
const TARGET_TITLE = "LingxiGateTestTarget";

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
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const base = {
    id: `chatcmpl-${callId}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "stub-protocol-verifier",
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
    choices: [
      {
        index: 0,
        delta: {},
        finish_reason: "tool_calls",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sendTextStream(res: http.ServerResponse, text: string): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  const base = {
    id: `chatcmpl-final-${Date.now()}`,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "stub-protocol-verifier",
  };
  writeSseChunk(res, {
    ...base,
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          content: text,
        },
        finish_reason: null,
      },
    ],
  });
  writeSseChunk(res, {
    ...base,
    choices: [
      {
        index: 0,
        delta: {},
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTargetWindow(client: AgentDesktopClient, timeoutMs = 12_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await client.run("list-windows");
    const data = res.data as { windows?: Array<Record<string, unknown>> } | undefined;
    const windows = data?.windows ?? (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []);
    if (windows.some((w) => String(w.title ?? "").includes(TARGET_TITLE))) {
      return;
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for '${TARGET_TITLE}'`);
}

describe("llm-config & session.prompt() closed-loop protocol", () => {
  it("loadLlmConfig parses .env.local, prefers process.env, and hides missing keys cleanly", () => {
    const tmpDir = path.join(PROJECT_ROOT, "logs");
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpEnv = path.join(tmpDir, "test-llm-config.env");
    fs.writeFileSync(
      tmpEnv,
      [
        "# comment line",
        "LINGXI_LLM_PROVIDER=openai-compatible",
        "LINGXI_LLM_BASE_URL=https://example.invalid/v1",
        "LINGXI_LLM_MODEL=test-model-a",
        'LINGXI_LLM_API_KEY="secret-from-dotenv"',
        "LINGXI_LLM_THINKING=low",
      ].join("\n"),
      "utf8",
    );

    try {
      const fromFile = loadLlmConfig(PROJECT_ROOT, tmpEnv, {});
      assert.ok(fromFile.config);
      assert.equal(fromFile.config.model, "test-model-a");
      assert.equal(fromFile.config.apiKey, "secret-from-dotenv");
      assert.equal(fromFile.config.thinkingLevel, "low");
      assert.equal(fromFile.config.source, "dotenv");

      const overridden = loadLlmConfig(PROJECT_ROOT, tmpEnv, {
        LINGXI_LLM_MODEL: "test-model-override",
      });
      assert.ok(overridden.config);
      assert.equal(overridden.config.model, "test-model-override");
      assert.equal(overridden.config.source, "mixed");

      const missingFile = path.join(tmpDir, "nonexistent-llm.env");
      const missing = loadLlmConfig(PROJECT_ROOT, missingFile, {});
      assert.equal(missing.config, null);
      assert.deepEqual(missing.missing, ["LINGXI_LLM_MODEL", "LINGXI_LLM_API_KEY"]);
    } finally {
      if (fs.existsSync(tmpEnv)) {
        fs.unlinkSync(tmpEnv);
      }
    }
  });

  it("drives real Pi session.prompt() -> OpenAI SSE -> HardPermissionGate -> agent-desktop.exe UIA", async () => {
    fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
    fs.writeFileSync(AUDIT_LOG_PATH, "", "utf8");

    let turn = 0;
    let capturedWindowId = "";
    let capturedRef = "";
    let observedCounter = "";
    let blockedCloseApp = false;

    const server = http.createServer((req, res) => {
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
        res.writeHead(404);
        res.end("not found");
        return;
      }

      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        try {
          turn += 1;
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            messages?: ChatMessage[];
          };
          const messages = body.messages ?? [];
          const toolMessages = messages.filter((m) => m.role === "tool");
          const lastToolText = messageText(toolMessages[toolMessages.length - 1]);

          if (turn === 1) {
            sendToolCallStream(res, "call-1", "desktop_observe", {
              command: "list-windows",
            });
            return;
          }

          if (turn === 2) {
            const parsed = JSON.parse(lastToolText) as {
              data?: Array<{ id?: string; title?: string }> | { windows?: Array<{ id?: string; title?: string }> };
            };
            const windows = Array.isArray(parsed.data)
              ? parsed.data
              : (parsed.data?.windows ?? []);
            const win = windows.find((w) =>
              String(w.title ?? "").includes(TARGET_TITLE),
            );
            capturedWindowId = win?.id ?? "";
            assert.ok(capturedWindowId, `Expected window id in turn 2 tool result: ${lastToolText}`);
            sendToolCallStream(res, "call-2", "desktop_observe", {
              command: "snapshot",
              args: ["--window-id", capturedWindowId, "-i"],
              targetWindow: TARGET_TITLE,
            });
            return;
          }

          if (turn === 3) {
            const parsed = JSON.parse(lastToolText) as { data?: { tree?: UiaNode } };
            const ping = findNode(
              parsed.data?.tree,
              (n) => n.name === "HarmlessPing" && typeof n.ref_id === "string",
            );
            capturedRef = ping?.ref_id ?? "";
            assert.ok(capturedRef, `Expected HarmlessPing ref_id in turn 3 tool result`);
            sendToolCallStream(res, "call-3", "desktop_act", {
              command: "click",
              args: [capturedRef],
              targetWindow: TARGET_TITLE,
              targetRef: capturedRef,
            });
            return;
          }

          if (turn === 4) {
            sendToolCallStream(res, "call-4", "desktop_observe", {
              command: "snapshot",
              args: ["--window-id", capturedWindowId],
              targetWindow: TARGET_TITLE,
            });
            return;
          }

          if (turn === 5) {
            const parsed = JSON.parse(lastToolText) as { data?: { tree?: UiaNode } };
            const counter = findNode(
              parsed.data?.tree,
              (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
            );
            observedCounter = counter?.name ?? "";
            sendToolCallStream(res, "call-5", "desktop_act", {
              command: "close-app",
              args: [TARGET_TITLE],
              targetWindow: TARGET_TITLE,
            });
            return;
          }

          const parsedBlock = JSON.parse(lastToolText) as { blocked?: boolean; tier?: string };
          blockedCloseApp = parsedBlock.blocked === true && parsedBlock.tier === "tier2_high_risk";
          sendTextStream(
            res,
            `Done: ref=${capturedRef}, counter=${observedCounter}, closeAppBlocked=${blockedCloseApp}`,
          );
        } catch (err) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;

    const client = new AgentDesktopClient();
    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: [TARGET_TITLE],
      allowedTier1Actions: ["click"],
      allowHeaded: false,
      auditLogPath: AUDIT_LOG_PATH,
    });

    const harness = await createLingxiHarness({
      gate,
      runner: client,
      projectRoot: PROJECT_ROOT,
      llmConfig: {
        provider: "openai-compatible",
        api: "openai-completions",
        baseUrl,
        model: "stub-protocol-verifier",
        apiKey: "local-no-key",
        thinkingLevel: "off",
        source: "env",
      },
      systemPrompt: "You operate Windows UI only via desktop_observe and desktop_act.",
    });

    const targetProc = spawn(
      "powershell.exe",
      ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", TARGET_SCRIPT],
      { windowsHide: false, stdio: "ignore" },
    );

    try {
      await waitForTargetWindow(client);
      const run = await harness.prompt("Observe LingxiGateTestTarget, click HarmlessPing, verify counter, try close-app.");

      assert.equal(turn, 6);
      assert.equal(observedCounter, "Clicks: 1");
      assert.equal(blockedCloseApp, true);
      assert.ok(run.assistantText.includes("Clicks: 1"));
      assert.ok(run.assistantText.includes("closeAppBlocked=true"));
      assert.equal(run.toolEvents.length, 5);

      const entries = fs
        .readFileSync(AUDIT_LOG_PATH, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      assert.equal(entries.length, 5);
      assert.equal(entries[2]?.command, "click");
      assert.equal(entries[2]?.allowed, true);
      assert.equal(entries[2]?.ok, true);
      assert.equal(entries[4]?.command, "close-app");
      assert.equal(entries[4]?.allowed, false);
      assert.equal(entries[4]?.executed, false);
    } finally {
      await harness.dispose();
      server.close();
      fs.rmSync(AUDIT_LOG_PATH, { force: true });
      if (!targetProc.killed && targetProc.exitCode === null) {
        targetProc.kill("SIGKILL");
      }
    }
  });
});
