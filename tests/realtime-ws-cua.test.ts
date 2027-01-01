import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { WebSocketServer } from "ws";
import {
  isRealtimeWsLlmConfig,
  parseRealtimeCommand,
  parseRealtimeCommands,
  runFastGridCuaLoop,
  runRealtimeWsCuaLoop,
} from "../src/desktop/realtime-ws-cua.ts";
import {
  chatTitlesMatch,
  extractRequestedSendTarget,
  learnTargetAlias,
  loadTargetAliases,
  resolveTargetName,
  toPhoneticKey,
} from "../src/desktop/target-resolver.ts";
import { computeGrayDiff, type PersistentWinNativeWorker } from "../src/desktop/win-native-worker.ts";
import type { LlmConfig } from "../src/harness/llm-config.ts";

function makeFakeWorker(overrides?: Partial<PersistentWinNativeWorker>): PersistentWinNativeWorker {
  const gray = Buffer.alloc(64 * 36, 120).toString("base64");
  const base = {
    async capture() {
      return {
        ok: true,
        width: 1280,
        height: 720,
        quality: 82,
        jpegBase64: Buffer.from("fakejpg").toString("base64"),
        grayBase64: gray,
        foreground: { hwnd: 1, title: "Example - Google Chrome" },
      };
    },
    async click() {
      return { ok: true, foreground: { hwnd: 1, title: "Example - Google Chrome" } };
    },
    async doubleClick() {
      return { ok: true };
    },
    async rightClick() {
      return { ok: true };
    },
    async scroll() {
      return { ok: true };
    },
    async type() {
      return { ok: true };
    },
    async replaceText() {
      return { ok: true };
    },
    async press() {
      return { ok: true };
    },
    async focusWindow(q: string) {
      return { ok: true, title: q };
    },
    async copyActiveUrl() {
      return {
        ok: true,
        url: "https://github.com/MiG-NJU/MiniSkydive",
        title: "MiG-NJU/MiniSkydive - Google Chrome",
      };
    },
    async unlockDpapiFile() {
      return "";
    },
    dispose() {
      // noop
    },
  };
  return { ...base, ...overrides } as unknown as PersistentWinNativeWorker;
}

