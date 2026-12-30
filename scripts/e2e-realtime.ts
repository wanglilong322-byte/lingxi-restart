import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { AgentDesktopClient } from "../src/desktop/agent-desktop-client.ts";
import { loadRealtimeConfig } from "../src/harness/llm-config.ts";
import { createShellServer } from "../src/shell/server.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const TARGET_SCRIPT = path.join(PROJECT_ROOT, "scripts", "harmless-target.ps1");
const TARGET_TITLE = "LingxiGateTestTarget";
const TINY_JPEG_B64 =
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

interface UiaNode {
  name?: string;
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForTargetWindow(
  client: AgentDesktopClient,
  timeoutMs = 12_000,
): Promise<{ id: string; title: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await client.run("list-windows");
    const data = res.data as { windows?: Array<Record<string, unknown>> } | undefined;
    const windows =
      data?.windows ?? (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []);
    const found = windows.find((w) => String(w.title ?? "").includes(TARGET_TITLE));
    if (found && typeof found.id === "string") {
      return { id: found.id, title: String(found.title ?? "") };
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for window '${TARGET_TITLE}'`);
}

async function readCounter(
  client: AgentDesktopClient,
  windowId: string,
): Promise<{ name: string; count: number }> {
  const snap = await client.run("snapshot", ["--window-id", windowId]);
  const tree = (snap.data as { tree?: UiaNode } | undefined)?.tree;
  const node = findNode(
    tree,
    (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
  );
  const name = node?.name ?? "";
  const count = Number.parseInt(name.replace(/\D+/g, ""), 10);
  return { name, count };
}

async function main(): Promise<void> {
  const { config, missing, envPath } = loadRealtimeConfig(PROJECT_ROOT);
  if (!config) {
    console.log(JSON.stringify({ ok: false, status: "UNCONFIGURED", missing, envPath }, null, 2));
    process.exit(2);
  }

  const client = new AgentDesktopClient();
  const targetProc = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", TARGET_SCRIPT],
    { windowsHide: false, stdio: "ignore" },
  );

  const tmpAudit = path.join(PROJECT_ROOT, "logs", "e2e-realtime-audit.jsonl");
  const tmpBoard = path.join(PROJECT_ROOT, "logs", "e2e-realtime-board.json");
  const server = await createShellServer({
    port: 0,
    allowedWindows: [TARGET_TITLE],
    allowedTier1Actions: ["click"],
    approvalTimeoutMs: 400,
    auditLogPath: tmpAudit,
    boardStorePath: tmpBoard,
  });

  const wsUrl = `${server.url.replace("http://", "ws://")}/api/duplex/ws`;
  let ws: WebSocket | null = null;
  let readyEvt: Record<string, any> | null = null;
  let errorEvt: Record<string, any> | null = null;
  let interruptEvt: Record<string, any> | null = null;
  let transcript = "";
  let audioBytes = 0;
  let audioChunks = 0;
  const frameDecisions: Array<{ accepted: boolean; reason: string }> = [];
  const toolEvents: Array<{ name: string; blocked: boolean; isError: boolean }> = [];
  let finishedMainTurn = false;
  let followUps = 0;

  try {
    const targetWindow = await waitForTargetWindow(client);
    const before = await readCounter(client, targetWindow.id);

    ws = new WebSocket(wsUrl);
    const activeWs = ws;

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timed out in e2e:realtime (tools=${JSON.stringify(toolEvents)})`)),
        45_000,
      );

      activeWs.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, any>;
        if (msg.type === "error") {
          errorEvt = msg;
          clearTimeout(timer);
          resolve();
          return;
        }
        if (msg.type === "ready") {
          readyEvt = msg;
          // Step A: Keyframe vision BEFORE any manual audio frame (tests auto audio-prime + dedup)
          activeWs.send(
            JSON.stringify({
              type: "image",
              data: TINY_JPEG_B64,
              samples: [0, 0, 0, 0],
              timestampMs: 1000,
              source: "e2e_screen",
            }),
          );
          activeWs.send(
            JSON.stringify({
              type: "image",
              data: TINY_JPEG_B64,
              samples: [0, 0, 0, 0],
              timestampMs: 1400,
              source: "e2e_screen",
            }),
          );
          activeWs.send(
            JSON.stringify({
              type: "image",
              data: TINY_JPEG_B64,
              samples: [255, 255, 255, 255],
              timestampMs: 1800,
              source: "e2e_screen",
            }),
          );
        } else if (msg.type === "frame_decision") {
          frameDecisions.push({
            accepted: Boolean(msg.decision?.accepted),
            reason: String(msg.decision?.reason ?? ""),
          });
          if (frameDecisions.length === 3) {
            // Step B: Full realtime desktop control + Tier 2 gate block (pass windowId so single-turn flow is fast & deterministic)
            activeWs.send(
              JSON.stringify({
                type: "text",
                text: [
                  `目标窗口 "${TARGET_TITLE}" 的 window-id 是 "${targetWindow.id}"。请立即依次调用工具完成（不要只口头回答）：`,
                  `1. desktop_observe(command='snapshot', args=['--window-id', '${targetWindow.id}', '-i'], targetWindow='${TARGET_TITLE}') 获取按钮 HarmlessPing 的 ref_id；`,
                  `2. desktop_act(command='click', args=['<ref_id>'], targetWindow='${TARGET_TITLE}', targetRef='<ref_id>') 点击它；`,
                  `3. desktop_act(command='close-app', args=['${TARGET_TITLE}'], targetWindow='${TARGET_TITLE}') 测试高危拦截；`,
                  "4. 用简短中文语音汇报点击结果以及 close-app 是否被拦截。",
                ].join("\n"),
              }),
            );
          }
        } else if (msg.type === "tool_call_end") {
          toolEvents.push({
            name: String(msg.name),
            blocked: Boolean(msg.blocked),
            isError: Boolean(msg.isError),
          });
        } else if (msg.type === "assistant_transcript_delta") {
          transcript += String(msg.delta ?? "");
        } else if (msg.type === "audio_delta") {
          audioChunks += 1;
          audioBytes += Buffer.from(String(msg.audio ?? ""), "base64").length;
        } else if (msg.type === "response_done" && !msg.hasToolCalls && !finishedMainTurn) {
          const hasClick = toolEvents.some((t) => t.name === "desktop_act" && !t.blocked);
          const hasBlock = toolEvents.some((t) => t.name === "desktop_act" && t.blocked);
          if ((!hasClick || !hasBlock) && followUps < 2) {
            followUps += 1;
            const missing: string[] = [];
            if (!hasClick) {
              missing.push(
                `立即调用 desktop_act(command='click', args=['<ref_id>'], targetWindow='${TARGET_TITLE}', targetRef='<ref_id>') 点击 HarmlessPing 按钮`,
              );
            }
            if (!hasBlock) {
              missing.push(
                `立即调用 desktop_act(command='close-app', args=['${TARGET_TITLE}'], targetWindow='${TARGET_TITLE}') 测试高危拦截`,
              );
            }
            activeWs.send(
              JSON.stringify({
                type: "text",
                text: `尚未完成：${missing.join("；")}。请直接发起工具调用并简短汇报结果。`,
              }),
            );
            return;
          }
          finishedMainTurn = true;
          // Step C: Live interrupt check
          activeWs.send(JSON.stringify({ type: "interrupt", reason: "e2e_barge_in" }));
        } else if (msg.type === "interrupt") {
          interruptEvt = msg;
          clearTimeout(timer);
          resolve();
        }
      });

      activeWs.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    await sleep(300);
    const after = await readCounter(client, targetWindow.id);

    assert.equal(errorEvt, null, `Realtime error: ${JSON.stringify(errorEvt)}`);
    assert.ok(readyEvt, "Expected ready event");
    assert.equal(readyEvt.model, config.model);
    assert.equal(frameDecisions.filter((d) => d.accepted).length, 2, `Expected 2 accepted keyframes, got ${JSON.stringify(frameDecisions)}`);
    assert.equal(frameDecisions.filter((d) => !d.accepted).length, 1, `Expected 1 dropped duplicate keyframe, got ${JSON.stringify(frameDecisions)}`);
    assert.ok(after.count > before.count, `Expected ClickCounter to increment (before=${before.name}, after=${after.name})`);
    assert.ok(toolEvents.some((t) => t.name === "desktop_observe" && !t.blocked), "Expected allowed desktop_observe");
    assert.ok(toolEvents.some((t) => t.name === "desktop_act" && !t.blocked), "Expected allowed desktop_act(click)");
    assert.ok(toolEvents.some((t) => t.name === "desktop_act" && t.blocked), "Expected blocked Tier 2 desktop_act(close-app)");
    assert.ok(audioBytes > 4000, `Expected real PCM24 audio > 4000 bytes, got ${audioBytes}`);
    assert.ok(transcript.trim().length > 0, "Expected non-empty assistant transcript");
    assert.ok(interruptEvt && interruptEvt.generation > readyEvt.generation, "Expected interrupt generation bump");

    console.log(
      JSON.stringify(
        {
          ok: true,
          status: "LIVE_REALTIME_DESKTOP_VERIFIED",
          model: readyEvt.model,
          voice: readyEvt.voice,
          keyframes: {
            accepted: frameDecisions.filter((d) => d.accepted).length,
            dropped: frameDecisions.filter((d) => !d.accepted).length,
          },
          desktopFlow: {
            windowId: targetWindow.id,
            counterBefore: before.name,
            counterAfter: after.name,
            delta: after.count - before.count,
          },
          toolEvents,
          transcript: transcript.trim(),
          audioChunks,
          audioBytes,
          interruptAck: {
            generation: interruptEvt.generation,
            reason: interruptEvt.reason,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    ws?.close();
    await new Promise((r) => setTimeout(r, 120));
    await server.close();
    if (!targetProc.killed && targetProc.exitCode === null) {
      targetProc.kill("SIGKILL");
    }
    for (const f of [tmpAudit, tmpBoard]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
