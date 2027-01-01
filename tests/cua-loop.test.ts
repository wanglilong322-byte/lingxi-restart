import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { after, describe, it } from "node:test";
import {
  computeWindowCaptureBounds,
  mapImagePixelToScreenCoords,
  mapNormalizedToScreenCoords,
  runCuaDesktopLoop,
  shouldRouteToCuaLoop,
} from "../src/desktop/cua-loop.ts";
import { PersistentJpegWorker } from "../src/desktop/jpeg-worker.ts";
import { CuaMacroCache } from "../src/desktop/macro-cache.ts";
import { SpeculationGate } from "../src/desktop/speculation-gate.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner } from "../src/gate/types.ts";
import type { LlmConfig } from "../src/harness/llm-config.ts";
import { createShellServer } from "../src/shell/server.ts";

const TEST_AUDIT_LOG = "F:\\新灵犀-新起跑\\logs\\test-cua-loop-audit.jsonl";

function makeTinyPng(width = 64, height = 64): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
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
  ihdr[9] = 2;
  const rows = Buffer.alloc(height * (1 + width * 3));
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function makeGate(confirmHandler?: () => Promise<boolean> | boolean): HardPermissionGate {
  fs.mkdirSync(path.dirname(TEST_AUDIT_LOG), { recursive: true });
  return new HardPermissionGate({
    allowedApps: [],
    allowedWindows: [],
    allowedTier1Actions: ["click", "mouse-click", "double-click", "clipboard-set", "press", "launch", "focus-window"],
    fullDesktopControl: true,
    auditLogPath: TEST_AUDIT_LOG,
    ...(confirmHandler ? { confirmHandler } : {}),
  });
}

after(() => {
  fs.rmSync(TEST_AUDIT_LOG, { force: true });
});

