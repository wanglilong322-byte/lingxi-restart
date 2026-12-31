import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { after, describe, it } from "node:test";
import {
  annotateCrosshairOnPng,
  mapNormalizedToScreenCoords,
  parsePngDimensions,
  VisualGroundingSession,
} from "../src/desktop/visual-grounding.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunOptions, DesktopRunner } from "../src/gate/types.ts";
import {
  createConfiguredModelRuntime,
  loadRealtimeConfig,
  type LlmConfig,
} from "../src/harness/llm-config.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";

const TEST_AUDIT_LOG = "F:\\新灵犀-新起跑\\logs\\test-visual-audit.jsonl";

after(() => {
  if (fs.existsSync(TEST_AUDIT_LOG)) {
    fs.unlinkSync(TEST_AUDIT_LOG);
  }
});

function makeSolidRgbPng(width: number, height: number, r: number, g: number, b: number): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, "ascii");
    const l = Buffer.alloc(4);
    l.writeUInt32BE(data.length, 0);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([l, t, data, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const stride = width * 3;
  const rows = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const base = y * (1 + stride);
    rows[base] = 0;
    for (let x = 0; x < width; x += 1) {
      rows[base + 1 + x * 3] = r;
      rows[base + 1 + x * 3 + 1] = g;
      rows[base + 1 + x * 3 + 2] = b;
    }
  }
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("Visual grounding, red crosshair, Magpie config & gated visual tools", () => {
  it("Test 1: mapNormalizedToScreenCoords handles corners, center, clamping, and window offsets", () => {
    const bounds = { x: 100, y: 50, width: 1001, height: 501 };
    assert.deepEqual(mapNormalizedToScreenCoords(0, 0, bounds), { x: 100, y: 50 });
    assert.deepEqual(mapNormalizedToScreenCoords(1000, 1000, bounds), { x: 1100, y: 550 });
    assert.deepEqual(mapNormalizedToScreenCoords(500, 500, bounds), { x: 600, y: 300 });
    assert.deepEqual(mapNormalizedToScreenCoords(-200, 2000, bounds), { x: 100, y: 550 });
  });

  it("Test 2: annotateCrosshairOnPng preserves dimensions and draws red crosshair pixels at center", () => {
    const src = makeSolidRgbPng(80, 60, 240, 240, 240);
    const out = annotateCrosshairOnPng(src, 40, 30);
    const dims = parsePngDimensions(out);
    assert.ok(dims);
    assert.equal(dims.width, 80);
    assert.equal(dims.height, 60);
    assert.equal(dims.colorType, 2);

    // Inflate IDAT to verify center pixel became red (255, 36, 36)
    const idatStart = 8 + 12 + 13; // sig + IHDR chunk (len+type+13+crc)
    const idatLen = out.readUInt32BE(idatStart);
    const idatData = out.subarray(idatStart + 8, idatStart + 8 + idatLen);
    const rows = zlib.inflateSync(idatData);
    const stride = 80 * 3;
    const off = 30 * (1 + stride) + 1 + 40 * 3;
    assert.equal(rows[off], 255);
    assert.equal(rows[off + 1], 36);
    assert.equal(rows[off + 2], 36);
  });

  it("Test 3: desktop_screen_locate, desktop_type_at, and desktop_visual_verify run through HardPermissionGate with UTF-8 stdin and --headed", async () => {
    const pngB64 = makeSolidRgbPng(100, 100, 255, 255, 255).toString("base64");
    const calls: Array<{ command: string; args: string[]; stdin?: string }> = [];
    const mockRunner: DesktopRunner = {
      async run(command: string, args: string[] = [], opts?: DesktopRunOptions): Promise<DesktopEnvelope> {
        calls.push({ command, args: [...args], ...(opts?.stdin ? { stdin: opts.stdin } : {}) });
        if (command === "screenshot") {
          return { ok: true, command, data: { data: pngB64, width: 100, height: 100, scale_factor: 1 } };
        }
        if (command === "list-displays") {
          return {
            ok: true,
            command,
            data: [{ id: "monitor-1", is_primary: true, bounds: { x: 0, y: 0, width: 1000, height: 800 } }],
          };
        }
        return { ok: true, command, data: { ok: true } };
      },
    };

    const mockServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          max_tokens?: number;
          messages: Array<{ content: Array<{ text?: string }> }>;
        };
        assert.ok((body.max_tokens ?? 0) >= 2048, "max_tokens must be >= 2048 for reasoning models");
        const prompt = body.messages[0]?.content?.[0]?.text ?? "";
        const content = prompt.includes("核验员")
          ? JSON.stringify({ verified: true, observed: "底部聊天输入框出现测试文本", warning: "" })
          : JSON.stringify({ found: true, x: 500, y: 800, confidence: "high", description: "底部聊天输入框" });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content } }] }));
      });
    });
    await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", () => resolve()));
    const addr = mockServer.address() as { port: number };

    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "workbuddy/hy4.1-flash",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };

    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click", "type"],
      fullDesktopControl: true,
      auditLogPath: TEST_AUDIT_LOG,
    });
    const visualSession = new VisualGroundingSession();
    const harness = await createLingxiHarness({
      gate,
      runner: mockRunner,
      getLlmConfig: () => llmConfig,
      visualSession,
    });

    try {
      const locateRaw = (await harness.invokeTool("desktop_screen_locate", {
        target: "QQ底部聊天消息输入框",
        targetWindow: "QQ",
      })) as { content: Array<{ text: string }> };
      const located = JSON.parse(locateRaw.content[0].text) as {
        ok: boolean;
        found: boolean;
        x: number;
        y: number;
      };
      assert.equal(located.ok, true);
      assert.equal(located.found, true);
      assert.equal(located.x, 500);
      assert.equal(located.y, 639);

      const typeRaw = (await harness.invokeTool("desktop_type_at", {
        x: located.x,
        y: located.y,
        text: "这是一条测试",
        targetWindow: "QQ",
        pressEnter: false,
      })) as { content: Array<{ text: string }> };
      const typed = JSON.parse(typeRaw.content[0].text) as { ok: boolean; pasted: boolean; enterPressed: boolean };
      assert.equal(typed.ok, true);
      assert.equal(typed.pasted, true);
      assert.equal(typed.enterPressed, false);

      const clipCall = calls.find((c) => c.command === "clipboard-set");
      assert.ok(clipCall, "clipboard-set should have been called");
      assert.ok(clipCall.args.includes("--headed"), "clipboard-set must include --headed");
      assert.ok(clipCall.args.includes("--stdin"), "clipboard-set must use --stdin");
      assert.equal(clipCall.stdin, "这是一条测试");

      // Secret redline must still be blocked unconditionally even under fullDesktopControl
      const secretRaw = (await harness.invokeTool("desktop_type_at", {
        x: 500,
        y: 639,
        text: "sk-1234567890abcdefghijklmnop",
        targetWindow: "QQ",
      })) as { details?: { blocked?: boolean } };
      assert.equal(secretRaw.details?.blocked, true);

      // Verify after click records red crosshair automatically
      const verifyRaw = (await harness.invokeTool("desktop_visual_verify", {
        expectation: "底部聊天输入框出现这是一条测试",
        targetWindow: "QQ",
      })) as { content: Array<{ text: string }> };
      const verified = JSON.parse(verifyRaw.content[0].text) as {
        ok: boolean;
        verified: boolean;
        usedCrosshair: boolean;
      };
      assert.equal(verified.ok, true);
      assert.equal(verified.verified, true);
      assert.equal(verified.usedCrosshair, true);

      // desktop_batch runs sequential steps in 1 call, passes targetWindow for auto-focus, and still blocks secrets
      const batchRaw = (await harness.invokeTool("desktop_batch", {
        steps: [
          { command: "launch", args: ["记事本"] },
          { command: "wait", waitMs: 20 },
          { command: "press", args: ["ctrl+a"], targetWindow: "无标题 - 记事本" },
        ],
      })) as { content: Array<{ text: string }> };
      const batchOut = JSON.parse(batchRaw.content[0].text) as {
        ok: boolean;
        completedSteps: number;
        totalSteps: number;
      };
      assert.equal(batchOut.ok, true);
      assert.equal(batchOut.completedSteps, 3);
      assert.equal(batchOut.totalSteps, 3);

      const batchBlockedRaw = (await harness.invokeTool("desktop_batch", {
        steps: [
          { command: "type", args: ["@e1"], text: "sk-1234567890abcdefghijklmnop", targetWindow: "记事本" },
          { command: "list-windows" },
        ],
      })) as { content: Array<{ text: string }> };
      const batchBlocked = JSON.parse(batchBlockedRaw.content[0].text) as {
        ok: boolean;
        blocked: boolean;
        completedSteps: number;
      };
      assert.equal(batchBlocked.ok, false);
      assert.equal(batchBlocked.blocked, true);
      assert.equal(batchBlocked.completedSteps, 1);
    } finally {
      await harness.dispose();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it("Test 4: llm-config enables image input for Magpie localhost and disables realtime via LINGXI_REALTIME_ENABLED=0", async () => {
    const tmpEnv = path.join("F:\\新灵犀-新起跑", "logs", "test-magpie.env");
    fs.mkdirSync(path.dirname(tmpEnv), { recursive: true });
    fs.writeFileSync(
      tmpEnv,
      [
        "LINGXI_LLM_BASE_URL=http://127.0.0.1:3425/v1",
        "LINGXI_LLM_MODEL=workbuddy/hy4.1-flash",
        "LINGXI_REALTIME_ENABLED=0",
      ].join("\n"),
      "utf8",
    );
    try {
      const rt = loadRealtimeConfig("F:\\新灵犀-新起跑", tmpEnv, {});
      assert.equal(rt.config, null);
      assert.ok(rt.missing.includes("LINGXI_REALTIME_DISABLED"));

      const { modelRuntime, model } = await createConfiguredModelRuntime(
        {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:3425/v1",
          model: "workbuddy/hy4.1-flash",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        path.join("F:\\新灵犀-新起跑", ".pi-runtime"),
      );
      try {
        assert.deepEqual(model.input, ["text", "image"]);
        assert.ok(model.maxTokens >= 2048);
        assert.equal(model.reasoning, true);
        assert.equal((model as { compat?: { thinkingFormat?: string } }).compat?.thinkingFormat, "qwen");
      } finally {
        await modelRuntime.dispose();
      }
    } finally {
      if (fs.existsSync(tmpEnv)) fs.unlinkSync(tmpEnv);
    }
  });
});
