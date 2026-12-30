import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { sanitizeRealtimeMessage } from "../src/duplex/realtime-bridge.ts";
import { deriveRealtimeWsUrl, loadRealtimeConfig } from "../src/harness/llm-config.ts";
import { createShellServer } from "../src/shell/server.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";

function waitForEvent<T = Record<string, any>>(
  queue: T[],
  predicate: (ev: T) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const idx = queue.findIndex(predicate);
      if (idx >= 0) {
        resolve(queue.splice(idx, 1)[0]);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Timed out waiting for event; seen=${JSON.stringify(queue)}`));
        return;
      }
      setTimeout(tick, 15);
    };
    tick();
  });
}

describe("Qwen3.8-Omni-Flash-Realtime full-duplex relay", () => {
  it("Test 1: deriveRealtimeWsUrl & loadRealtimeConfig handle DashScope, Intl, custom override, and missing keys", () => {
    assert.equal(
      deriveRealtimeWsUrl("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3.8-omni-flash-realtime"),
      "wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime",
    );
    assert.equal(
      deriveRealtimeWsUrl("https://dashscope-intl.aliyuncs.com/compatible-mode/v1", "qwen3.8-omni-flash-realtime"),
      "wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime",
    );
    assert.equal(
      deriveRealtimeWsUrl("ws://127.0.0.1:9999/rt", "custom-omni"),
      "ws://127.0.0.1:9999/rt?model=custom-omni",
    );

    const tmpEnv = path.join(PROJECT_ROOT, "logs", "test-realtime.env");
    fs.mkdirSync(path.dirname(tmpEnv), { recursive: true });
    fs.writeFileSync(
      tmpEnv,
      [
        "LINGXI_LLM_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1",
        "LINGXI_LLM_API_KEY=sk-ws-FAKE.TEST.KEY.0000000000000000",
        "LINGXI_REALTIME_VOICE=Cherry",
      ].join("\n"),
      "utf8",
    );
    try {
      const loaded = loadRealtimeConfig(PROJECT_ROOT, tmpEnv, {});
      assert.ok(loaded.config);
      assert.equal(loaded.config.model, "qwen3.8-omni-flash-realtime");
      assert.equal(loaded.config.voice, "Cherry");
      assert.equal(
        loaded.config.wsUrl,
        "wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=qwen3.8-omni-flash-realtime",
      );

      fs.writeFileSync(tmpEnv, "", "utf8");
      const missing = loadRealtimeConfig(PROJECT_ROOT, tmpEnv, {});
      assert.equal(missing.config, null);
      assert.ok(missing.missing.includes("LINGXI_REALTIME_API_KEY"));
    } finally {
      if (fs.existsSync(tmpEnv)) fs.unlinkSync(tmpEnv);
    }
  });

  it("Test 2-5: relays session.update, binary PCM16, barge-in cancel, keyframe dedup, secret redaction, and clean close", async () => {
    const upstreamEvents: Record<string, any>[] = [];
    const mockUpstream = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => mockUpstream.once("listening", resolve));
    const upstreamAddr = mockUpstream.address() as { port: number };
    const upstreamUrl = `ws://127.0.0.1:${upstreamAddr.port}/realtime`;

    let lastUpstreamWs: WebSocket | null = null;
    mockUpstream.on("connection", (ws) => {
      lastUpstreamWs = ws;
      ws.send(JSON.stringify({ type: "session.created", session: { id: "sess_mock_1" } }));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, any>;
        upstreamEvents.push(msg);
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: { id: "sess_mock_1" } }));
        } else if (msg.type === "response.create") {
          ws.send(JSON.stringify({ type: "response.created", response: { id: "resp_1" } }));
          ws.send(JSON.stringify({ type: "response.audio_transcript.delta", delta: "你好" }));
          ws.send(
            JSON.stringify({
              type: "response.audio.delta",
              delta: Buffer.alloc(480, 1).toString("base64"),
            }),
          );
          ws.send(JSON.stringify({ type: "response.audio_transcript.done", transcript: "你好" }));
          ws.send(JSON.stringify({ type: "response.done", response: { status: "completed" } }));
        }
      });
    });

    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-realtime-audit.jsonl");
    const tmpBoard = path.join(PROJECT_ROOT, "logs", "test-realtime-board.json");
    const server = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      boardStorePath: tmpBoard,
      realtimeConfigOverride: {
        model: "qwen3.8-omni-flash-realtime",
        wsUrl: upstreamUrl,
        voice: "Tina",
        apiKey: "local-no-key",
        source: "env",
      },
    });

    try {
      const statusRes = await fetch(`${server.url}/api/status`);
      const statusJson = (await statusRes.json()) as any;
      assert.equal(statusJson.realtime.configured, true);
      assert.equal(statusJson.realtime.model, "qwen3.8-omni-flash-realtime");
      assert.equal(statusJson.realtime.wsPath, "/api/duplex/ws");
      assert.equal(statusJson.realtime.activeConnections, 0);

      const clientWs = new WebSocket(`${server.url.replace("http://", "ws://")}/api/duplex/ws?mode=chat`);
      const clientEvents: Record<string, any>[] = [];
      clientWs.on("message", (raw) => clientEvents.push(JSON.parse(raw.toString())));
      await new Promise<void>((resolve, reject) => {
        clientWs.once("open", resolve);
        clientWs.once("error", reject);
      });

      // Test 2: handshake + session.update
      const ready = await waitForEvent(clientEvents, (e) => e.type === "ready");
      assert.equal(ready.model, "qwen3.8-omni-flash-realtime");
      assert.equal(ready.inputSampleRate, 16000);
      assert.equal(ready.outputSampleRate, 24000);

      const updateEvt = upstreamEvents.find((e) => e.type === "session.update");
      assert.ok(updateEvt);
      assert.equal(updateEvt.session.input_audio_format, "pcm16");
      assert.equal(updateEvt.session.output_audio_format, "pcm24");
      assert.equal(updateEvt.session.turn_detection.type, "server_vad");

      // Binary PCM16 forwarded as input_audio_buffer.append
      const fakePcm = Buffer.alloc(1280, 2);
      clientWs.send(fakePcm, { binary: true });
      await waitForEvent(upstreamEvents, (e) => e.type === "input_audio_buffer.append");

      // Text turn -> transcript + PCM24 audio + response_done
      clientWs.send(JSON.stringify({ type: "text", text: "打个招呼" }));
      const tDelta = await waitForEvent(clientEvents, (e) => e.type === "assistant_transcript_delta");
      assert.equal(tDelta.delta, "你好");
      const aDelta = await waitForEvent(clientEvents, (e) => e.type === "audio_delta");
      assert.equal(aDelta.sampleRate, 24000);
      assert.ok(Buffer.from(aDelta.audio, "base64").length === 480);
      await waitForEvent(clientEvents, (e) => e.type === "response_done");

      // Test 3: server_vad barge-in & explicit client interrupt
      lastUpstreamWs!.send(JSON.stringify({ type: "response.created", response: { id: "resp_2" } }));
      lastUpstreamWs!.send(JSON.stringify({ type: "input_audio_buffer.speech_started" }));
      const bargeIn = await waitForEvent(clientEvents, (e) => e.type === "barge_in");
      assert.ok(bargeIn.generation > ready.generation);
      await waitForEvent(upstreamEvents, (e) => e.type === "response.cancel");

      clientWs.send(JSON.stringify({ type: "interrupt", reason: "test_ui_stop" }));
      const intr = await waitForEvent(clientEvents, (e) => e.type === "interrupt");
      assert.ok(intr.generation > bargeIn.generation);
      await waitForEvent(upstreamEvents, (e) => e.type === "input_audio_buffer.clear");

      // Test 4: keyframe deduplication gates input_image_buffer.append
      const beforeImgs = upstreamEvents.filter((e) => e.type === "input_image_buffer.append").length;
      clientWs.send(
        JSON.stringify({
          type: "image",
          data: "IMG_A",
          samples: [0, 0, 0, 0],
          timestampMs: 1000,
        }),
      );
      const d1 = await waitForEvent(clientEvents, (e) => e.type === "frame_decision");
      assert.equal(d1.decision.accepted, true);

      clientWs.send(
        JSON.stringify({
          type: "image",
          data: "IMG_A_DUP",
          samples: [0, 0, 0, 0],
          timestampMs: 1500,
        }),
      );
      const d2 = await waitForEvent(clientEvents, (e) => e.type === "frame_decision");
      assert.equal(d2.decision.accepted, false);

      clientWs.send(
        JSON.stringify({
          type: "image",
          data: "IMG_B_DIFF",
          samples: [255, 255, 255, 255],
          timestampMs: 1800,
        }),
      );
      const d3 = await waitForEvent(clientEvents, (e) => e.type === "frame_decision");
      assert.equal(d3.decision.accepted, true);

      const imgs = upstreamEvents.filter((e) => e.type === "input_image_buffer.append");
      assert.equal(imgs.length - beforeImgs, 2);

      // Test 5: redaction of leaked API keys in upstream errors
      assert.equal(
        sanitizeRealtimeMessage("auth failed for Bearer sk-ws-H.FAKE.0000.SECRETTOKEN12345"),
        "auth failed for Bearer [REDACTED]",
      );
      lastUpstreamWs!.send(
        JSON.stringify({
          type: "error",
          error: { code: "BAD_KEY", message: "invalid sk-ws-H.FAKE.0000.SECRETTOKEN12345" },
        }),
      );
      const errEvt = await waitForEvent(clientEvents, (e) => e.type === "error");
      assert.equal(errEvt.message.includes("sk-ws-"), false);
      assert.ok(errEvt.message.includes("[REDACTED]"));

      // Clean disconnect
      const closedPromise = new Promise<void>((resolve) => clientWs.once("close", () => resolve()));
      clientWs.close();
      await closedPromise;
      await new Promise((r) => setTimeout(r, 80));

      const afterStatus = (await (await fetch(`${server.url}/api/status`)).json()) as any;
      assert.equal(afterStatus.realtime.activeConnections, 0);
    } finally {
      await server.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      for (const f of [tmpAudit, tmpBoard]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  });

  it("Test 6 & 7: auto-primes audio before first image and bridges realtime function calls through HardPermissionGate", async () => {
    const upstreamEvents: Record<string, any>[] = [];
    const mockUpstream = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => mockUpstream.once("listening", resolve));
    const upstreamAddr = mockUpstream.address() as { port: number };
    const upstreamUrl = `ws://127.0.0.1:${upstreamAddr.port}/realtime`;

    let upstreamWs: WebSocket | null = null;
    mockUpstream.on("connection", (ws) => {
      upstreamWs = ws;
      ws.send(JSON.stringify({ type: "session.created", session: { id: "sess_tools_1" } }));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, any>;
        upstreamEvents.push(msg);
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: { id: "sess_tools_1" } }));
        }
      });
    });

    const runnerCalls: Array<{ command: string; args: string[] }> = [];
    const mockRunner = {
      async run(command: string, args: string[] = []) {
        runnerCalls.push({ command, args });
        if (command === "list-windows") {
          return { ok: true, command, data: { windows: [{ id: "w-99", title: "LingxiGateTestTarget" }] } };
        }
        return { ok: true, command, data: { clicked: true, args } };
      },
    };

    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-realtime-tools-audit.jsonl");
    const tmpBoard = path.join(PROJECT_ROOT, "logs", "test-realtime-tools-board.json");
    const server = await createShellServer({
      port: 0,
      runner: mockRunner,
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click"],
      approvalTimeoutMs: 200,
      auditLogPath: tmpAudit,
      boardStorePath: tmpBoard,
      realtimeConfigOverride: {
        model: "qwen3.8-omni-flash-realtime",
        wsUrl: upstreamUrl,
        voice: "Tina",
        apiKey: "local-no-key",
        source: "env",
      },
    });

    let clientWs: WebSocket | undefined;
    try {
      const statusJson = (await (await fetch(`${server.url}/api/status`)).json()) as any;
      assert.deepEqual(statusJson.realtime.tools, [
        "desktop_observe",
        "desktop_act",
        "desktop_batch",
        "desktop_screen_locate",
        "desktop_type_at",
        "desktop_visual_verify",
        "board_list",
        "board_create_task",
        "board_update_task",
      ]);

      clientWs = new WebSocket(`${server.url.replace("http://", "ws://")}/api/duplex/ws?mode=chat`);
      const clientEvents: Record<string, any>[] = [];
      clientWs.on("message", (raw) => clientEvents.push(JSON.parse(raw.toString())));
      await new Promise<void>((resolve, reject) => {
        clientWs!.once("open", resolve);
        clientWs!.once("error", reject);
      });

      await waitForEvent(clientEvents, (e) => e.type === "ready");
      const updateEvt = upstreamEvents.find((e) => e.type === "session.update");
      assert.ok(updateEvt);
      assert.equal(updateEvt.session.tool_choice, "auto");
      const toolNames = (updateEvt.session.tools || []).map((t: any) => t.name);
      assert.deepEqual(toolNames, [
        "desktop_observe",
        "desktop_act",
        "desktop_batch",
        "desktop_screen_locate",
        "desktop_type_at",
        "desktop_visual_verify",
        "board_list",
        "board_create_task",
        "board_update_task",
      ]);

      // Test 6: Send image BEFORE any audio frame -> backend must prime audio first!
      clientWs.send(
        JSON.stringify({
          type: "image",
          data: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
          samples: [10, 20, 30, 40],
          timestampMs: 2000,
        }),
      );
      await waitForEvent(clientEvents, (e) => e.type === "frame_decision");
      const firstAudioIdx = upstreamEvents.findIndex((e) => e.type === "input_audio_buffer.append");
      const firstImageIdx = upstreamEvents.findIndex((e) => e.type === "input_image_buffer.append");
      assert.ok(firstAudioIdx >= 0, "Expected auto-primed input_audio_buffer.append");
      assert.ok(firstImageIdx > firstAudioIdx, "input_image_buffer.append must follow input_audio_buffer.append");
      assert.equal(upstreamEvents[firstImageIdx].image, "/9j/4AAQSkZJRg==");

      // Test 7a: desktop_observe(list-windows) allowed
      upstreamWs!.send(
        JSON.stringify({
          type: "response.done",
          response: {
            status: "completed",
            output: [
              {
                type: "function_call",
                call_id: "call_obs_1",
                name: "desktop_observe",
                arguments: JSON.stringify({ command: "list-windows" }),
              },
            ],
          },
        }),
      );
      await waitForEvent(clientEvents, (e) => e.type === "tool_call_start" && e.callId === "call_obs_1");
      const obsEnd = await waitForEvent(clientEvents, (e) => e.type === "tool_call_end" && e.callId === "call_obs_1");
      assert.equal(obsEnd.blocked, false);
      const obsOut = await waitForEvent(
        upstreamEvents,
        (e) => e.type === "conversation.item.create" && e.item?.call_id === "call_obs_1",
      );
      assert.ok(String(obsOut.item.output).includes("LingxiGateTestTarget"));
      await waitForEvent(upstreamEvents, (e) => e.type === "response.create");

      // Test 7b: whitelisted Tier 1 desktop_act(click) allowed
      upstreamWs!.send(
        JSON.stringify({
          type: "response.done",
          response: {
            status: "completed",
            output: [
              {
                type: "function_call",
                call_id: "call_click_1",
                name: "desktop_act",
                arguments: JSON.stringify({
                  command: "click",
                  args: ["@e1"],
                  targetWindow: "LingxiGateTestTarget",
                  targetRef: "@e1",
                }),
              },
            ],
          },
        }),
      );
      const clickEnd = await waitForEvent(clientEvents, (e) => e.type === "tool_call_end" && e.callId === "call_click_1");
      assert.equal(clickEnd.blocked, false);
      assert.equal(runnerCalls.some((c) => c.command === "click"), true);

      // Test 7c: Tier 2 close-app blocked by HardPermissionGate (approval timeout -> denied)
      upstreamWs!.send(
        JSON.stringify({
          type: "response.done",
          response: {
            status: "completed",
            output: [
              {
                type: "function_call",
                call_id: "call_close_1",
                name: "desktop_act",
                arguments: JSON.stringify({
                  command: "close-app",
                  args: ["LingxiGateTestTarget"],
                  targetWindow: "LingxiGateTestTarget",
                }),
              },
            ],
          },
        }),
      );
      const closeEnd = await waitForEvent(clientEvents, (e) => e.type === "tool_call_end" && e.callId === "call_close_1");
      assert.equal(closeEnd.blocked, true);
      assert.equal(runnerCalls.some((c) => c.command === "close-app"), false);

      clientWs.close();
      await new Promise((r) => setTimeout(r, 80));
    } finally {
      clientWs?.terminate();
      await server.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      for (const f of [tmpAudit, tmpBoard]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  });

  it("Test 8: defaults to silent work mode (text-only, create_response=false) and supports set_mode/execute_command", async () => {
    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-realtime-mode-audit.jsonl");
    const tmpBoard = path.join(PROJECT_ROOT, "logs", "test-realtime-mode-board.json");
    const upstreamEvents: Array<Record<string, any>> = [];
    const clientEvents: Array<Record<string, any>> = [];

    const mockUpstream = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => mockUpstream.once("listening", () => resolve()));
    const upstreamPort = (mockUpstream.address() as { port: number }).port;
    let upstreamWs: WebSocket | null = null;

    mockUpstream.on("connection", (ws) => {
      upstreamWs = ws;
      ws.send(JSON.stringify({ type: "session.created", session: { id: "sess_mode_1" } }));
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, any>;
        upstreamEvents.push(msg);
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: { id: "sess_mode_1" } }));
        }
      });
    });

    const server = await createShellServer({
      port: 0,
      projectRoot: PROJECT_ROOT,
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click"],
      auditLogPath: tmpAudit,
      boardStorePath: tmpBoard,
      realtimeConfigOverride: {
        model: "qwen3.8-omni-flash-realtime",
        apiKey: "sk-ws-test-fake-000000",
        wsUrl: `ws://127.0.0.1:${upstreamPort}/realtime`,
        voice: "Tina",
        source: "env",
      },
    });

    let clientWs: WebSocket | undefined;
    try {
      const wsUrl = `${server.url.replace("http://", "ws://")}/api/duplex/ws`;
      clientWs = new WebSocket(wsUrl);
      clientWs.on("message", (raw) => {
        clientEvents.push(JSON.parse(raw.toString()) as Record<string, any>);
      });

      const ready = await waitForEvent(clientEvents, (e) => e.type === "ready");
      assert.equal(ready.mode, "work");

      const firstUpdate = await waitForEvent(upstreamEvents, (e) => e.type === "session.update");
      assert.deepEqual(firstUpdate.session.modalities, ["text"]);
      assert.equal(firstUpdate.session.turn_detection.create_response, false);

      // speech_started in work mode does NOT emit barge_in
      upstreamWs!.send(JSON.stringify({ type: "input_audio_buffer.speech_started" }));
      await waitForEvent(clientEvents, (e) => e.type === "speech_started");
      assert.equal(clientEvents.some((e) => e.type === "barge_in"), false);

      // execute_command clears audio buffer and enforces text-only response
      clientWs.send(JSON.stringify({ type: "execute_command", text: "打开 QQ" }));
      await waitForEvent(upstreamEvents, (e) => e.type === "input_audio_buffer.clear");
      const execCreate = await waitForEvent(
        upstreamEvents,
        (e) => e.type === "response.create" && Array.isArray(e.response?.modalities),
      );
      assert.deepEqual(execCreate.response.modalities, ["text"]);

      // set_mode -> chat switches to audio + create_response=true
      upstreamEvents.length = 0;
      clientWs.send(JSON.stringify({ type: "set_mode", mode: "chat" }));
      const modeChanged = await waitForEvent(clientEvents, (e) => e.type === "mode_changed");
      assert.equal(modeChanged.mode, "chat");
      const chatUpdate = await waitForEvent(upstreamEvents, (e) => e.type === "session.update");
      assert.deepEqual(chatUpdate.session.modalities, ["text", "audio"]);
      assert.equal(chatUpdate.session.turn_detection.create_response, true);

      clientWs.close();
      await new Promise((r) => setTimeout(r, 80));
    } finally {
      clientWs?.terminate();
      await server.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      for (const f of [tmpAudit, tmpBoard]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  });
});