describe("Single-hop CUA desktop loop", () => {
  it("shouldRouteToCuaLoop routes desktop tasks to CUA and keeps orchestration/chat on Pi", () => {
    assert.equal(shouldRouteToCuaLoop("打开记事本在里面输入你好"), true);
    assert.equal(shouldRouteToCuaLoop("点击QQ底部聊天框发一条测试"), true);
    assert.equal(shouldRouteToCuaLoop("帮我双击桌面上的文件图标"), true);
    assert.equal(shouldRouteToCuaLoop("截图看看当前屏幕有什么"), true);

    assert.equal(shouldRouteToCuaLoop("让 Codex 去修复这个测试"), false);
    assert.equal(shouldRouteToCuaLoop("派给 Antigravity 审查一下"), false);
    assert.equal(shouldRouteToCuaLoop("查看看板任务列表"), false);
    assert.equal(shouldRouteToCuaLoop("记住我喜欢深色皮肤"), false);
    assert.equal(shouldRouteToCuaLoop("上海外滩有哪些著名建筑？"), false);
    assert.equal(shouldRouteToCuaLoop(""), false);

    // Spoken-intent normalization before routing
    assert.equal(shouldRouteToCuaLoop("嗯，我讲不清楚，帮我发给PPT里的我的手机"), true);
    assert.equal(shouldRouteToCuaLoop("那个让口袋子去修复这个测试"), false);
    assert.equal(shouldRouteToCuaLoop("让反中立帮我审查一下"), false);
    assert.equal(shouldRouteToCuaLoop("记住把马斯02当成MUSE-02"), false);
    assert.equal(shouldRouteToCuaLoop("帮我把这份PPT大纲整理一下"), false);
  });

  it("mapNormalizedToScreenCoords clamps corners, center, and window offsets", () => {
    const bounds = { x: 100, y: 50, width: 1001, height: 501 };
    assert.deepEqual(mapNormalizedToScreenCoords(0, 0, bounds), { x: 100, y: 50 });
    assert.deepEqual(mapNormalizedToScreenCoords(1000, 1000, bounds), { x: 1100, y: 550 });
    assert.deepEqual(mapNormalizedToScreenCoords(500, 500, bounds), { x: 600, y: 300 });
    assert.deepEqual(mapNormalizedToScreenCoords(-200, 2000, bounds), { x: 100, y: 550 });
  });

  it("mapImagePixelToScreenCoords maps real image pixels to screen bounds (QQ 1049x772 & scaled 1280x720)", () => {
    const qqBounds = { x: 791, y: 147, width: 1049, height: 772 };
    const qqMapped = mapImagePixelToScreenCoords(650, 650, 1049, 772, qqBounds);
    assert.deepEqual(qqMapped, { x: 1441, y: 797 });
    const fullBounds = { x: 0, y: 0, width: 1920, height: 1080 };
    assert.deepEqual(mapImagePixelToScreenCoords(640, 360, 1280, 720, fullBounds), { x: 960, y: 540 });
    assert.deepEqual(mapImagePixelToScreenCoords(0, 0, 1280, 720, fullBounds), { x: 0, y: 0 });
    assert.deepEqual(mapImagePixelToScreenCoords(1279, 719, 1280, 720, fullBounds), { x: 1919, y: 1079 });
  });

  it("runs launch -> click -> double_click -> type(enter) -> key -> wait -> done and accumulates tokens", async () => {
    const scriptedActions = [
      { action: "launch", app: "notepad", reason: "open notepad" },
      { action: "click", x: 500, y: 500, reason: "focus canvas" },
      { action: "double_click", x: 250, y: 250, reason: "select word" },
      { action: "type", x: 500, y: 500, text: "灵犀单跳测试", enter: true, reason: "paste text" },
      { action: "key", key: "ctrl+a", reason: "select all" },
      { action: "wait", ms: 120, reason: "brief settle" },
      { action: "done", summary: "已在记事本完成输入。" },
    ];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      const payload = scriptedActions[turn++] ?? { action: "done", summary: "done" };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(payload) } }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-cua",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };

    const calls: Array<{ command: string; args: string[] }> = [];
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const runner: DesktopRunner = {
      async run(command, args = []): Promise<DesktopEnvelope> {
        calls.push({ command, args });
        if (command === "screenshot") {
          return { ok: true, command, data: { data: tinyPngB64, width: 64, height: 64 } };
        }
        if (command === "list-displays") {
          return {
            ok: true,
            command,
            data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } }],
          };
        }
        if (command === "list-windows") {
          return { ok: true, command, data: [] };
        }
        return { ok: true, command, receipt: { command, delivered: true, durationMs: 5, completedAt: new Date().toISOString() } };
      },
    };

    try {
      const result = await runCuaDesktopLoop("打开记事本输入灵犀单跳测试", {
        gate: makeGate(),
        runner,
        llmConfig,
        compressJpeg: false,
        coordSpace: "norm1000",
      });

      assert.equal(result.ok, true);
      assert.equal(result.assistantText, "已在记事本完成输入。");
      assert.equal(result.steps.length, 7);
      assert.deepEqual(result.usage, { input: 700, output: 140, total: 840 });

      assert.ok(calls.some((c) => c.command === "launch" && c.args.includes("notepad")));
      assert.ok(calls.some((c) => c.command === "mouse-click" && c.args.includes("--xy") && c.args.includes("500,500")));
      assert.ok(
        calls.some(
          (c) =>
            c.command === "mouse-click" &&
            c.args.includes("250,250") &&
            c.args.includes("--count") &&
            c.args.includes("2"),
        ),
        "double_click with coordinates must compile to mouse-click --xy x,y --count 2",
      );
      assert.ok(calls.some((c) => c.command === "clipboard-set" && c.args.includes("--stdin")));
      assert.ok(calls.some((c) => c.command === "press" && c.args.includes("ctrl+v")));
      assert.ok(calls.some((c) => c.command === "press" && c.args.includes("return")));
      assert.ok(calls.some((c) => c.command === "press" && c.args.includes("ctrl+a")));
      assert.equal(calls.some((c) => c.command === "wait"), false, "wait must stay local and never call runner");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("stops immediately when HardPermissionGate blocks high-risk Delete key", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"key","key":"Delete","reason":"del"}' } }] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const actedCommands: string[] = [];
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays" || command === "list-windows") return { ok: true, command, data: [] };
        actedCommands.push(command);
        return { ok: true, command };
      },
    };
    try {
      const res = await runCuaDesktopLoop("删除文件", {
        gate: makeGate(() => false),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-cua",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(res.ok, false);
      assert.equal(res.blocked, true);
      assert.equal(actedCommands.length, 0);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("aborts immediately during VLM fetch with zero trailing runner calls", async () => {
    let vlmHit = false;
    const server = http.createServer((_req, res) => {
      vlmHit = true;
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"click","x":100,"y":100}' } }] }));
      }, 4000);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const actedCommands: string[] = [];
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays" || command === "list-windows") return { ok: true, command, data: [] };
        actedCommands.push(command);
        return { ok: true, command };
      },
    };
    const ac = new AbortController();
    const t0 = Date.now();
    setTimeout(() => ac.abort(), 80);
    try {
      const res = await runCuaDesktopLoop("点击屏幕", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-cua",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        signal: ac.signal,
        compressJpeg: false,
      });
      assert.equal(vlmHit, true);
      assert.equal(res.ok, false);
      assert.equal(res.aborted, true);
      assert.equal(actedCommands.length, 0);
      assert.ok(Date.now() - t0 < 1500, `Expected abort in <1500ms, got ${Date.now() - t0}ms`);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("circuit-breaks on 3rd repeated click near same coordinates", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"click","x":500,"y":500}' } }] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    let clicks = 0;
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays") return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } }] };
        if (command === "mouse-click") clicks += 1;
        return { ok: true, command };
      },
    };
    try {
      const res = await runCuaDesktopLoop("点击同一个按钮", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-cua",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        maxSteps: 6,
        compressJpeg: false,
        coordSpace: "norm1000",
      });
      assert.equal(res.ok, false);
      assert.equal(res.circuitBroken, true);
      assert.equal(res.error, "REPEATED_CLICK_BLOCKED");
      assert.equal(clicks, 2);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("blocks protected paths and secret literals BEFORE any screenshot or launch", async () => {
    let calls = 0;
    const runner: DesktopRunner = {
      async run(command) {
        calls += 1;
        return { ok: true, command };
      },
    };
    const fakeCfg: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:1/v1",
      model: "mock-cua",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };
    const res1 = await runCuaDesktopLoop("读取 F:\\新灵犀开发\\源码 的文件", {
      gate: makeGate(),
      runner,
      llmConfig: fakeCfg,
      compressJpeg: false,
    });
    assert.equal(res1.ok, false);
    assert.equal(res1.blocked, true);
    assert.equal(calls, 0);

    const res2 = await runCuaDesktopLoop("把 sk-1234567890abcdefghijklmnop 发到QQ", {
      gate: makeGate(),
      runner,
      llmConfig: fakeCfg,
      compressJpeg: false,
    });
    assert.equal(res2.ok, false);
    assert.equal(res2.blocked, true);
    assert.equal(calls, 0);
  });

  it("supports anthropic-messages and google-generative-ai protocols cleanly", async () => {
    let anthropicHeaderOk = false;
    let anthropicPathOk = false;
    let anthropicBodyOk = false;
    let anthropicMaxTokens = 0;
    let geminiHeaderOk = false;
    let geminiPathOk = false;
    let geminiBodyOk = false;
    let geminiMaxOutputTokens = 0;

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, any>;
        if (req.url === "/v1/messages") {
          anthropicPathOk = true;
          anthropicMaxTokens = Number(body.max_tokens ?? 0);
          anthropicHeaderOk =
            req.headers["x-api-key"] === "ant-test-key" &&
            req.headers["anthropic-version"] === "2023-06-01";
          const content = body.messages?.[0]?.content ?? [];
          anthropicBodyOk = content.some((p: any) => p.type === "image" && p.source?.type === "base64");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              stop_reason: "end_turn",
              content: [{ type: "text", text: '{"action":"done","summary":"anthropic ok"}' }],
              usage: { input_tokens: 111, output_tokens: 22 },
            }),
          );
          return;
        }
        if (req.url?.includes("/models/gemini-2.5-flash:generateContent")) {
          geminiPathOk = true;
          geminiMaxOutputTokens = Number(body.generationConfig?.maxOutputTokens ?? 0);
          geminiHeaderOk = req.headers["x-goog-api-key"] === "gem-test-key";
          const parts = body.contents?.[0]?.parts ?? [];
          geminiBodyOk = parts.some((p: any) => Boolean(p.inlineData?.data));
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              candidates: [
                {
                  finishReason: "STOP",
                  content: { parts: [{ text: '{"action":"done","summary":"gemini ok"}' }] },
                },
              ],
              usageMetadata: { promptTokenCount: 222, candidatesTokenCount: 33, totalTokenCount: 255 },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end("not found");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays") return { ok: true, command, data: [] };
        return { ok: true, command };
      },
    };
    try {
      const antRes = await runCuaDesktopLoop("打开记事本", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "anthropic-compatible",
          api: "anthropic-messages",
          baseUrl: `http://127.0.0.1:${addr.port}`,
          model: "claude-sonnet-4-5",
          apiKey: "ant-test-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(antRes.ok, true);
      assert.equal(antRes.assistantText, "anthropic ok");
      assert.deepEqual(antRes.usage, { input: 111, output: 22, total: 133 });
      assert.equal(anthropicPathOk, true);
      assert.equal(anthropicHeaderOk, true);
      assert.equal(anthropicBodyOk, true);
      assert.equal(anthropicMaxTokens, 4096);

      const gemRes = await runCuaDesktopLoop("打开记事本", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "google-compatible",
          api: "google-generative-ai",
          baseUrl: `http://127.0.0.1:${addr.port}/v1beta`,
          model: "gemini-2.5-flash",
          apiKey: "gem-test-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(gemRes.ok, true);
      assert.equal(gemRes.assistantText, "gemini ok");
      assert.deepEqual(gemRes.usage, { input: 222, output: 33, total: 255 });
      assert.equal(geminiPathOk, true);
      assert.equal(geminiHeaderOk, true);
      assert.equal(geminiBodyOk, true);
      assert.equal(geminiMaxOutputTokens, 4096);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("surfaces VLM_TRUNCATED_LENGTH on Anthropic stop_reason=max_tokens and Gemini finishReason=MAX_TOKENS", async () => {
    const tinyPngB64 = makeTinyPng(320, 240).toString("base64");
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        if (req.url === "/v1/messages") {
          res.end(
            JSON.stringify({
              stop_reason: "max_tokens",
              content: [{ type: "text", text: "" }],
              usage: { input_tokens: 100, output_tokens: 4096 },
            }),
          );
          return;
        }
        if (req.url?.includes(":generateContent")) {
          res.end(
            JSON.stringify({
              candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "" }] } }],
              usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 4096, totalTokenCount: 4196 },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const runner: DesktopRunner = {
      async run(command): Promise<DesktopEnvelope> {
        if (command === "list-windows") return { ok: true, command, data: [] };
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64, width: 320, height: 240 } };
        if (command === "list-displays") return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] };
        return { ok: true, command, data: {} };
      },
    };
    try {
      const antRes = await runCuaDesktopLoop("截图看看当前屏幕", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "anthropic-compatible",
          api: "anthropic-messages",
          baseUrl: `http://127.0.0.1:${addr.port}`,
          model: "claude-sonnet-4-5",
          apiKey: "ant-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(antRes.ok, false);
      assert.ok(antRes.error?.startsWith("VLM_TRUNCATED_LENGTH"), `unexpected anthropic error: ${antRes.error}`);
      assert.equal(antRes.steps[0]?.error, "VLM_TRUNCATED_LENGTH");
      assert.equal(antRes.steps[0]?.finishReason, "max_tokens");

      const gemRes = await runCuaDesktopLoop("截图看看当前屏幕", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "google-compatible",
          api: "google-generative-ai",
          baseUrl: `http://127.0.0.1:${addr.port}/v1beta`,
          model: "gemini-2.5-flash",
          apiKey: "gem-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(gemRes.ok, false);
      assert.ok(gemRes.error?.startsWith("VLM_TRUNCATED_LENGTH"), `unexpected gemini error: ${gemRes.error}`);
      assert.equal(gemRes.steps[0]?.error, "VLM_TRUNCATED_LENGTH");
      assert.equal(gemRes.steps[0]?.finishReason, "MAX_TOKENS");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("retries on single VLM timeout without treating it as user abort", async () => {
    let calls = 0;
    const server = http.createServer((_req, res) => {
      calls += 1;
      if (calls === 1) {
        // Delay past vlmTimeoutMs (120ms) to simulate an upstream timeout
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"done","summary":"late"}' } }] }));
          }
        }, 400);
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"done","summary":"recovered after timeout"}' } }] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays") return { ok: true, command, data: [] };
        return { ok: true, command };
      },
    };
    try {
      const res = await runCuaDesktopLoop("截图看看当前屏幕有什么", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-cua",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        vlmTimeoutMs: 120,
        compressJpeg: false,
      });
      assert.equal(res.ok, true);
      assert.equal(res.aborted, undefined);
      assert.equal(res.assistantText, "recovered after timeout");
      assert.equal(res.steps[0]?.error, "VLM_TIMEOUT");
      assert.equal(calls, 2);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("auto-focuses an already-running minimized mentioned app before screenshot #1", async () => {
    const order: string[] = [];
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"done","summary":"focused qq"}' } }] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const runner: DesktopRunner = {
      async run(command) {
        order.push(command);
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: [{ id: "w-qq-9", title: "QQ", app_name: "QQ.exe", is_focused: false, minimized: true }],
          };
        }
        if (command === "focus-window") {
          return { ok: true, command, receipt: { command, delivered: true, durationMs: 10, completedAt: new Date().toISOString() } };
        }
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays") return { ok: true, command, data: [] };
        return { ok: true, command };
      },
    };
    try {
      const res = await runCuaDesktopLoop("打开QQ找我的手机", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-cua",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(res.ok, true);
      assert.deepEqual(order.slice(0, 2), ["list-windows", "focus-window"]);
      assert.ok(order.includes("screenshot"), "must take screenshot after prefocus");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("sends max_tokens=4096 and pre-send confirmation / anti-hallucination prompt on openai-completions", async () => {
    let seenMaxTokens: number | undefined;
    let seenPrompt = "";
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          max_tokens?: number;
          messages?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
        };
        seenMaxTokens = body.max_tokens;
        seenPrompt = String(body.messages?.[0]?.content?.find((p) => p.type === "text")?.text ?? "");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"done","summary":"ok"}' } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
        if (command === "list-displays") return { ok: true, command, data: [] };
        return { ok: true, command };
      },
    };
    try {
      const res = await runCuaDesktopLoop("截图看看", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "gpt-6.2-sol",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
      });
      assert.equal(res.ok, true);
      assert.equal(seenMaxTokens, 4096);
      assert.ok(seenPrompt.includes("enter:false"));
      assert.ok(seenPrompt.includes("严禁幻觉报done"));
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("Stage B: windowCapture scopes screenshot to --window-id, maps DWM coords, and falls back to screen", async () => {
    const winPngB64 = makeTinyPng(800, 600).toString("base64");
    const fullPngB64 = makeTinyPng(1920, 1080).toString("base64");
    const calls: Array<{ command: string; args: string[]; x?: number }> = [];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      const payload = turn++ === 0
        ? { action: "click", x: 500, y: 500, reason: "center of window" }
        : { action: "done", summary: "ok" };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const runner: DesktopRunner = {
      async run(command, args = []): Promise<DesktopEnvelope> {
        calls.push({ command, args });
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: [{ id: "w-100", title: "QQ", app_name: "QQ.exe", is_focused: true, minimized: false, bounds: { x: 200, y: 100, width: 816, height: 608 } }],
          };
        }
        if (command === "screenshot" && args.includes("--window-id")) {
          return { ok: true, command, data: { data: winPngB64, width: 800, height: 600 } };
        }
        if (command === "screenshot") {
          return { ok: true, command, data: { data: fullPngB64, width: 1920, height: 1080 } };
        }
        return { ok: true, command, receipt: { command, delivered: true, durationMs: 1, completedAt: new Date().toISOString() } };
      },
    };
    try {
      const res = await runCuaDesktopLoop("点击QQ中间", {
        gate: makeGate(),
        runner,
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-win",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        },
        compressJpeg: false,
        coordSpace: "norm1000",
      });
      assert.equal(res.ok, true);
      assert.equal(res.captureMode, "window");
      assert.ok(calls.some((c) => c.command === "screenshot" && c.args.includes("w-100")));
      // DWM centered X offset: 200 + (816 - 800)/2 = 208; center of 800px = 208 + 400 = 608
      const clickCall = calls.find((c) => c.command === "mouse-click");
      assert.ok(clickCall);
      assert.ok(clickCall.args.includes("608,400"), `expected 608,400 got ${JSON.stringify(clickCall.args)}`);

      // Verify DWM maximized negative offset normalization
      assert.deepEqual(
        computeWindowCaptureBounds({ x: -8, y: -8, width: 1936, height: 1056 }, 1920, 1040),
        { x: 0, y: 0, width: 1920, height: 1040 },
      );
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("Stage B: macroCache records verified flow, replays with 0 VLM calls, adapts to moved window, and invalidates on error", async () => {
    const winPngB64 = makeTinyPng(400, 400).toString("base64");
    let vlmCalls = 0;
    const server = http.createServer((_req, res) => {
      vlmCalls += 1;
      const payload = vlmCalls === 1
        ? { action: "type", x: 500, y: 500, text: "第一条消息", enter: true, reason: "send msg" }
        : { action: "done", summary: "已发送。" };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const macroCache = new CuaMacroCache();
    let winOrigin = { x: 100, y: 100 };
    let failNextClick = false;
    const clicked: string[] = [];
    const typed: string[] = [];
    const runner: DesktopRunner = {
      async run(command, args = [], opts): Promise<DesktopEnvelope> {
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: [{ id: "w-200", title: "QQ", app_name: "QQ.exe", is_focused: true, minimized: false, bounds: { x: winOrigin.x, y: winOrigin.y, width: 400, height: 400 } }],
          };
        }
        if (command === "screenshot") {
          return { ok: true, command, data: { data: winPngB64, width: 400, height: 400 } };
        }
        if (command === "mouse-click") {
          if (failNextClick) {
            failNextClick = false;
            return { ok: false, command, error: { code: "STALE_TARGET", message: "fail" } };
          }
          const xyIdx = args.indexOf("--xy");
          if (xyIdx >= 0) clicked.push(args[xyIdx + 1]);
        }
        if (command === "clipboard-set" && opts?.stdin !== undefined) {
          typed.push(opts.stdin);
        }
        return { ok: true, command, receipt: { command, delivered: true, durationMs: 1, completedAt: new Date().toISOString() } };
      },
    };
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-macro",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };

    try {
      // 1) First run uses VLM and records parameterized macro
      const r1 = await runCuaDesktopLoop("在QQ发送第一条消息", { gate: makeGate(), runner, llmConfig, macroCache, compressJpeg: false, coordSpace: "norm1000" });
      assert.equal(r1.ok, true);
      assert.equal(vlmCalls, 2);
      assert.equal(macroCache.size(), 1);
      assert.equal(clicked[0], "300,300");

      // 2) Move window from (100,100) to (400,250) and replay with new text -> 0 VLM calls!
      winOrigin = { x: 400, y: 250 };
      const r2 = await runCuaDesktopLoop("在QQ发送第二条测试消息", { gate: makeGate(), runner, llmConfig, macroCache, compressJpeg: false });
      assert.equal(r2.ok, true);
      assert.equal(r2.replayed, true);
      assert.equal(r2.usage.total, 0);
      assert.equal(vlmCalls, 2, "replay must make zero VLM HTTP calls");
      assert.equal(clicked[1], "600,450", "replay must adapt to moved window bounds");
      assert.equal(typed[1], "第二条测试消息");

      // 3) Secret substituted into slot is STILL blocked before clipboard-set
      const rSecret = await runCuaDesktopLoop("在QQ发送sk-testsecretkey1234567890", { gate: makeGate(), runner, llmConfig, macroCache, compressJpeg: false });
      assert.equal(rSecret.ok, false);
      assert.equal(rSecret.blocked, true);

      // 4) Stale macro fails -> auto-invalidates and falls back to VLM seamlessly
      failNextClick = true;
      vlmCalls = 0;
      const r3 = await runCuaDesktopLoop("在QQ发送第三条", { gate: makeGate(), runner, llmConfig, macroCache, compressJpeg: false });
      assert.equal(r3.ok, true);
      assert.ok(vlmCalls >= 1, "must fall back to VLM when replay step fails");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("Stage B: PersistentJpegWorker compresses PNG with crosshair in-memory and reuses worker on warm call", async () => {
    if (process.platform !== "win32") return;
    const worker = new PersistentJpegWorker({ idleTimeoutMs: 10_000 });
    const bigPng = makeTinyPng(640, 480);
    try {
      const r1 = await worker.compress(bigPng, { maxWidth: 640, quality: 75, crosshair: { nx: 0.5, ny: 0.5 } });
      assert.equal(r1.mime, "image/jpeg");
      assert.equal(r1.buf[0], 0xff);
      assert.equal(r1.buf[1], 0xd8);
      assert.equal(r1.workerReused, false);

      const r2 = await worker.compress(bigPng, { maxWidth: 640, quality: 75, crosshair: { nx: 0.25, ny: 0.75 }, grid: true });
      assert.equal(r2.mime, "image/jpeg");
      assert.equal(r2.buf[0], 0xff);
      assert.equal(r2.buf[1], 0xd8);
      assert.equal(r2.workerReused, true);
    } finally {
      worker.dispose();
      assert.equal(worker.isRunning(), false);
    }
  });

  it("Scheme A+B: SpeculationGate L1 prewarm is read-only, blocks secrets, and caches list-windows", async () => {
    const specGate = new SpeculationGate();
    const calls: string[] = [];
    const runner: DesktopRunner = {
      async run(command): Promise<DesktopEnvelope> {
        calls.push(command);
        if (command === "list-windows") {
          return { ok: true, command, data: [{ id: "w-qq", title: "QQ", app_name: "QQ.exe", is_focused: true, minimized: false, bounds: { x: 0, y: 0, width: 900, height: 700 } }] };
        }
        throw new Error(`UNEXPECTED_WRITE_CMD:${command}`);
      },
    };
    const r1 = await specGate.prewarm("打开QQ发消息", { runner });
    assert.equal(r1.ok, true);
    assert.equal(r1.mentionedApp, "QQ");
    assert.equal(r1.windowsCached, true);
    assert.deepEqual(calls, ["list-windows"]);

    // Repeat call within TTL reuses cached windows (0 extra runner calls)
    const r2 = await specGate.prewarm("打开QQ", { runner });
    assert.equal(r2.ok, true);
    assert.deepEqual(calls, ["list-windows"]);

    // Protected path / secret literal blocked cleanly
    const rSecret = await specGate.prewarm("发送sk-testsecretkey1234567890", { runner });
    assert.equal(rSecret.ok, false);
    assert.equal(rSecret.blocked, true);
    assert.deepEqual(calls, ["list-windows"]);
  });

  it("Scheme B: SpeculationGate L2 skips unfocused windows, hits ready & in-flight plans, and discards on mismatch/cancel", async () => {
    const specGate = new SpeculationGate();
    const tinyPngB64 = makeTinyPng(320, 240).toString("base64");
    let vlmCalls = 0;
    let releaseVlm!: () => void;
    let vlmGatePromise: Promise<void> | null = null;
    const server = http.createServer((_req, res) => {
      vlmCalls += 1;
      const idx = vlmCalls;
      const send = () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        const content = idx === 1
          ? JSON.stringify({ action: "click", x: 500, y: 500, reason: "speculated click" })
          : JSON.stringify({ action: "done", summary: "spec done" });
        res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
      };
      if (vlmGatePromise) {
        vlmGatePromise.then(send);
      } else {
        send();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-spec",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };

    const commandsSeen: string[] = [];
    let qqFocused = false;
    const runner: DesktopRunner = {
      async run(command, args = []): Promise<DesktopEnvelope> {
        commandsSeen.push(command);
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: [{ id: "w-qq", title: "QQ", app_name: "QQ.exe", is_focused: qqFocused, minimized: !qqFocused, bounds: { x: 0, y: 0, width: 800, height: 600 } }],
          };
        }
        if (command === "screenshot") {
          return { ok: true, command, data: { data: tinyPngB64, width: 320, height: 240 } };
        }
        if (command === "list-displays") {
          return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] };
        }
        return { ok: true, command, data: { args }, receipt: { command, delivered: true, durationMs: 1, completedAt: new Date().toISOString() } };
      },
    };

    try {
      // 1) Unfocused/minimized mentioned window -> L2 aborts silently without wasting VLM tokens
      const sUnfocused = specGate.startSpeculation("在QQ点击中间按钮", { runner, llmConfig, epoch: 1, compressJpeg: false });
      assert.equal(sUnfocused.started, true);
      const cUnfocused = await specGate.consume("在QQ点击中间按钮");
      assert.equal(cUnfocused, null);
      assert.equal(vlmCalls, 0);

      // 2) Focused window -> L2 in-flight hit waits for existing VLM call instead of duplicating it
      qqFocused = true;
      specGate.cancel("user_emergency_stop"); // clear cached unfocused window list
      vlmGatePromise = new Promise<void>((r) => {
        releaseVlm = r;
      });
      const sInFlight = specGate.startSpeculation("在QQ点击中间按钮", { runner, llmConfig, epoch: 2, compressJpeg: false });
      assert.equal(sInFlight.started, true);
      const consumePromise = specGate.consume("在QQ点击中间按钮");
      setTimeout(() => releaseVlm(), 20);
      const specPlan = await consumePromise;
      vlmGatePromise = null;
      assert.ok(specPlan, "in-flight matching speculation must hit");
      assert.equal(vlmCalls, 1);

      // 3) Feed ready plan into runCuaDesktopLoop -> skips Screenshot #1 & VLM #1, still executes click through gate
      const clicksBefore = commandsSeen.filter((c) => c === "mouse-click").length;
      const shotsBefore = commandsSeen.filter((c) => c === "screenshot").length;
      const res = await runCuaDesktopLoop("在QQ点击中间按钮", {
        gate: makeGate(),
        runner,
        llmConfig,
        speculativeStep1: specPlan!,
        compressJpeg: false,
      });
      assert.equal(res.ok, true);
      assert.equal(res.speculativeHit, true);
      assert.equal(commandsSeen.filter((c) => c === "mouse-click").length, clicksBefore + 1);
      // Only step 2 (verification/done) took a screenshot; step 1 skipped screenshot & VLM
      assert.equal(commandsSeen.filter((c) => c === "screenshot").length, shotsBefore + 1);
      assert.equal(vlmCalls, 2);

      // 4) Mismatched prompt discards plan with zero side effects
      specGate.startSpeculation("在QQ点击确认按钮", { runner, llmConfig, epoch: 3, compressJpeg: false });
      const miss = await specGate.consume("在QQ点击取消按钮");
      assert.equal(miss, null);
      assert.ok(specGate.getStats().speculateDiscards >= 1);
    } finally {
      specGate.cancel("server_shutdown");
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("Scheme A: POST /api/duplex/interrupt flushes pending approvals, cancels speculation, and returns flushed counts", async () => {
    const tmpAudit = path.join(process.cwd(), "logs", "test-interrupt-flush-audit.jsonl");
    const mockRunner: DesktopRunner = {
      async run(command) {
        if (command === "list-windows") {
          return { ok: true, command, data: [] };
        }
        return { ok: true, command, receipt: { command, delivered: true, durationMs: 1, completedAt: new Date().toISOString() } };
      },
    };
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      runner: mockRunner,
      fullDesktopControl: false,
      approvalTimeoutMs: 10_000,
    });
    try {
      // Trigger a pending approval via Tier 2 desktop action (do not await until interrupt fires)
      const actPromise = fetch(`${handle.url}/api/desktop/act`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: "close-app", targetApp: "notepad" }),
      }).then((r) => r.json());

      // Wait briefly for pending approval to register
      let hasPending = false;
      for (let i = 0; i < 20; i += 1) {
        const st = await fetch(`${handle.url}/api/status`).then((r) => r.json()) as {
          pendingApprovals?: unknown[];
          speculation?: { prewarmCount: number };
        };
        assert.ok(st.speculation, "/api/status must expose speculation stats");
        if ((st.pendingApprovals ?? []).length > 0) {
          hasPending = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.equal(hasPending, true, "expected pending approval before interrupt");

      // Fire unified interrupt flush
      const intRes = await fetch(`${handle.url}/api/duplex/interrupt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "user_voice_off" }),
      }).then((r) => r.json()) as {
        ok: boolean;
        flushed?: { approvalsCleared: number; warmHarnessDisposed: boolean; speculationCancelled: boolean };
      };
      assert.equal(intRes.ok, true);
      assert.equal(intRes.flushed?.approvalsCleared, 1);

      const actRes = await actPromise as { isError?: boolean; details?: { decision?: { allowed?: boolean } }; decision?: { allowed?: boolean } };
      const allowed = actRes.decision?.allowed ?? actRes.details?.decision?.allowed;
      assert.equal(allowed === false || actRes.isError === true, true, "pending approval must be rejected by interrupt flush");
    } finally {
      await handle.close();
      fs.rmSync(tmpAudit, { force: true });
    }
  });

  it("blocks ambient fromVoice prompts while a live task is in-flight, while allowing voice stop words", async () => {
    const tmpAudit = path.join(process.cwd(), "logs", "test-voice-lock-audit.jsonl");
    const tmpPrefs = path.join(process.cwd(), "logs", "test-voice-lock-llm-prefs.json");
    let releaseRunner!: () => void;
    let runnerEntered!: () => void;
    const enteredPromise = new Promise<void>((r) => { runnerEntered = r; });
    const mockRunner: DesktopRunner = {
      async run(command, _args = [], opts) {
        if (command === "list-windows") {
          runnerEntered();
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 4000);
            releaseRunner = () => { clearTimeout(timer); resolve(); };
            opts?.signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
          });
          return { ok: true, command, data: [] };
        }
        return { ok: true, command, data: {} };
      },
    };
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      channel: "custom",
      custom: {
        protocol: "openai",
        baseUrl: "http://127.0.0.1:9/v1",
        model: "mock-lock",
        visionModel: "mock-lock",
        apiKey: "sk-mock-local-key-123456",
      },
    }), "utf8");
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      llmPrefsPath: tmpPrefs,
      runner: mockRunner,
    });
    try {
      const firstPromise = fetch(`${handle.url}/api/session/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "live", prompt: "打开计算器" }),
      }).then((r) => r.json());

      await enteredPromise;

      // Ambient voice prompt while active must be ignored without aborting first task
      const ambient = await fetch(`${handle.url}/api/session/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "live", fromVoice: true, prompt: "在QQ随便点一下" }),
      }).then((r) => r.json()) as { ignored?: boolean; error?: string; assistantText?: string };
      assert.equal(ambient.ignored, true);
      assert.equal(ambient.error, "TASK_IN_FLIGHT");
      assert.ok(ambient.assistantText && ambient.assistantText.length > 0);

      const auditLines = fs
        .readFileSync(tmpAudit, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      assert.ok(auditLines.some((e) => e.source === "prompt:received"));
      assert.ok(auditLines.some((e) => e.source === "prompt:ignored" && e.error === "TASK_IN_FLIGHT"));

      // Voice stop word MUST still cancel immediately
      const stopRes = await fetch(`${handle.url}/api/session/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "live", fromVoice: true, prompt: "停止" }),
      }).then((r) => r.json()) as { ok?: boolean; cancelled?: boolean };
      assert.equal(stopRes.ok, true);
      assert.equal(stopRes.cancelled, true);

      releaseRunner?.();
      await firstPromise;
    } finally {
      await handle.close();
      fs.rmSync(tmpAudit, { force: true });
      fs.rmSync(tmpPrefs, { force: true });
    }
  });

  it("sends max_tokens=4096 for OpenAI-compatible VLMs and surfaces VLM_TRUNCATED_LENGTH on length finish_reason", async () => {
    const tinyPngB64 = makeTinyPng(320, 240).toString("base64");
    const seenMaxTokens: number[] = [];
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { max_tokens?: number };
        seenMaxTokens.push(Number(parsed.max_tokens ?? 0));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          choices: [{ finish_reason: "length", message: { content: "" } }],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 4096,
            total_tokens: 4196,
            completion_tokens_details: { reasoning_tokens: 4096 },
          },
        }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-reasoning-vlm",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };
    const runner: DesktopRunner = {
      async run(command): Promise<DesktopEnvelope> {
        if (command === "list-windows") return { ok: true, command, data: [] };
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64, width: 320, height: 240 } };
        if (command === "list-displays") return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] };
        return { ok: true, command, data: {} };
      },
    };
    try {
      const res = await runCuaDesktopLoop("截图看看当前屏幕有什么", {
        gate: makeGate(),
        runner,
        llmConfig,
        compressJpeg: false,
      });
      assert.equal(res.ok, false);
      assert.ok(seenMaxTokens.length >= 2);
      assert.ok(seenMaxTokens.every((n) => n === 4096), `expected max_tokens=4096, got ${JSON.stringify(seenMaxTokens)}`);
      assert.ok(res.error?.startsWith("VLM_TRUNCATED_LENGTH"), `unexpected error: ${res.error}`);
      assert.equal(res.steps[0]?.error, "VLM_TRUNCATED_LENGTH");
      assert.equal(res.steps[0]?.finishReason, "length");
      assert.equal(res.steps[0]?.reasoningTokens, 4096);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("refreshes replacement window when active window closes between steps", async () => {
    const loginPngB64 = makeTinyPng(400, 500).toString("base64");
    const mainPngB64 = makeTinyPng(1000, 700).toString("base64");
    let step = 0;
    let loggedIn = false;
    const windowShots: string[] = [];
    const server = http.createServer((_req, res) => {
      step += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      const content = step === 1
        ? JSON.stringify({ locate: "登录按钮", action: "click", x: 200, y: 300 })
        : JSON.stringify({ locate: "主界面已打开", action: "done", summary: "ok" });
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-win-switch",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };
    const runner: DesktopRunner = {
      async run(command, args = []): Promise<DesktopEnvelope> {
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: loggedIn
              ? [{ id: "w-main", title: "QQ", app_name: "QQ.exe", is_focused: true, minimized: false, bounds: { x: 300, y: 150, width: 1000, height: 700 } }]
              : [{ id: "w-login", title: "QQ", app_name: "QQ.exe", is_focused: true, minimized: false, bounds: { x: 100, y: 100, width: 400, height: 500 } }],
          };
        }
        if (command === "screenshot") {
          const idx = args.indexOf("--window-id");
          const winId = idx >= 0 ? args[idx + 1] : "";
          windowShots.push(winId || "screen");
          if (winId === "w-login") {
            return loggedIn
              ? { ok: false, command, error: { code: "WINDOW_CLOSED", message: "closed" } }
              : { ok: true, command, data: { data: loginPngB64, width: 400, height: 500 } };
          }
          if (winId === "w-main") {
            return { ok: true, command, data: { data: mainPngB64, width: 1000, height: 700 } };
          }
          return { ok: true, command, data: { data: mainPngB64, width: 1000, height: 700 } };
        }
        if (command === "mouse-click") {
          loggedIn = true;
          return { ok: true, command, data: { args }, receipt: { command, delivered: true, durationMs: 1, completedAt: new Date().toISOString() } };
        }
        return { ok: true, command, data: {} };
      },
    };
    try {
      const res = await runCuaDesktopLoop("打开QQ登录", {
        gate: makeGate(),
        runner,
        llmConfig,
        compressJpeg: false,
      });
      assert.equal(res.ok, true);
      assert.equal(res.captureMode, "window");
      assert.ok(windowShots.includes("w-main"), `expected replacement w-main screenshot, got ${JSON.stringify(windowShots)}`);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("appends cua:summary audit entry to shell-audit.jsonl on CUA completion", async () => {
    const tmpAudit = path.join(process.cwd(), "logs", "test-cua-summary-audit.jsonl");
    const tmpPrefs = path.join(process.cwd(), "logs", "test-cua-summary-llm-prefs.json");
    const tinyPngB64 = makeTinyPng(320, 240).toString("base64");
    const vlmServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ locate: "屏幕正常", action: "done", summary: "已检查屏幕" }) } }],
        usage: { prompt_tokens: 20, completion_tokens: 15, total_tokens: 35, completion_tokens_details: { reasoning_tokens: 7 } },
      }));
    });
    await new Promise<void>((r) => vlmServer.listen(0, "127.0.0.1", r));
    const vlmAddr = vlmServer.address() as { port: number };
    fs.writeFileSync(tmpPrefs, JSON.stringify({
      channel: "custom",
      custom: {
        protocol: "openai",
        baseUrl: `http://127.0.0.1:${vlmAddr.port}/v1`,
        model: "mock-summary-vlm",
        visionModel: "mock-summary-vlm",
        apiKey: "sk-mock-local-key-123456",
      },
    }), "utf8");
    const mockRunner: DesktopRunner = {
      async run(command): Promise<DesktopEnvelope> {
        if (command === "list-windows") return { ok: true, command, data: [] };
        if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64, width: 320, height: 240 } };
        if (command === "list-displays") return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }] };
        return { ok: true, command, data: {} };
      },
    };
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      llmPrefsPath: tmpPrefs,
      runner: mockRunner,
      useFastGridEngine: false,
    });
    try {
      const resp = await fetch(`${handle.url}/api/session/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "live", prompt: "截图看看当前屏幕有什么" }),
      }).then((r) => r.json()) as { ok?: boolean; engine?: string };
      assert.equal(resp.ok, true);
      assert.equal(resp.engine, "cua-loop");
      const lines = fs.readFileSync(tmpAudit, "utf8").trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
      const summary = lines.find((e) => e.source === "cua:summary");
      assert.ok(summary, "expected cua:summary line in audit log");
      assert.equal(summary.ok, true);
      assert.equal(summary.model, "mock-summary-vlm");
      assert.equal(summary.stepCount, 1);
      const lastStep = summary.lastStep as Record<string, unknown>;
      assert.equal(lastStep?.action, "done");
      assert.equal(lastStep?.finishReason, "stop");
      assert.equal(lastStep?.reasoningTokens, 7);
    } finally {
      await handle.close();
      await new Promise<void>((r) => vlmServer.close(() => r()));
      fs.rmSync(tmpAudit, { force: true });
      fs.rmSync(tmpPrefs, { force: true });
    }
  });
});
