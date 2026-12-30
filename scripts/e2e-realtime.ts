import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { loadRealtimeConfig } from "../src/harness/llm-config.ts";
import { createShellServer } from "../src/shell/server.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";

async function main(): Promise<void> {
  const { config, missing, envPath } = loadRealtimeConfig(PROJECT_ROOT);
  if (!config) {
    console.log(
      JSON.stringify({ ok: false, status: "UNCONFIGURED", missing, envPath }, null, 2),
    );
    process.exit(2);
  }

  const tmpAudit = path.join(PROJECT_ROOT, "logs", "e2e-realtime-audit.jsonl");
  const tmpBoard = path.join(PROJECT_ROOT, "logs", "e2e-realtime-board.json");
  const server = await createShellServer({
    port: 0,
    auditLogPath: tmpAudit,
    boardStorePath: tmpBoard,
  });

  const wsUrl = `${server.url.replace("http://", "ws://")}/api/duplex/ws`;
  const ws = new WebSocket(wsUrl);
  let transcript = "";
  let audioBytes = 0;
  let audioChunks = 0;
  let readyEvt: Record<string, any> | null = null;
  let doneEvt: Record<string, any> | null = null;
  let interruptEvt: Record<string, any> | null = null;
  let errorEvt: Record<string, any> | null = null;
  let phase = 1;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out in e2e:realtime")), 25_000);

      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, any>;
        if (msg.type === "error") {
          errorEvt = msg;
          clearTimeout(timer);
          resolve();
          return;
        }
        if (msg.type === "ready") {
          readyEvt = msg;
          // Send a 40ms silent 16 kHz PCM16 chunk + short Chinese prompt
          ws.send(Buffer.alloc(1280, 0), { binary: true });
          ws.send(JSON.stringify({ type: "text", text: "你好，请用五个字左右回复我。" }));
        } else if (phase === 1 && msg.type === "assistant_transcript_delta") {
          transcript += String(msg.delta ?? "");
        } else if (phase === 1 && msg.type === "audio_delta") {
          audioChunks += 1;
          audioBytes += Buffer.from(String(msg.audio ?? ""), "base64").length;
        } else if (phase === 1 && msg.type === "response_done") {
          doneEvt = msg;
          phase = 2;
          // Trigger a second turn and barge-in immediately to test live interrupt
          ws.send(JSON.stringify({ type: "text", text: "请从一数到十。" }));
          setTimeout(() => {
            ws.send(JSON.stringify({ type: "interrupt", reason: "e2e_barge_in" }));
          }, 400);
        } else if (phase === 2 && msg.type === "interrupt") {
          interruptEvt = msg;
          clearTimeout(timer);
          resolve();
        }
      });

      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    assert.equal(errorEvt, null, `Realtime error: ${JSON.stringify(errorEvt)}`);
    assert.ok(readyEvt, "Expected ready event");
    assert.equal(readyEvt.model, config.model);
    assert.ok(doneEvt, "Expected response_done event");
    assert.ok(audioBytes > 4000, `Expected real PCM24 audio bytes > 4000, got ${audioBytes}`);
    assert.ok(transcript.trim().length > 0, "Expected non-empty assistant transcript");
    assert.ok(interruptEvt, "Expected live interrupt acknowledgement");
    assert.ok(interruptEvt.generation > readyEvt.generation, "Expected generation bump on interrupt");

    console.log(
      JSON.stringify(
        {
          ok: true,
          status: "LIVE_REALTIME_VERIFIED",
          model: readyEvt.model,
          voice: readyEvt.voice,
          inputSampleRate: readyEvt.inputSampleRate,
          outputSampleRate: readyEvt.outputSampleRate,
          transcript: transcript.trim(),
          audioChunks,
          audioBytes,
          responseStatus: doneEvt.status,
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
    ws.close();
    await new Promise((r) => setTimeout(r, 120));
    await server.close();
    for (const f of [tmpAudit, tmpBoard]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
