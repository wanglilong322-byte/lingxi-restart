import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import WebSocket from "ws";
import {
  cleanSenseVoiceText,
  getLocalAsrStatus,
  parseWavPcm16,
  pcm16ToFloat32,
} from "../src/duplex/local-asr.ts";
import { createShellServer } from "../src/shell/server.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";

function synthesizeChineseWav(outPath: string, text: string): void {
  const escapedPath = outPath.replace(/'/g, "''");
  const escapedText = text.replace(/'/g, "''");
  const psScript = [
    "Add-Type -AssemblyName System.Speech;",
    "$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer;",
    "$zh = $synth.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh*' } | Select-Object -First 1;",
    "if ($zh) { $synth.SelectVoice($zh.VoiceInfo.Name) };",
    "$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono);",
    `$synth.SetOutputToWaveFile('${escapedPath}', $fmt);`,
    `$synth.Speak('${escapedText}');`,
    "$synth.Dispose();",
  ].join(" ");
  execFileSync("powershell.exe", ["-NoProfile", "-Command", psScript], { windowsHide: true });
}

describe("Local offline SenseVoice-Small + Silero VAD ASR", () => {
  it("Test 1: pcm16ToFloat32 and cleanSenseVoiceText strip metadata tags accurately", () => {
    const pcm = Buffer.alloc(6);
    pcm.writeInt16LE(0, 0);
    pcm.writeInt16LE(16384, 2);
    pcm.writeInt16LE(-32768, 4);
    const f32 = pcm16ToFloat32(pcm);
    assert.equal(f32.length, 3);
    assert.equal(f32[0], 0);
    assert.ok(Math.abs(f32[1] - 0.5) < 0.001);
    assert.equal(f32[2], -1);

    assert.equal(
      cleanSenseVoiceText("<|zh|><|NEUTRAL|><|Speech|><|withitn|> 打开桌面记事本。 "),
      "打开桌面记事本。",
    );
  });

  it("Test 2: physically isolated models exist inside project models/ directory", () => {
    const status = getLocalAsrStatus(path.join(PROJECT_ROOT, "models"));
    assert.equal(status.available, true, `missing: ${status.missing.join(", ")}`);
    assert.equal(status.engine, "sensevoice-small-int8");
    assert.equal(status.vad, true);
  });

  it("Test 3: POST /api/asr/transcribe and WS /api/asr/ws transcribe real Chinese speech offline", async () => {
    const tmpWav = path.join(PROJECT_ROOT, "logs", "test-asr-zh.wav");
    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-asr-audit.jsonl");
    const tmpBoard = path.join(PROJECT_ROOT, "logs", "test-asr-board.json");
    fs.mkdirSync(path.dirname(tmpWav), { recursive: true });
    synthesizeChineseWav(tmpWav, "打开桌面记事本");
    const wavBuf = fs.readFileSync(tmpWav);

    const server = await createShellServer({
      port: 0,
      projectRoot: PROJECT_ROOT,
      auditLogPath: tmpAudit,
      boardStorePath: tmpBoard,
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click"],
    });

    let ws: WebSocket | undefined;
    try {
      const statusJson = (await (await fetch(`${server.url}/api/status`)).json()) as any;
      assert.equal(statusJson.localAsr.available, true);
      assert.equal(statusJson.localAsr.engine, "sensevoice-small-int8");
      assert.equal(statusJson.localAsr.vad, true);

      // (a) HTTP transcribe
      const httpRes = await fetch(`${server.url}/api/asr/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wavBase64: wavBuf.toString("base64") }),
      });
      const httpJson = (await httpRes.json()) as { ok: boolean; text: string; elapsedMs: number };
      assert.equal(httpJson.ok, true);
      assert.ok(httpJson.text.length > 0, "expected non-empty Chinese transcript from HTTP");
      assert.ok(httpJson.elapsedMs < 3000, `expected fast CPU decode, got ${httpJson.elapsedMs}ms`);

      // (b) Streaming WS /api/asr/ws (40ms Int16 PCM chunks + trailing silence + commit)
      ws = new WebSocket(`${server.url.replace("http://", "ws://")}/api/asr/ws`);
      const events: Array<Record<string, any>> = [];
      ws.on("message", (raw) => {
        events.push(JSON.parse(raw.toString()) as Record<string, any>);
      });

      const waitFor = (pred: (ev: Record<string, any>) => boolean, timeoutMs = 6000) =>
        new Promise<Record<string, any>>((resolve, reject) => {
          const started = Date.now();
          const tick = () => {
            const hit = events.find(pred);
            if (hit) {
              resolve(hit);
              return;
            }
            if (Date.now() - started > timeoutMs) {
              reject(new Error(`Timeout waiting for WS ASR event; seen=${JSON.stringify(events)}`));
              return;
            }
            setTimeout(tick, 20);
          };
          tick();
        });

      await waitFor((e) => e.type === "ready");
      const { samples } = parseWavPcm16(wavBuf);
      const pcmAll = Buffer.alloc(samples.length * 2);
      for (let i = 0; i < samples.length; i += 1) {
        pcmAll.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
      }
      const chunkBytes = 640 * 2; // 40ms @ 16kHz
      for (let off = 0; off < pcmAll.length; off += chunkBytes) {
        ws.send(pcmAll.subarray(off, Math.min(pcmAll.length, off + chunkBytes)));
      }
      // Send 0.9s trailing silence so Silero VAD naturally ends the utterance
      const silence = Buffer.alloc(Math.round(16000 * 0.9) * 2);
      ws.send(silence);
      ws.send(JSON.stringify({ type: "commit" }));

      const finalEvt = await waitFor((e) => e.type === "user_transcript" && e.isFinal === true);
      assert.ok(String(finalEvt.text).length > 0, "expected non-empty final transcript from WS");
    } finally {
      ws?.terminate();
      await server.close();
      for (const f of [tmpWav, tmpAudit, tmpBoard]) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }
    }
  });
});
