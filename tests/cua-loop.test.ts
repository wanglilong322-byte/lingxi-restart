import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { after, describe, it } from "node:test";
import {
  mapNormalizedToScreenCoords,
  runCuaDesktopLoop,
  shouldRouteToCuaLoop,
} from "../src/desktop/cua-loop.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner } from "../src/gate/types.ts";
import type { LlmConfig } from "../src/harness/llm-config.ts";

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
  });

  it("mapNormalizedToScreenCoords clamps corners, center, and window offsets", () => {
    const bounds = { x: 100, y: 50, width: 1001, height: 501 };
    assert.deepEqual(mapNormalizedToScreenCoords(0, 0, bounds), { x: 100, y: 50 });
    assert.deepEqual(mapNormalizedToScreenCoords(1000, 1000, bounds), { x: 1100, y: 550 });
    assert.deepEqual(mapNormalizedToScreenCoords(500, 500, bounds), { x: 600, y: 300 });
    assert.deepEqual(mapNormalizedToScreenCoords(-200, 2000, bounds), { x: 100, y: 550 });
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
        if (command === "list-displays") return { ok: true, command, data: [] };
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
        if (command === "list-displays") return { ok: true, command, data: [] };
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
      });
      assert.equal(res.ok, false);
      assert.equal(res.circuitBroken, true);
      assert.equal(res.error, "REPEATED_CLICK_BLOCKED");
      assert.equal(clicks, 2);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