describe("realtime-ws-cua", () => {
  it("isRealtimeWsLlmConfig detects qwen-omni-realtime and wss endpoints", () => {
    const base: LlmConfig = {
      provider: "qwen-realtime",
      api: "qwen-omni-realtime",
      baseUrl: "wss://dashscope.aliyuncs.com/api-ws/v1/realtime",
      model: "qwen3.8-omni-flash-realtime",
      apiKey: "test-key",
      thinkingLevel: "off",
      source: "env",
    };
    assert.equal(isRealtimeWsLlmConfig(base), true);
    assert.equal(isRealtimeWsLlmConfig({ ...base, api: "openai-completions", baseUrl: "https://api.openai.com/v1" }), false);
    assert.equal(isRealtimeWsLlmConfig({ ...base, api: "openai-completions", baseUrl: "ws://127.0.0.1:9999" }), true);
  });

  it("parseRealtimeCommand preserves Windows \\raw path while unescaping content newlines", () => {
    const r = parseRealtimeCommand('write_file "F:\\obsidian\\东哥知识库\\raw\\note.md" "# Title\\n\\n- item 1\\n- item 2"');
    assert.ok(r.action);
    assert.equal(r.action.verb, "write_file");
    assert.equal(r.action.args.path, "F:\\obsidian\\东哥知识库\\raw\\note.md");
    assert.equal(r.action.args.content, "# Title\n\n- item 1\n- item 2");
  });

  it("parseRealtimeCommand parses copy_active_url, replace_text, focus_window, click, and rejects say-only as action", () => {
    assert.equal(parseRealtimeCommand("copy_active_url").action?.verb, "copy_active_url");
    assert.deepEqual(parseRealtimeCommand('replace_text "hello"').action?.args, { text: "hello" });
    assert.deepEqual(parseRealtimeCommand('focus_window "MUSE-02"').action?.args, { text: "MUSE-02" });
    assert.deepEqual(parseRealtimeCommand("click 512 640 right").action?.args, { nx: 512, ny: 640, button: "right" });
    const sayOnly = parseRealtimeCommand('say "正在为您处理"');
    assert.equal(sayOnly.action, null);
    assert.deepEqual(sayOnly.says, ["正在为您处理"]);
  });

  it("parseRealtimeCommand unwraps DeepSeek <target> and DSML invoke XML wrappers", () => {
    const t = parseRealtimeCommand('\n\n<target>type "今天天气真不错"</target>');
    assert.equal(t.action?.verb, "type");
    assert.equal(t.action?.args.text, "今天天气真不错");
    const d1 = parseRealtimeCommand('\n\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="click">750 420</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>');
    assert.equal(d1.action?.verb, "click");
    assert.deepEqual(d1.action?.args, { nx: 750, ny: 420, button: "left" });
    const d2 = parseRealtimeCommand('<｜｜DSML｜｜ invoke name="focus_window">"无标题 - 记事本"</｜｜DSML｜｜ parameter>');
    assert.equal(d2.action?.verb, "focus_window");
    assert.equal(d2.action?.args.text, "无标题 - 记事本");
  });

  it("computeGrayDiff detects identical vs changed frames", () => {
    const a = Buffer.alloc(64, 10).toString("base64");
    const b = Buffer.alloc(64, 10).toString("base64");
    const c = Buffer.alloc(64, 210).toString("base64");
    assert.equal(computeGrayDiff(a, b), 0);
    assert.ok(computeGrayDiff(a, c) > 0.7);
  });

  it("runs mock WS loop: say-only retry -> copy_active_url -> write_file -> done with exact URL", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lx-rt-ws-"));
    const outPath = path.join(tmpDir, "raw", "saved.md");
    const seenPrompts: string[] = [];

    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", () => r()));
    const addr = wss.address() as { port: number };
    const replies = [
      'say "正在为您整理"',
      "copy_active_url",
      `write_file "${outPath}" "# MiniSkydive\\nhttps://github.com/MiG-NJU/MiniSkydive"`,
      'done "saved"',
    ];
    let turn = 0;

    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: {} }));
        } else if (msg.type === "conversation.item.create") {
          const item = msg.item as { content: Array<{ text: string }> };
          seenPrompts.push(item.content[0]?.text ?? "");
        } else if (msg.type === "response.create") {
          const text = replies[turn++] ?? 'done "ok"';
          ws.send(JSON.stringify({ type: "response.text.delta", delta: text }));
          ws.send(
            JSON.stringify({
              type: "response.done",
              response: { status: "completed", usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } },
            }),
          );
        }
      });
    });

    try {
      const res = await runRealtimeWsCuaLoop("保存当前网页到知识库", {
        llmConfig: {
          provider: "qwen-realtime",
          api: "qwen-omni-realtime",
          baseUrl: `ws://127.0.0.1:${addr.port}`,
          model: "mock-omni",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        minCommitGapMs: 0,
        maxSteps: 8,
      });

      assert.equal(res.ok, true);
      assert.equal(res.steps.length, 4);
      assert.equal(res.usage.total, 440);
      assert.ok(seenPrompts[1]?.includes("without executing any action"));
      assert.ok(seenPrompts[2]?.includes("https://github.com/MiG-NJU/MiniSkydive"));
      assert.ok(fs.existsSync(outPath));
      assert.ok(fs.readFileSync(outPath, "utf8").includes("https://github.com/MiG-NJU/MiniSkydive"));
    } finally {
      wss.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("video-immune same-click guard injects copy_active_url feedback and circuit-breaks repeated clicks", async () => {
    const seenPrompts: string[] = [];
    let frameIdx = 0;
    const worker = makeFakeWorker({
      async click() {
        return { ok: true, foreground: { hwnd: 1, title: "抖音 - Google Chrome" } };
      },
      async capture() {
        frameIdx += 1;
        // Simulate constantly changing playing video frame!
        const gray = Buffer.alloc(64 * 36, (frameIdx * 70) % 255).toString("base64");
        return {
          ok: true,
          width: 1280,
          height: 720,
          quality: 82,
          jpegBase64: Buffer.from("fakejpg").toString("base64"),
          grayBase64: gray,
          foreground: { hwnd: 1, title: "抖音 - Google Chrome" },
        };
      },
    });

    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", () => r()));
    const addr = wss.address() as { port: number };
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: {} }));
        } else if (msg.type === "conversation.item.create") {
          const item = msg.item as { content: Array<{ text: string }> };
          seenPrompts.push(item.content[0]?.text ?? "");
        } else if (msg.type === "response.create") {
          ws.send(JSON.stringify({ type: "response.text.delta", delta: "click 463 862" }));
          ws.send(
            JSON.stringify({
              type: "response.done",
              response: { status: "completed", usage: { input_tokens: 50, output_tokens: 5, total_tokens: 55 } },
            }),
          );
        }
      });
    });

    try {
      const res = await runRealtimeWsCuaLoop("分享这条抖音视频", {
        llmConfig: {
          provider: "qwen-realtime",
          api: "qwen-omni-realtime",
          baseUrl: `ws://127.0.0.1:${addr.port}`,
          model: "mock-omni",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker,
        minCommitGapMs: 0,
        maxSteps: 10,
      });

      assert.equal(res.ok, false);
      assert.equal(res.circuitBroken, true);
      assert.equal(res.error, "NO_PROGRESS_CIRCUIT_BREAK");
      assert.ok(seenPrompts.some((p) => p.includes("copy_active_url")));
      assert.ok(res.steps.length <= 6);
    } finally {
      wss.close();
    }
  });

  it("surfaces top-level DashScope {code, message} error frames clearly", async () => {
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", () => r()));
    const addr = wss.address() as { port: number };
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
        if (msg.type === "session.update") {
          ws.send(
            JSON.stringify({
              code: "Arrearage",
              message: "Access denied, please make sure your account is in good standing.",
            }),
          );
          ws.close();
        }
      });
    });

    try {
      const res = await runRealtimeWsCuaLoop("测试错误透传", {
        llmConfig: {
          provider: "qwen-realtime",
          api: "qwen-omni-realtime",
          baseUrl: `ws://127.0.0.1:${addr.port}`,
          model: "mock-omni",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        minCommitGapMs: 0,
        maxSteps: 4,
      });

      assert.equal(res.ok, false);
      assert.ok(res.error?.includes("WS_ERROR_Arrearage"));
      assert.ok(res.error?.includes("account is in good standing"));
    } finally {
      wss.close();
    }
  });

  it("rejects premature done when cmd_count===0 on action tasks until a real action runs", async () => {
    const seenPrompts: string[] = [];
    const replies = ['done "already done"', "copy_active_url", 'done "copied url"'];
    let turn = 0;

    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", () => r()));
    const addr = wss.address() as { port: number };
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: {} }));
        } else if (msg.type === "conversation.item.create") {
          const item = msg.item as { content: Array<{ text: string }> };
          seenPrompts.push(item.content[0]?.text ?? "");
        } else if (msg.type === "response.create") {
          const text = replies[turn++] ?? 'done "ok"';
          ws.send(JSON.stringify({ type: "response.text.delta", delta: text }));
          ws.send(
            JSON.stringify({
              type: "response.done",
              response: { status: "completed", usage: { input_tokens: 40, output_tokens: 5, total_tokens: 45 } },
            }),
          );
        }
      });
    });

    try {
      const res = await runRealtimeWsCuaLoop("打开记事本并发送给QQ", {
        llmConfig: {
          provider: "qwen-realtime",
          api: "qwen-omni-realtime",
          baseUrl: `ws://127.0.0.1:${addr.port}`,
          model: "mock-omni",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        minCommitGapMs: 0,
        maxSteps: 6,
      });

      assert.equal(res.ok, true);
      assert.equal(res.steps[0]?.action, "done_rejected");
      assert.equal(res.steps[0]?.error, "ZERO_ACTION_DONE_REJECTED");
      assert.ok(seenPrompts[1]?.includes("cmd_count=0"));
      assert.equal(res.steps[1]?.action, "copy_active_url");
      assert.equal(res.steps[2]?.action, "done");
    } finally {
      wss.close();
    }
  });

  it("fails with ZERO_ACTION_INCOMPLETE on repeated premature done when cmd_count===0", async () => {
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", () => r()));
    const addr = wss.address() as { port: number };
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: {} }));
        } else if (msg.type === "response.create") {
          ws.send(JSON.stringify({ type: "response.text.delta", delta: 'done "fake complete"' }));
          ws.send(
            JSON.stringify({
              type: "response.done",
              response: { status: "completed", usage: { input_tokens: 40, output_tokens: 5, total_tokens: 45 } },
            }),
          );
        }
      });
    });

    try {
      const res = await runRealtimeWsCuaLoop("把这个网页记录到知识库", {
        llmConfig: {
          provider: "qwen-realtime",
          api: "qwen-omni-realtime",
          baseUrl: `ws://127.0.0.1:${addr.port}`,
          model: "mock-omni",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        minCommitGapMs: 0,
        maxSteps: 6,
      });

      assert.equal(res.ok, false);
      assert.equal(res.circuitBroken, true);
      assert.equal(res.error, "ZERO_ACTION_INCOMPLETE");
      assert.equal(res.steps.length, 2);
    } finally {
      wss.close();
    }
  });

  it("allows done with cmd_count===0 for explicit no-action smoke prompts", async () => {
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((r) => wss.once("listening", () => r()));
    const addr = wss.address() as { port: number };
    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "session.created" }));
      ws.on("message", (buf) => {
        const msg = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
        if (msg.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: {} }));
        } else if (msg.type === "response.create") {
          ws.send(JSON.stringify({ type: "response.text.delta", delta: 'done "连接正常"' }));
          ws.send(
            JSON.stringify({
              type: "response.done",
              response: { status: "completed", usage: { input_tokens: 30, output_tokens: 5, total_tokens: 35 } },
            }),
          );
        }
      });
    });

    try {
      const res = await runRealtimeWsCuaLoop("请只用 say 回复“连接正常”，不要点击或打开任何程序，然后 done。", {
        llmConfig: {
          provider: "qwen-realtime",
          api: "qwen-omni-realtime",
          baseUrl: `ws://127.0.0.1:${addr.port}`,
          model: "mock-omni",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        minCommitGapMs: 0,
        maxSteps: 4,
      });

      assert.equal(res.ok, true);
      assert.equal(res.steps.length, 1);
      assert.equal(res.steps[0]?.action, "done");
      assert.equal(res.assistantText, "连接正常");
    } finally {
      wss.close();
    }
  });

  it("runFastGridCuaLoop runs HTTP relay: say-only -> copy_active_url -> write_file -> done with 1 image/turn", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lx-grid-http-"));
    const outPath = path.join(tmpDir, "note.md");
    const replies = [
      'say "checking"',
      "copy_active_url",
      `write_file "${outPath}" "# Note\\n\\nhttps://github.com/MiG-NJU/MiniSkydive"`,
      'done "saved"',
    ];
    let turn = 0;
    const seenImageCounts: number[] = [];
    const seenPrompts: string[] = [];

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: Array<{ role: string; content: unknown }>;
        };
        let imgCount = 0;
        let lastUserText = "";
        for (const m of body.messages ?? []) {
          if (Array.isArray(m.content)) {
            for (const part of m.content as Array<{ type?: string; text?: string }>) {
              if (part.type === "image_url") imgCount += 1;
              if (part.type === "text" && m.role === "user") lastUserText = String(part.text ?? "");
            }
          }
        }
        seenImageCounts.push(imgCount);
        seenPrompts.push(lastUserText);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
            usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop("保存当前网页到知识库", {
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-relay",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        maxSteps: 8,
      });

      assert.equal(res.ok, true);
      assert.equal(res.steps.length, 4);
      assert.equal(res.usage.total, 528);
      assert.deepEqual(seenImageCounts, [1, 1, 1, 1]);
      assert.ok(seenPrompts[1]?.includes("without executing any action"));
      assert.ok(seenPrompts[2]?.includes("https://github.com/MiG-NJU/MiniSkydive"));
      assert.ok(fs.readFileSync(outPath, "utf8").includes("https://github.com/MiG-NJU/MiniSkydive"));
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runFastGridCuaLoop rejects repeated premature done when cmd_count===0", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: 'done "already done"' } }],
          usage: { prompt_tokens: 80, completion_tokens: 8, total_tokens: 88 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop("把网页记录到知识库", {
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-relay",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        maxSteps: 6,
      });

      assert.equal(res.ok, false);
      assert.equal(res.circuitBroken, true);
      assert.equal(res.error, "ZERO_ACTION_INCOMPLETE");
      assert.equal(res.steps.length, 2);
      assert.equal(res.steps[0]?.error, "ZERO_ACTION_DONE_REJECTED");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("parseRealtimeCommand unwraps multi-parameter DSML XML for write_file and click", () => {
    const wf = parseRealtimeCommand(
      '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="write_file">\n<｜｜DSML｜｜ parameter name="path" string="true">F:\\obsidian\\东哥知识库\\raw\\note.md</｜｜DSML｜｜ parameter>\n<｜｜DSML｜｜ parameter name="content" string="true"># Title\\n\\n- body</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>',
    );
    assert.equal(wf.action?.verb, "write_file");
    assert.equal(wf.action?.args.path, "F:\\obsidian\\东哥知识库\\raw\\note.md");
    assert.equal(wf.action?.args.content, "# Title\n\n- body");

    const ck = parseRealtimeCommand(
      '<｜｜DSML｜｜ invoke name="click"><｜｜DSML｜｜ parameter name="x">640</｜｜DSML｜｜ parameter><｜｜DSML｜｜ parameter name="y">360</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke>',
    );
    assert.equal(ck.action?.verb, "click");
    assert.deepEqual(ck.action?.args, { nx: 640, ny: 360, button: "left" });

    const ckNoGt = parseRealtimeCommand(
      '\n\n<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="click" 800 350</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>',
    );
    assert.equal(ckNoGt.action?.verb, "click");
    assert.deepEqual(ckNoGt.action?.args, { nx: 800, ny: 350, button: "left" });
  });

  it("runFastGridCuaLoop maps 1280x720 pixel coords to 0..1000 and guards stale-bubble done + scroll/wait loops", async () => {
    const seenClicks: Array<{ nx: number; ny: number }> = [];
    const seenPrompts: string[] = [];
    const worker = makeFakeWorker({
      async click(nx, ny) {
        seenClicks.push({ nx, ny });
        return { ok: true, foreground: { hwnd: 1, title: "QQ" } };
      },
    });
    const replies = [
      "press alt+f4",
      'done "already sent"',
      "scroll 640 360 400",
      "scroll 640 360 400",
      "wait 100",
      "wait 100",
      "click 640 360",
      'type "hello"',
      "press enter",
      'done "sent new message"',
    ];
    let turn = 0;

    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: Array<{ role: string; content: unknown }>;
        };
        const last = body.messages?.[body.messages.length - 1];
        if (last && Array.isArray(last.content)) {
          const tp = (last.content as Array<{ type?: string; text?: string }>).find((p) => p.type === "text");
          seenPrompts.push(String(tp?.text ?? ""));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
            usage: { prompt_tokens: 60, completion_tokens: 8, total_tokens: 68 },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop("打开记事本写一句话，关掉记事本后发给QQ我的手机", {
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-relay",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker,
        maxSteps: 12,
      });

      assert.equal(res.ok, true);
      assert.equal(res.steps[1]?.error, "PREMATURE_DONE_NO_SEND");
      assert.ok(seenPrompts.some((p) => p.includes("NOT sent the message")));
      assert.ok(seenPrompts.some((p) => p.includes("scrolled enough")));
      assert.ok(seenPrompts.some((p) => p.includes("Stop waiting!")));
      assert.ok(Math.abs((seenClicks[0]?.nx ?? 0) - 500) <= 2);
      assert.ok(Math.abs((seenClicks[0]?.ny ?? 0) - 500) <= 2);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("parseRealtimeCommands supports multi-line batch, <system> wrapper, and bare hotkey", () => {
    const sys = parseRealtimeCommands("\n\n<system>click 900 400</system>");
    assert.equal(sys.actions.length, 1);
    assert.equal(sys.actions[0]?.verb, "click");
    assert.deepEqual(sys.actions[0]?.args, { nx: 900, ny: 400, button: "left" });

    const bare = parseRealtimeCommands("alt+f4");
    assert.equal(bare.actions.length, 1);
    assert.equal(bare.actions[0]?.verb, "press");
    assert.deepEqual(bare.actions[0]?.args, { combo: "alt+f4" });

    const batch = parseRealtimeCommands('click 800 520\ntype "hello"\nenter\ndone "sent"');
    assert.equal(batch.actions.length, 4);
    assert.deepEqual(batch.actions.map((a) => a.verb), ["click", "type", "press", "done"]);
    assert.deepEqual(batch.actions[2]?.args, { combo: "enter" });
  });

  it("runFastGridCuaLoop executes multi-action batch in 1 turn and stops immediately on error", async () => {
    const events: string[] = [];
    const worker = makeFakeWorker({
      async click() {
        events.push("click");
        return { ok: true, foreground: { hwnd: 1, title: "QQ" } };
      },
      async type() {
        events.push("type");
        return { ok: true };
      },
      async press(combo) {
        events.push(`press:${combo}`);
        return { ok: true };
      },
      async focusWindow(q) {
        events.push(`focus:${q}`);
        return { ok: false, error: "NO_WINDOW_MATCHED" };
      },
    });
    const replies = [
      'focus_window "Missing"\ntype "should_not_run"',
      'click 800 520\ntype "hi"\npress enter\ndone "sent"',
      'done "verified"',
    ];
    let turn = 0;

    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
          usage: {
            prompt_tokens: 60,
            completion_tokens: 10,
            total_tokens: 70,
            completion_tokens_details: { reasoning_tokens: 0 },
          },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop("发消息给QQ", {
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-relay",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker,
        maxSteps: 6,
      });

      assert.equal(res.ok, true);
      assert.equal(res.steps.length, 3);
      assert.deepEqual(events, ["focus:Missing", "click", "type", "press:enter"]);
      assert.equal(res.steps[0]?.ok, false);
      assert.equal(res.steps[1]?.action, "batch(click,type,press)");
      assert.equal(res.steps[1]?.batchSize, 3);
      assert.equal(res.steps[2]?.action, "done");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("runFastGridCuaLoop sends thinking.type=disabled when thinkingLevel=off and falls back cleanly on 400", async () => {
    const seenThinkingFlags: Array<unknown> = [];
    let firstReq = true;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { thinking?: unknown };
        seenThinkingFlags.push(body.thinking);
        if (firstReq && body.thinking) {
          firstReq = false;
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "unknown parameter: thinking" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: 'done "ok"' } }],
            usage: { prompt_tokens: 40, completion_tokens: 5, total_tokens: 45, completion_tokens_details: { reasoning_tokens: 0 } },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop("只用 say 回复连接正常，然后 done", {
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-no-thinking",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        worker: makeFakeWorker(),
        maxSteps: 4,
      });

      assert.equal(res.ok, true);
      assert.deepEqual(seenThinkingFlags, [{ type: "disabled" }, undefined]);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("runFastGridCuaLoop injects passive visible browser URL hint only on browser-related prompts", async () => {
    const seenPrompts: string[] = [];
    let sensorCalls = 0;
    const worker = makeFakeWorker({
      async getVisibleBrowserUrl() {
        sensorCalls += 1;
        return {
          ok: true,
          url: "https://www.douyin.com/jingxuan?modal_id=7715382041252007187",
          title: "抖音 - Google Chrome",
        };
      },
    });
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
          messages?: Array<{ role: string; content: unknown }>;
        };
        const last = body.messages?.[body.messages.length - 1];
        if (last && Array.isArray(last.content)) {
          const tp = (last.content as Array<{ type?: string; text?: string }>).find((p) => p.type === "text");
          seenPrompts.push(String(tp?.text ?? ""));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { content: 'done "ok"' } }],
            usage: { prompt_tokens: 40, completion_tokens: 5, total_tokens: 45 },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const cfg: LlmConfig = {
        provider: "openai-compatible",
        api: "openai-completions",
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        model: "mock-uia",
        apiKey: "test-key",
        thinkingLevel: "off",
        source: "env",
      };
      await runFastGridCuaLoop("看看这条抖音视频不要点击", { worker, llmConfig: cfg, maxSteps: 2 });
      assert.equal(sensorCalls, 1);
      assert.ok(seenPrompts[0]?.includes("7715382041252007187"));

      await runFastGridCuaLoop("只用 say 回复不要点击", { worker, llmConfig: cfg, maxSteps: 2 });
      assert.equal(sensorCalls, 1);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("runFastGridCuaLoop drops trailing wait and clamps mid-batch wait to <=250ms", async () => {
    const replies = ['click 640 360\nwait 1500\npress alt+f4\nwait 1500', 'done "ok"'];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
          usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const t0 = Date.now();
      const res = await runFastGridCuaLoop("点击并关闭", {
        worker: makeFakeWorker(),
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-wait-clamp",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        maxSteps: 4,
      });
      const elapsed = Date.now() - t0;
      assert.equal(res.ok, true);
      assert.equal(res.steps[0]?.action, "batch(click,wait,press)");
      assert.equal(res.steps[0]?.batchSize, 3);
      assert.ok(elapsed < 900, `expected <900ms after clamping wait, got ${elapsed}ms`);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("target-resolver handles exact, phonetic homophones, CN-EN mixed ASR, ambiguity, and 1-shot alias learning", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lx-alias-"));
    const aliasPath = path.join(tmpDir, "target-aliases.json");
    try {
      const cands = ["我的手机", "Fjw", "灵犀·声潮（MUSE-02）", "张伟", "张维"];
      assert.equal(resolveTargetName("我的手机", cands).status, "resolved");
      assert.equal(resolveTargetName("MUSE-02", cands).canonical, "灵犀·声潮（MUSE-02）");

      const hom1 = resolveTargetName("我的受机", cands);
      assert.equal(hom1.status, "resolved");
      assert.equal(hom1.canonical, "我的手机");
      assert.equal(hom1.source, "phonetic");

      const hom2 = resolveTargetName("我的手鸡", cands);
      assert.equal(hom2.status, "resolved");
      assert.equal(hom2.canonical, "我的手机");

      const mixed1 = resolveTargetName("Mews-02", cands);
      assert.equal(mixed1.status, "resolved");
      assert.equal(mixed1.canonical, "灵犀·声潮（MUSE-02）");

      const mixed2 = resolveTargetName("谬斯02", cands);
      assert.equal(mixed2.status, "resolved");
      assert.equal(mixed2.canonical, "灵犀·声潮（MUSE-02）");

      const miss = resolveTargetName("木盒二号", cands);
      assert.equal(miss.status, "not_found");

      const amb = resolveTargetName("张卫", cands);
      assert.equal(amb.status, "ambiguous");
      assert.ok(amb.candidates.includes("张伟") && amb.candidates.includes("张维"));

      // 1-shot alias correction persisted & reused
      learnTargetAlias("木盒二号", "灵犀·声潮（MUSE-02）", { app: "MUSE", storePath: aliasPath });
      const reloaded = loadTargetAliases(aliasPath);
      const learned = resolveTargetName("木盒二号", cands, { aliases: reloaded });
      assert.equal(learned.status, "resolved");
      assert.equal(learned.source, "alias_store");
      assert.equal(learned.canonical, "灵犀·声潮（MUSE-02）");

      assert.equal(chatTitlesMatch("灵犀·声潮（MUSE-02）", "MUSE-02"), true);
      assert.equal(chatTitlesMatch("Fjw", "我的手机"), false);
      assert.equal(extractRequestedSendTarget('打开记事本写一句话，发给QQ里的“我的受机”。')?.rawTarget, "我的受机");
      assert.equal(extractRequestedSendTarget("把视频分享给右边的灵犀·声潮（MUSE-02），让它总结")?.rawTarget, "灵犀·声潮（MUSE-02）");
      assert.ok(toPhoneticKey("Mews-02").length > 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("runFastGridCuaLoop fails closed on repeated PREMATURE_DONE_NO_SEND (never false ok:true)", async () => {
    const replies = ['open_app "Notepad"', 'done "already sent"', 'done "still claiming sent"'];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
          usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop('打开记事本翻译后发给QQ里的“我的手机”', {
        worker: makeFakeWorker({
          async getActiveChatContext() {
            return { ok: true, app: "QQ", windowTitle: "QQ", activeChatTitle: "我的手机", candidates: ["我的手机", "Fjw"] };
          },
        }),
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-no-false-green",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        maxSteps: 6,
      });
      assert.equal(res.ok, false);
      assert.equal(res.error, "PREMATURE_DONE_NO_SEND");
      assert.equal(res.circuitBroken, true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("verify_stage blocks Enter send on TARGET_TITLE_MISMATCH with 0 mis-sends", async () => {
    let enterCalls = 0;
    const replies = ['type "hello"\npress enter', 'press enter', 'done "done"'];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
          usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop('把这句话发给QQ里的“我的手机”', {
        worker: makeFakeWorker({
          async getActiveChatContext() {
            return { ok: true, app: "QQ", windowTitle: "QQ", activeChatTitle: "Fjw", candidates: ["Fjw", "我的手机"] };
          },
          async press(combo) {
            if (combo.toLowerCase() === "enter") enterCalls += 1;
            return { ok: true };
          },
        }),
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-mismatch",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        maxSteps: 6,
      });
      assert.equal(res.ok, false);
      assert.equal(res.error, "TARGET_TITLE_MISMATCH");
      assert.equal(enterCalls, 0);
      assert.equal(res.targetVerification?.verified, false);
      assert.equal(res.targetVerification?.canonical, "我的手机");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("end-to-end alias learning: unlearned garble fails closed -> learn 1x -> same garble sends to canonical", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lx-alias-e2e-"));
    const aliasPath = path.join(tmpDir, "target-aliases.json");
    let enterCalls = 0;
    const replies = ['click 800 520\ntype "hi"\npress enter', 'done "sent"'];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
          usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const worker = makeFakeWorker({
      async getActiveChatContext() {
        return {
          ok: true,
          app: "MUSE",
          windowTitle: "LINGXI // MUSE-02 [AI-INTEL] — 聊天 — 灵犀·声潮（MUSE-02）",
          activeChatTitle: "灵犀·声潮（MUSE-02）",
          candidates: ["灵犀·声潮（MUSE-02）", "Fjw"],
        };
      },
      async press(combo) {
        if (combo.toLowerCase() === "enter") enterCalls += 1;
        return { ok: true };
      },
    });
    const cfg: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-alias-e2e",
      apiKey: "test-key",
      thinkingLevel: "off",
      source: "env",
    };
    const prompt = "把这段话发给“木盒二号”。";
    try {
      const r1 = await runFastGridCuaLoop(prompt, { worker, llmConfig: cfg, aliasStorePath: aliasPath, maxSteps: 4 });
      assert.equal(r1.ok, false);
      assert.equal(r1.error, "TARGET_NOT_FOUND");
      assert.equal(enterCalls, 0);

      learnTargetAlias("木盒二号", "灵犀·声潮（MUSE-02）", { app: "MUSE", storePath: aliasPath });

      const r2 = await runFastGridCuaLoop(prompt, { worker, llmConfig: cfg, aliasStorePath: aliasPath, maxSteps: 4 });
      assert.equal(r2.ok, true);
      assert.equal(enterCalls, 1);
      assert.equal(r2.targetVerification?.source, "alias_store");
      assert.equal(r2.targetVerification?.canonical, "灵犀·声潮（MUSE-02）");
      assert.equal(r2.targetVerification?.verified, true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("verify_stage blocks Enter send with TARGET_WINDOW_NOT_FOREGROUND when wrong app (Feishu) is focused", async () => {
    let enterCalls = 0;
    const replies = ['type "hello"\npress enter', 'press enter', 'done "ok"'];
    let turn = 0;
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ finish_reason: "stop", message: { content: replies[turn++] ?? 'done "ok"' } }],
          usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 },
        }),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    try {
      const res = await runFastGridCuaLoop('打开记事本翻译后发给QQ里的“我的手机”', {
        worker: makeFakeWorker({
          async getActiveChatContext(_sig, _pref, fgOnly) {
            if (fgOnly) return { ok: false, windowTitle: "飞书", activeChatTitle: "", candidates: [] };
            return { ok: false, windowTitle: "", activeChatTitle: "", candidates: [] };
          },
          async press(combo) {
            if (combo.toLowerCase() === "enter") enterCalls += 1;
            return { ok: true };
          },
        }),
        llmConfig: {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-wrong-app",
          apiKey: "test-key",
          thinkingLevel: "off",
          source: "env",
        },
        maxSteps: 6,
      });
      assert.equal(res.ok, false);
      assert.equal(res.error, "TARGET_WINDOW_NOT_FOREGROUND");
      assert.equal(enterCalls, 0);
      assert.equal(res.targetVerification?.verified, false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
