import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { after, describe, it } from "node:test";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
  applyApprovedDeliveryFlags,
  normalizeDesktopIntent,
} from "../src/desktop/action-compiler.ts";
import {
  AgentDesktopClient,
  attachReceipt,
  DEFAULT_AGENT_DESKTOP_PATH,
  parseEnvelope,
} from "../src/desktop/agent-desktop-client.ts";
import {
  executeFastDesktopIntent,
  parseFastDesktopIntent,
} from "../src/desktop/fast-intent.ts";
import {
  annotateCrosshairOnPng,
  VisualGroundingSession,
} from "../src/desktop/visual-grounding.ts";
import {
  launchResolvedWindowsTarget,
  resolveWindowsAppTarget,
} from "../src/desktop/win-app-launch.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunOptions, DesktopRunner } from "../src/gate/types.ts";
import type { LlmConfig } from "../src/harness/llm-config.ts";
import { createDesktopExtension, RunLoopGuard } from "../src/harness/pi-desktop-extension.ts";

const TEST_AUDIT_LOG = "F:\\新灵犀-新起跑\\logs\\test-desktop-coverage-audit.jsonl";
const TMP_ROOT = "F:\\新灵犀-新起跑\\logs\\test-desktop-coverage-tmp";

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeTinyPng(width = 64, height = 64): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const stride = width * 3;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    raw[y * (1 + stride)] = 0;
  }
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

after(() => {
  fs.rmSync(TEST_AUDIT_LOG, { force: true });
  fs.rmSync(TMP_ROOT, { recursive: true, force: true });
});

describe("AgentDesktopClient orchestration, fallbacks, cursor overlay & parsing", () => {
  it("parseEnvelope handles valid JSON, malformed JSON with/without error, and missing ok field", () => {
    const okEnv = parseEnvelope(
      "status",
      JSON.stringify({ version: "2.7", ok: true, command: "status", data: { ready: true } }),
      "",
      0,
      null,
    );
    assert.equal(okEnv.ok, true);
    assert.equal(okEnv.version, "2.7");
    assert.deepEqual(okEnv.data, { ready: true });

    const errWithExec = parseEnvelope("snapshot", "not-json", "boom", 1, new Error("spawn fail"));
    assert.equal(errWithExec.ok, false);
    assert.equal(errWithExec.error?.code, "CLIENT_PARSE_ERROR");
    assert.ok(errWithExec.error?.message?.includes("spawn fail"));

    const errNoExec = parseEnvelope("snapshot", "{broken", "", 1, null);
    assert.equal(errNoExec.ok, false);
    assert.equal(errNoExec.error?.code, "CLIENT_PARSE_ERROR");

    const missingOk = parseEnvelope("status", JSON.stringify({ data: 123 }), "", 0, null);
    assert.equal(missingOk.ok, false);
    assert.equal(missingOk.error?.code, "CLIENT_PARSE_ERROR");
  });

  it("enableAiCursorOverlay starts session once under concurrency, propagates sessionId, and disposes idempotently", async () => {
    const calls: Array<{ command: string; args: string[]; sessionId: string | null }> = [];
    const client = new AgentDesktopClient({
      enableAiCursorOverlay: true,
      cursorLabel: "AI",
      execRawOverride: async (command, args, _opts, ctx) => {
        calls.push({ command, args, sessionId: ctx.sessionId });
        if (command === "session" && args[0] === "start") {
          await new Promise((r) => setTimeout(r, 15));
          return { ok: true, command, data: { session_id: "sess-overlay-1" } };
        }
        return { ok: true, command, data: {} };
      },
    });

    await Promise.all([
      client.run("click", ["@s1:e1"]),
      client.run("click", ["@s1:e2"]),
    ]);

    const starts = calls.filter((c) => c.command === "session" && c.args[0] === "start");
    const enables = calls.filter((c) => c.command === "cursor-overlay" && c.args[0] === "enable");
    assert.equal(starts.length, 1);
    assert.equal(enables.length, 1);
    assert.ok(enables[0].args.includes("sess-overlay-1"));
    assert.ok(enables[0].args.includes("0.5"));

    const clicks = calls.filter((c) => c.command === "click");
    assert.equal(clicks.length, 2);
    assert.equal(clicks[0].sessionId, "sess-overlay-1");
    assert.equal(clicks[1].sessionId, "sess-overlay-1");

    await client.dispose();
    await client.dispose();
    const ends = calls.filter((c) => c.command === "session" && c.args[0] === "end");
    assert.equal(ends.length, 1);
    assert.deepEqual(ends[0].args, ["end", "--session", "sess-overlay-1"]);
  });

  it("auto-focuses targetWindow before press --headed, uses window cache, and skips unknown titles", async () => {
    const calls: Array<{ command: string; args: string[] }> = [];
    const client = new AgentDesktopClient({
      execRawOverride: async (command, args) => {
        calls.push({ command, args });
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: [{ id: "w-999", title: "无标题 - 记事本", app: "notepad.exe" }],
          };
        }
        return { ok: true, command };
      },
    });

    await client.run("press", ["--headed", "ctrl+z"], { targetWindow: "记事本" });
    await client.run("press", ["--headed", "ctrl+s"], { targetWindow: "记事本" });
    await client.run("press", ["--headed", "esc"], { targetWindow: "NonExistentAppXYZ" });

    assert.deepEqual(calls, [
      { command: "list-windows", args: [] },
      { command: "focus-window", args: ["--headed", "--window-id", "w-999"] },
      { command: "press", args: ["--headed", "ctrl+z"] },
      { command: "focus-window", args: ["--headed", "--window-id", "w-999"] },
      { command: "press", args: ["--headed", "ctrl+s"] },
      { command: "list-windows", args: [] },
      { command: "press", args: ["--headed", "esc"] },
    ]);
  });

  it("caches refs from snapshot/find and executes coordinate click/type fallbacks with --headed", async () => {
    const calls: Array<{ command: string; args: string[]; stdin?: string }> = [];
    const client = new AgentDesktopClient({
      execRawOverride: async (command, args, opts) => {
        calls.push({ command, args, ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}) });
        if (command === "snapshot") {
          return {
            ok: true,
            command,
            data: {
              tree: {
                ref_id: "@s1:e1",
                name: "发送按钮",
                bounds: { x: 100, y: 200, width: 60, height: 40 },
              },
            },
          };
        }
        if (command === "click" && args[0] === "@s1:e1") {
          return { ok: false, command, error: { code: "AMBIGUOUS_TARGET", message: "ambiguous" } };
        }
        if (command === "type" && args[0] === "@s2:e5") {
          return { ok: false, command, error: { code: "ACTION_FAILED", message: "failed" } };
        }
        if (command === "get" && args[0] === "@s2:e5") {
          return {
            ok: true,
            command,
            data: { value: { x: 300, y: 500, width: 100, height: 40 } },
          };
        }
        return { ok: true, command };
      },
    });

    await client.run("snapshot", ["--window-id=w-100"]);
    const clickRes = await client.run("click", ["@s1:e1"]);
    assert.equal(clickRes.ok, true);
    assert.deepEqual(clickRes.data, {
      ref: "@s1:e1",
      fallback: "coordinate-mouse-click",
      x: 130,
      y: 220,
      windowId: "w-100",
      originalError: "AMBIGUOUS_TARGET",
    });

    const typeRes = await client.run("type", ["@s2:e5", "中文测试"]);
    assert.equal(typeRes.ok, true);
    assert.deepEqual(typeRes.data, {
      ref: "@s2:e5",
      fallback: "coordinate-clipboard-paste",
      x: 350,
      y: 520,
      textLength: 4,
      originalError: "ACTION_FAILED",
    });

    assert.ok(
      calls.some(
        (c) =>
          c.command === "focus-window" &&
          c.args[0] === "--headed" &&
          c.args[1] === "--window-id" &&
          c.args[2] === "w-100",
      ),
    );
    const clip = calls.find((c) => c.command === "clipboard-set");
    assert.ok(clip);
    assert.equal(clip.stdin, "中文测试");
    assert.deepEqual(clip.args, ["--headed", "--stdin"]);
  });

  it("blocks dangerous launch fallback and reports CLIENT_PARSE_ERROR for missing executable", async () => {
    const blockedClient = new AgentDesktopClient({
      execRawOverride: async (command) => ({
        ok: false,
        command,
        error: { code: "APP_NOT_FOUND", message: "missing" },
      }),
    });
    const blocked = await blockedClient.run("launch", ["powershell"]);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.error?.code, "LAUNCH_BLOCKED");

    const badBinClient = new AgentDesktopClient("F:\\__lingxi_no_such_bin__\\agent-desktop.exe");
    const spawnErr = await badBinClient.run("status", []);
    assert.equal(spawnErr.ok, false);
    assert.equal(spawnErr.error?.code, "CLIENT_PARSE_ERROR");
  });
});

describe("win-app-launch shortcut resolution, process probe & safety blocks", () => {
  it("handles empty query, direct file path, nested shortcuts, uninstaller skipping, and missing dirs", async () => {
    const empty = await resolveWindowsAppTarget("   ");
    assert.equal(empty.ok, false);
    assert.equal(empty.reason, "Empty app name");

    const base = path.join(TMP_ROOT, "shortcuts");
    const nested = path.join(base, "vendor", "sub");
    fs.mkdirSync(nested, { recursive: true });
    const directFile = path.join(base, "sample.txt");
    fs.writeFileSync(directFile, "ok", "utf8");
    fs.writeFileSync(path.join(nested, "Uninstall MyCustomApp.lnk"), "x", "utf8");
    fs.writeFileSync(path.join(nested, "卸载微信.lnk"), "x", "utf8");
    const targetLnk = path.join(nested, "MyCustomApp Pro.lnk");
    fs.writeFileSync(targetLnk, "x", "utf8");

    const direct = await resolveWindowsAppTarget(directFile);
    assert.equal(direct.ok, true);
    assert.equal(direct.target?.source, "direct-path");

    const subMatch = await resolveWindowsAppTarget("MyCustomApp", {
      shortcutDirs: [path.join(TMP_ROOT, "does-not-exist"), base],
      skipProcessProbe: true,
    });
    assert.equal(subMatch.ok, true);
    assert.equal(subMatch.target?.path, targetLnk);
    assert.equal(subMatch.target?.source, "shortcut");

    await assert.rejects(
      () =>
        launchResolvedWindowsTarget({
          path: "C:\\Windows\\System32\\powershell.exe",
          source: "direct-path",
          matchedName: "powershell.exe",
        }),
      /blocked/i,
    );
    await assert.rejects(
      () =>
        launchResolvedWindowsTarget({
          path: "F:\\新灵犀开发\\源码\\foo.exe",
          source: "direct-path",
          matchedName: "foo.exe",
        }),
      /redline/i,
    );
  });

  if (process.platform === "win32") {
    it("probes running process for node and returns ok=false cleanly for nonexistent app", async () => {
      const nodeRes = await resolveWindowsAppTarget("node", {
        shortcutDirs: [],
        skipProcessProbe: false,
      });
      assert.equal(nodeRes.ok, true);
      assert.equal(nodeRes.target?.source, "running-process");

      const missRes = await resolveWindowsAppTarget("__lingxi_nonexistent_app_xyz__", {
        shortcutDirs: [],
        skipProcessProbe: false,
      });
      assert.equal(missRes.ok, false);
    });
  }
});

describe("pi-desktop-extension error paths, pressEnter, batch modes & tool_call guard", () => {
  function mountExtension(opts: {
    runner: DesktopRunner;
    getLlmConfig?: () => LlmConfig | null;
    visualSession?: VisualGroundingSession;
  }) {
    const tools = new Map<string, ToolDefinition<any, any, any>>();
    let toolCallHook: ((event: { toolName: string; input?: unknown }) => Promise<unknown>) | null =
      null;
    const mockPi = {
      registerTool(def: ToolDefinition<any, any, any>) {
        tools.set(def.name, def);
      },
      on(eventName: string, handler: (event: { toolName: string; input?: unknown }) => Promise<unknown>) {
        if (eventName === "tool_call") toolCallHook = handler;
      },
    } as unknown as ExtensionAPI;

    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click", "type", "press"],
      fullDesktopControl: true,
      auditLogPath: TEST_AUDIT_LOG,
    });

    createDesktopExtension({
      gate,
      runner: opts.runner,
      getLlmConfig: opts.getLlmConfig,
      visualSession: opts.visualSession,
    })(mockPi);

    const invoke = (name: string, params: Record<string, unknown>, signal?: AbortSignal) => {
      const tool = tools.get(name);
      assert.ok(tool, `Tool ${name} not registered`);
      return tool.execute("tid", params, signal, undefined, undefined as any) as Promise<{
        content: Array<{ text: string }>;
        details?: { blocked?: boolean; aborted?: boolean; results?: Array<Record<string, unknown>> };
      }>;
    };

    return { invoke, toolCallHook };
  }

  it("handles screen_locate & visual_verify blocked, unconfigured, missing session, and exception branches", async () => {
    const runner: DesktopRunner = {
      async run(command) {
        return { ok: true, command };
      },
    };
    const uncfg = mountExtension({ runner });
    const locBlocked = await uncfg.invoke("desktop_screen_locate", {
      target: "sk-1234567890abcdefghijklmnop",
      targetWindow: "F:\\新灵犀开发\\源码",
    });
    assert.equal(locBlocked.details?.blocked, true);

    const locNoLlm = JSON.parse(
      (await uncfg.invoke("desktop_screen_locate", { target: "按钮" })).content[0].text,
    ) as { error?: string };
    assert.equal(locNoLlm.error, "LLM_UNCONFIGURED");

    const verBlocked = await uncfg.invoke("desktop_visual_verify", {
      expectation: "ok",
      targetWindow: "F:\\新灵犀开发\\源码",
    });
    assert.equal(verBlocked.details?.blocked, true);

    const verNoLlm = JSON.parse(
      (await uncfg.invoke("desktop_visual_verify", { expectation: "ok" })).content[0].text,
    ) as { error?: string };
    assert.equal(verNoLlm.error, "LLM_UNCONFIGURED");

    const fakeCfg: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:1/v1",
      model: "mock",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };
    const noVisual = mountExtension({ runner, getLlmConfig: () => fakeCfg });
    assert.equal(
      JSON.parse((await noVisual.invoke("desktop_screen_locate", { target: "按钮" })).content[0].text).error,
      "VISUAL_SESSION_UNAVAILABLE",
    );
    assert.equal(
      JSON.parse((await noVisual.invoke("desktop_visual_verify", { expectation: "ok" })).content[0].text).error,
      "VISUAL_SESSION_UNAVAILABLE",
    );

    const throwingVisual = {
      async locateTargetOnScreen() {
        throw new Error("vision boom");
      },
      async verifyScreenWithVision() {
        throw new Error("verify boom");
      },
    } as unknown as VisualGroundingSession;
    const withThrow = mountExtension({
      runner,
      getLlmConfig: () => fakeCfg,
      visualSession: throwingVisual,
    });
    assert.equal(
      JSON.parse((await withThrow.invoke("desktop_screen_locate", { target: "按钮" })).content[0].text).error,
      "vision boom",
    );
    assert.equal(
      JSON.parse((await withThrow.invoke("desktop_visual_verify", { expectation: "ok" })).content[0].text).error,
      "verify boom",
    );
  });

  it("handles desktop_type_at with windowId + pressEnter and all 3 stage failures", async () => {
    const calls: Array<{ command: string; args: string[] }> = [];
    const okRunner: DesktopRunner = {
      async run(command, args = []) {
        calls.push({ command, args });
        return { ok: true, command };
      },
    };
    const ext = mountExtension({ runner: okRunner });
    const res = JSON.parse(
      (
        await ext.invoke("desktop_type_at", {
          x: 100,
          y: 200,
          text: "你好",
          windowId: "w-55",
          pressEnter: true,
        })
      ).content[0].text,
    ) as { ok: boolean; enterPressed: boolean };
    assert.equal(res.ok, true);
    assert.equal(res.enterPressed, true);
    assert.ok(calls.some((c) => c.command === "focus-window" && c.args.includes("--headed") && c.args.includes("w-55")));
    assert.ok(calls.some((c) => c.command === "press" && c.args.includes("--force") && c.args.includes("return")));

    for (const [failCmd, expectedStage] of [
      ["mouse-click", "mouse-click"],
      ["clipboard-set", "clipboard-set"],
      ["press", "paste-ctrl-v"],
    ] as const) {
      const failExt = mountExtension({
        runner: {
          async run(command) {
            if (command === failCmd) {
              return { ok: false, command, error: { code: "MOCK_FAIL", message: "fail" } };
            }
            return { ok: true, command };
          },
        },
      });
      const out = JSON.parse(
        (await failExt.invoke("desktop_type_at", { x: 1, y: 2, text: "hi" })).content[0].text,
      ) as { ok: boolean; stage?: string };
      assert.equal(out.ok, false);
      assert.equal(out.stage, expectedStage);
    }
  });

  it("handles desktop_batch stopOnError true/false, waitMs, and tool_call guard hook", async () => {
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "minimize") {
          return { ok: false, command, error: { code: "ERR_MIN", message: "nope" } };
        }
        return { ok: true, command };
      },
    };
    const ext = mountExtension({ runner });

    const stopped = JSON.parse(
      (
        await ext.invoke("desktop_batch", {
          steps: [
            { command: "list-windows", waitMs: 5 },
            { command: "minimize" },
            { command: "status" },
          ],
          stopOnError: true,
        })
      ).content[0].text,
    ) as { ok: boolean; completedSteps: number };
    assert.equal(stopped.ok, false);
    assert.equal(stopped.completedSteps, 2);

    const continued = JSON.parse(
      (
        await ext.invoke("desktop_batch", {
          steps: [
            { command: "press", key: "Delete" },
            { command: "minimize" },
            { command: "status" },
          ],
          stopOnError: false,
        })
      ).content[0].text,
    ) as { ok: boolean; blocked: boolean; completedSteps: number };
    assert.equal(continued.ok, false);
    assert.equal(continued.blocked, true);
    assert.equal(continued.completedSteps, 3);

    assert.ok(ext.toolCallHook);
    assert.equal(
      (await ext.toolCallHook({ toolName: "bash", input: { cmd: "echo sk-1234567890abcdefghijklmnop" } }) as { block?: boolean })?.block,
      true,
    );
    assert.equal(
      (await ext.toolCallHook({ toolName: "write", input: { path: "F:\\新灵犀开发\\源码\\x.ts" } }) as { block?: boolean })?.block,
      true,
    );
    assert.equal(
      (await ext.toolCallHook({ toolName: "powershell", input: { cmd: "agent-desktop status" } }) as { block?: boolean })?.block,
      true,
    );
    assert.equal(
      await ext.toolCallHook({ toolName: "bash", input: { cmd: "echo hello" } }),
      undefined,
    );
    assert.equal(
      await ext.toolCallHook({ toolName: "desktop_observe", input: { command: "status" } }),
      undefined,
    );
  });
});

describe("visual-grounding error & edge branches", () => {
  it("covers found=false, invalid JSON, non-finite coords, fenced JSON, HTTP 500, capture errors, and non-PNG", async () => {
    const imgDir = path.join(TMP_ROOT, "vision");
    fs.mkdirSync(imgDir, { recursive: true });
    const imgPath = path.join(imgDir, "frame.png");
    fs.writeFileSync(imgPath, makeTinyPng(64, 64));

    const notPng = Buffer.from("hello world");
    assert.equal(annotateCrosshairOnPng(notPng, 10, 10), notPng);
    const clamped = annotateCrosshairOnPng(makeTinyPng(64, 64), -50, 999);
    assert.ok(clamped.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));

    let replyMode: "not-found" | "bad-json" | "bad-coords" | "verify-fenced" | "verify-bad" | "http-500" = "not-found";
    const server = http.createServer((_req, res) => {
      if (replyMode === "http-500") {
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("boom");
        return;
      }
      const textMap = {
        "not-found": '{"found":false,"confidence":"low","description":"none"}',
        "bad-json": "not valid json at all",
        "bad-coords": '{"found":true,"x":"oops","y":500}',
        "verify-fenced": '```json\n{"verified":false,"observed":"文字在搜索栏","warning":"误填顶部搜索栏"}\n```',
        "verify-bad": "nope",
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: textMap[replyMode] } }],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as { port: number };
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${addr.port}/v1`,
      model: "mock-vision",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    const runner: DesktopRunner = {
      async run(command): Promise<DesktopEnvelope> {
        if (command === "screenshot") {
          return { ok: true, command, data: { data: tinyPngB64, width: 64, height: 64 } };
        }
        return { ok: true, command };
      },
    };
    const session = new VisualGroundingSession();

    try {
      replyMode = "not-found";
      const nf = await session.locateTargetOnScreen({ target: "x", runner, llmConfig });
      assert.equal(nf.ok, true);
      assert.equal(nf.found, false);

      replyMode = "bad-json";
      const bj = await session.locateTargetOnScreen({ target: "x", runner, llmConfig });
      assert.equal(bj.ok, false);
      assert.ok(bj.error?.startsWith("INVALID_VISION_JSON"));

      replyMode = "bad-coords";
      const bc = await session.locateTargetOnScreen({ target: "x", runner, llmConfig });
      assert.equal(bc.ok, false);
      assert.equal(bc.error, "INVALID_COORDS");

      replyMode = "verify-fenced";
      const vf = await session.verifyScreenWithVision({ expectation: "ok", runner, llmConfig });
      assert.equal(vf.ok, true);
      assert.equal(vf.verified, false);
      assert.equal(vf.warning, "误填顶部搜索栏");

      replyMode = "verify-bad";
      const vb = await session.verifyScreenWithVision({ expectation: "ok", runner, llmConfig });
      assert.equal(vb.ok, false);
      assert.ok(vb.error?.startsWith("INVALID_VERIFY_JSON"));

      replyMode = "http-500";
      await assert.rejects(() => session.locateTargetOnScreen({ target: "x", runner, llmConfig }));

      await assert.rejects(() =>
        session.locateTargetOnScreen({
          target: "x",
          runner: { async run(cmd) { return { ok: false, command: cmd, error: { code: "NO_CAP" } }; } },
          llmConfig,
        }),
      );
      await assert.rejects(() =>
        session.locateTargetOnScreen({
          target: "x",
          runner: { async run(cmd) { return { ok: true, command: cmd, data: { data: "" } }; } },
          llmConfig,
        }),
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("action-compiler remaining edge branches", () => {
  it("handles --x=/--y=, pair string, preserved flags, stripping conflicting coords, close-app, headless press, and clipboard image", () => {
    assert.deepEqual(
      normalizeDesktopIntent({ command: "click", args: ["--button", "right", "--x=100", "--y=200"] }),
      { command: "mouse-click", args: ["--button", "right", "--xy", "100,200"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "click", args: ["320,480"] }),
      { command: "mouse-click", args: ["--xy", "320,480"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "mouse-click", x: 10, y: 20, args: ["--x", "1", "--y", "2", "--xy=3,4"] }),
      { command: "mouse-click", args: ["--xy", "10,20"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "close-app", targetApp: "notepad.exe" }),
      { command: "close-app", args: ["notepad.exe"] },
    );
    assert.deepEqual(
      applyApprovedDeliveryFlags(
        normalizeDesktopIntent({ command: "press", windowId: "w-1", args: ["--window-id", "w-1"], key: "return" }),
        { fullDesktopControl: true },
      ),
      { command: "press", args: ["--force", "--window-id", "w-1", "return"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "clipboard-set", args: ["--image", "a.png"] }),
      { command: "clipboard-set", args: ["--image", "a.png"] },
    );
  });
});

describe("Completion receipts, fail-closed gating, and abort-safe stop", () => {
  function mountWithClient(client: DesktopRunner, confirmHandler?: () => Promise<boolean> | boolean) {
    const tools = new Map<string, ToolDefinition<any, any, any>>();
    const mockPi = {
      registerTool(def: ToolDefinition<any, any, any>) {
        tools.set(def.name, def);
      },
      on() {},
    } as unknown as ExtensionAPI;
    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click", "type", "press", "focus-window", "mouse-click", "clipboard-set"],
      fullDesktopControl: true,
      auditLogPath: TEST_AUDIT_LOG,
      ...(confirmHandler ? { confirmHandler } : {}),
    });
    createDesktopExtension({ gate, runner: client })(mockPi);
    const invoke = (name: string, params: Record<string, unknown>, signal?: AbortSignal) => {
      const tool = tools.get(name);
      assert.ok(tool, `Tool ${name} not registered`);
      return tool.execute("tid", params, signal, undefined, undefined as any) as Promise<{
        content: Array<{ text: string }>;
        details?: { blocked?: boolean; aborted?: boolean; results?: Array<Record<string, unknown>> };
      }>;
    };
    return { gate, invoke };
  }

  it("Receipt test 1: waits for delayed click completion receipt before pasting and routes event wait to runner", async () => {
    const timeline: Array<{ command: string; args: string[]; startMs: number; endMs: number }> = [];
    const client = new AgentDesktopClient({
      execRawOverride: async (command, args) => {
        const startMs = Date.now();
        if (command === "mouse-click") {
          await new Promise((r) => setTimeout(r, 180));
        }
        const endMs = Date.now();
        timeline.push({ command, args, startMs, endMs });
        return { ok: true, command, data: { disposition: { delivery: "delivered" } } };
      },
    });
    const { invoke } = mountWithClient(client);

    const out = JSON.parse(
      (
        await invoke("desktop_type_at", {
          x: 120,
          y: 240,
          text: "回执测试",
          windowId: "w-10",
          pressEnter: true,
        })
      ).content[0].text,
    ) as {
      ok: boolean;
      enterPressed: boolean;
      receipts: Array<{ stage: string; receipt?: { delivered: boolean; durationMs: number; delivery?: string } }>;
    };

    assert.equal(out.ok, true);
    assert.equal(out.enterPressed, true);
    assert.equal(out.receipts.length, 5);
    const clickEntry = timeline.find((e) => e.command === "mouse-click");
    const clipEntry = timeline.find((e) => e.command === "clipboard-set");
    assert.ok(clickEntry && clipEntry);
    assert.ok(clipEntry.startMs >= clickEntry.endMs, "clipboard-set must wait until mouse-click finishes");
    const clickReceipt = out.receipts.find((r) => r.stage === "mouse-click")?.receipt;
    assert.equal(clickReceipt?.delivered, true);
    assert.equal(clickReceipt?.delivery, "delivered");
    assert.ok((clickReceipt?.durationMs ?? 0) >= 150, `Expected durationMs >= 150, got ${clickReceipt?.durationMs}`);

    const batchOut = JSON.parse(
      (
        await invoke("desktop_batch", {
          steps: [{ command: "wait", args: ["--window", "记事本", "--timeout", "1000"] }],
        })
      ).content[0].text,
    ) as { ok: boolean; results: Array<{ command: string; ok: boolean; receipt?: { delivered: boolean } }> };
    assert.equal(batchOut.ok, true);
    assert.equal(batchOut.results[0].receipt?.delivered, true);
    const waitCall = timeline.find((e) => e.command === "wait");
    assert.ok(waitCall, "Condition wait must invoke runner.run('wait', ...) instead of local sleep");
    assert.deepEqual(waitCall.args, ["--window", "记事本", "--timeout", "1000"]);
  });

  it("Receipt test 2: fails closed on focus-window error and non-delivered disposition without running trailing actions", async () => {
    const focusFailCalls: string[] = [];
    const focusFailClient = new AgentDesktopClient({
      execRawOverride: async (command) => {
        focusFailCalls.push(command);
        if (command === "focus-window") {
          return { ok: false, command, error: { code: "WINDOW_NOT_FOUND", message: "missing" } };
        }
        return { ok: true, command };
      },
    });
    const focusExt = mountWithClient(focusFailClient);
    const focusOut = JSON.parse(
      (
        await focusExt.invoke("desktop_type_at", {
          x: 100,
          y: 200,
          text: "不应粘贴",
          windowId: "w-missing",
        })
      ).content[0].text,
    ) as { ok: boolean; stage?: string };
    assert.equal(focusOut.ok, false);
    assert.equal(focusOut.stage, "focus-window");
    assert.deepEqual(focusFailCalls, ["focus-window"]);

    const notDeliveredCalls: string[] = [];
    const notDeliveredClient = new AgentDesktopClient({
      execRawOverride: async (command) => {
        notDeliveredCalls.push(command);
        if (command === "mouse-click") {
          return { ok: true, command, data: { disposition: { delivery: "not_delivered" } } };
        }
        return { ok: true, command };
      },
    });
    const ndDirect = await notDeliveredClient.run("mouse-click", ["--headed", "--xy", "50,50"]);
    assert.equal(ndDirect.ok, false);
    assert.equal(ndDirect.errorCode, "NOT_DELIVERED");
    assert.equal(ndDirect.receipt?.delivered, false);

    notDeliveredCalls.length = 0;
    const ndExt = mountWithClient(notDeliveredClient);
    const ndTypeOut = JSON.parse(
      (
        await ndExt.invoke("desktop_type_at", {
          x: 50,
          y: 50,
          text: "不应输入",
          pressEnter: true,
        })
      ).content[0].text,
    ) as { ok: boolean; stage?: string; error?: string };
    assert.equal(ndTypeOut.ok, false);
    assert.equal(ndTypeOut.stage, "mouse-click");
    assert.equal(ndTypeOut.error, "NOT_DELIVERED");
    assert.deepEqual(notDeliveredCalls, ["mouse-click"]);

    notDeliveredCalls.length = 0;
    const ndBatchOut = JSON.parse(
      (
        await ndExt.invoke("desktop_batch", {
          steps: [
            { command: "mouse-click", x: 50, y: 50 },
            { command: "press", key: "return" },
          ],
          stopOnError: true,
        })
      ).content[0].text,
    ) as { ok: boolean; completedSteps: number; results: Array<{ ok: boolean }> };
    assert.equal(ndBatchOut.ok, false);
    assert.equal(ndBatchOut.completedSteps, 1);
    assert.equal(ndBatchOut.results[0].ok, false);
    assert.deepEqual(notDeliveredCalls, ["mouse-click"]);
  });

  it("Receipt test 3: abort signal stops batch/type/gate with zero trailing actions and aborts real agent-desktop wait", async () => {
    const batchCalls: string[] = [];
    const batchClient = new AgentDesktopClient({
      execRawOverride: async (command) => {
        batchCalls.push(command);
        await new Promise((r) => setTimeout(r, 80));
        return { ok: true, command };
      },
    });
    const batchExt = mountWithClient(batchClient);
    const batchAc = new AbortController();
    setTimeout(() => batchAc.abort(), 20);
    const batchOut = JSON.parse(
      (
        await batchExt.invoke(
          "desktop_batch",
          {
            steps: [
              { command: "mouse-click", x: 10, y: 20 },
              { command: "clipboard-set", text: "abc" },
              { command: "press", key: "ctrl+v" },
              { command: "press", key: "return" },
            ],
            stopOnError: false,
          },
          batchAc.signal,
        )
      ).content[0].text,
    ) as { ok: boolean; aborted: boolean; completedSteps: number };
    assert.equal(batchOut.ok, false);
    assert.equal(batchOut.aborted, true);
    assert.equal(batchCalls.length, 1);
    assert.equal(batchOut.completedSteps, 1);

    const typeCalls: string[] = [];
    const typeClient = new AgentDesktopClient({
      execRawOverride: async (command) => {
        typeCalls.push(command);
        await new Promise((r) => setTimeout(r, 80));
        return { ok: true, command };
      },
    });
    const typeExt = mountWithClient(typeClient);
    const typeAc = new AbortController();
    setTimeout(() => typeAc.abort(), 20);
    const typeOut = JSON.parse(
      (
        await typeExt.invoke(
          "desktop_type_at",
          { x: 10, y: 20, text: "不应发送", pressEnter: true },
          typeAc.signal,
        )
      ).content[0].text,
    ) as { ok: boolean; aborted: boolean };
    assert.equal(typeOut.ok, false);
    assert.equal(typeOut.aborted, true);
    assert.deepEqual(typeCalls, ["mouse-click"]);

    let confirmCalled = false;
    let runnerCalled = false;
    const gateOnly = mountWithClient(
      {
        async run(command) {
          runnerCalled = true;
          return { ok: true, command };
        },
      },
      async () => {
        confirmCalled = true;
        return true;
      },
    );
    const preAborted = new AbortController();
    preAborted.abort();
    const gatedRes = await gateOnly.gate.execute(
      { command: "press", key: "Delete", signal: preAborted.signal, source: "test:pre-abort" },
      {
        async run(command) {
          runnerCalled = true;
          return { ok: true, command };
        },
      },
    );
    assert.equal(confirmCalled, false);
    assert.equal(runnerCalled, false);
    assert.equal(gatedRes.decision.allowed, false);
    assert.equal(gatedRes.result?.aborted, true);
    assert.equal(gatedRes.result?.receipt?.delivered, false);

    if (fs.existsSync(DEFAULT_AGENT_DESKTOP_PATH)) {
      const realClient = new AgentDesktopClient();
      const realAc = new AbortController();
      const startedAt = Date.now();
      setTimeout(() => realAc.abort(), 100);
      const waitRes = await realClient.run("wait", ["5000"], { signal: realAc.signal });
      const elapsed = Date.now() - startedAt;
      assert.ok(elapsed < 2000, `Expected real wait abort in <2000ms, took ${elapsed}ms`);
      assert.equal(waitRes.ok, false);
      assert.equal(waitRes.aborted, true);
      assert.equal(waitRes.error && typeof waitRes.error === "object" ? waitRes.error.code : undefined, "ABORTED");
      assert.equal(waitRes.receipt?.delivered, false);
    }
  });

  it("Test 16: parseFastDesktopIntent matches single-step commands and defers multi-step prompts to LLM", () => {
    assert.deepEqual(parseFastDesktopIntent("打开QQ"), {
      kind: "launch",
      appName: "QQ",
      aliases: ["QQ", "QQNT", "腾讯QQ"],
    });
    assert.deepEqual(parseFastDesktopIntent("帮我打开一下记事本！"), {
      kind: "launch",
      appName: "notepad",
      aliases: ["记事本", "notepad"],
    });
    assert.deepEqual(parseFastDesktopIntent("关闭记事本"), {
      kind: "close",
      appName: "notepad",
      aliases: ["记事本", "notepad"],
    });
    assert.deepEqual(parseFastDesktopIntent("取消"), { kind: "cancel" });
    assert.deepEqual(parseFastDesktopIntent("停一下！"), { kind: "cancel" });

    assert.equal(parseFastDesktopIntent("打开记事本，在里面输入你好"), null);
    assert.equal(parseFastDesktopIntent("打开QQ然后发消息给朋友"), null);
    assert.equal(parseFastDesktopIntent("帮我写一段代码"), null);
    assert.equal(parseFastDesktopIntent("打开不存在的神秘软件XYZ"), null);
  });

  it("Test 17: executeFastDesktopIntent focuses existing window, launches when closed, and stops cleanly on abort", async () => {
    const calls: string[] = [];
    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: [],
      allowedTier1Actions: ["click", "focus-window", "launch"],
      fullDesktopControl: true,
      auditLogPath: TEST_AUDIT_LOG,
    });
    const openRunner: DesktopRunner = {
      async run(command, args = []) {
        calls.push(`${command}:${args.join(" ")}`);
        if (command === "list-windows") {
          return {
            ok: true,
            command,
            data: [{ id: "w-qq-1", title: "QQ", app_name: "QQ.exe" }],
          };
        }
        return { ok: true, command, data: { focused: true } };
      },
    };
    const focusRes = await executeFastDesktopIntent(
      { kind: "launch", appName: "QQ", aliases: ["QQ", "QQNT"] },
      { gate, runner: openRunner },
    );
    assert.equal(focusRes.ok, true);
    assert.equal(focusRes.assistantText, "已切换到 QQ。");
    assert.ok(calls.some((c) => c.startsWith("focus-window:")));
    assert.equal(calls.some((c) => c.startsWith("launch:")), false);

    const abortCalls: string[] = [];
    const ac = new AbortController();
    ac.abort();
    const abortedRes = await executeFastDesktopIntent(
      { kind: "launch", appName: "QQ", aliases: ["QQ"] },
      {
        gate,
        runner: {
          async run(command) {
            abortCalls.push(command);
            return { ok: true, command };
          },
        },
        signal: ac.signal,
      },
    );
    assert.equal(abortedRes.aborted, true);
    assert.equal(abortCalls.length, 0);
  });

  it("Test 18: VisualGroundingSession aborts vision fetch immediately on AbortSignal", async () => {
    let visionHit = false;
    const server = http.createServer((_req, res) => {
      visionHit = true;
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: '{"found":false}' } }] }));
      }, 5000);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const runner: DesktopRunner = {
      async run(command) {
        if (command === "screenshot") {
          return {
            ok: true,
            command,
            data: { data: tinyPng.toString("base64"), width: 1, height: 1 },
          };
        }
        return { ok: true, command, data: [] };
      },
    };
    const vs = new VisualGroundingSession();
    const ac = new AbortController();
    const startedAt = Date.now();
    setTimeout(() => ac.abort(), 80);
    try {
      await assert.rejects(() =>
        vs.locateTargetOnScreen({
          target: "输入框",
          runner,
          llmConfig: {
            provider: "openai-compatible",
            api: "openai-completions",
            baseUrl: `http://127.0.0.1:${addr.port}`,
            model: "mock-vision",
            apiKey: "local-no-key",
            thinkingLevel: "off",
            source: "env",
          },
          signal: ac.signal,
        }),
      );
      const elapsed = Date.now() - startedAt;
      assert.equal(visionHit, true);
      assert.ok(elapsed < 1500, `Expected vision fetch abort in <1500ms, got ${elapsed}ms`);
    } finally {
      server.close();
    }
  });

  it("Test 19: attachReceipt treats already-focused non-minimized focus-window as delivered, still failing closed otherwise", () => {
    const okAlreadyFocused = attachReceipt(
      {
        ok: true,
        command: "focus-window",
        data: {
          disposition: { delivery: "not_delivered", retry: "safe" },
          focused: { id: "w-1", is_focused: true, minimized: false },
        },
      },
      "focus-window",
      Date.now() - 10,
    );
    assert.equal(okAlreadyFocused.ok, true);
    assert.equal(okAlreadyFocused.receipt?.delivered, true);
    assert.equal(okAlreadyFocused.receipt?.delivery, "already_focused");

    const stillFailed = attachReceipt(
      {
        ok: true,
        command: "focus-window",
        data: {
          disposition: { delivery: "not_delivered", retry: "safe" },
          focused: { id: "w-1", is_focused: false, minimized: true },
        },
      },
      "focus-window",
      Date.now() - 10,
    );
    assert.equal(stillFailed.ok, false);
    assert.equal(stillFailed.receipt?.delivered, false);

    const missingFocused = attachReceipt(
      {
        ok: true,
        command: "focus-window",
        data: { disposition: { delivery: "not_delivered", retry: "safe" } },
      },
      "focus-window",
      Date.now() - 10,
    );
    assert.equal(missingFocused.ok, false);
    assert.equal(missingFocused.receipt?.delivered, false);
  });

  it("Test 20: RunLoopGuard trips on maxToolCalls, repeated launch, and repeated click coords", () => {
    const g1 = new RunLoopGuard({ maxToolCalls: 2 });
    assert.equal(g1.checkAndRecord({ tool: "desktop_observe", command: "list-windows" }).tripped, false);
    assert.equal(g1.checkAndRecord({ tool: "desktop_observe", command: "snapshot" }).tripped, false);
    const t1 = g1.checkAndRecord({ tool: "desktop_observe", command: "list-windows" });
    assert.equal(t1.tripped, true);
    assert.equal(t1.reason, "MAX_TOOL_CALLS_EXCEEDED");

    const g2 = new RunLoopGuard({ maxToolCalls: 10, maxRepeatedAction: 2 });
    assert.equal(g2.checkAndRecord({ tool: "desktop_act", command: "launch", app: "QQ" }).tripped, false);
    assert.equal(g2.checkAndRecord({ tool: "desktop_act", command: "launch", app: "qq" }).tripped, false);
    const t2 = g2.checkAndRecord({ tool: "desktop_act", command: "launch", app: "QQ" });
    assert.equal(t2.tripped, true);
    assert.equal(t2.reason, "REPEATED_LAUNCH_BLOCKED");

    const g3 = new RunLoopGuard({ maxToolCalls: 10, maxRepeatedAction: 2 });
    assert.equal(g3.checkAndRecord({ tool: "desktop_act", command: "mouse-click", x: 960, y: 657 }).tripped, false);
    assert.equal(g3.checkAndRecord({ tool: "desktop_act", command: "mouse-click", x: 962, y: 658 }).tripped, false);
    const t3 = g3.checkAndRecord({ tool: "desktop_act", command: "mouse-click", x: 959, y: 656 });
    assert.equal(t3.tripped, true);
    assert.equal(t3.reason, "REPEATED_CLICK_BLOCKED");
  });

  it("Test 21: parseFastDesktopIntent supports natural spoken ba-constructions", () => {
    assert.deepEqual(parseFastDesktopIntent("把QQ打开"), {
      kind: "launch",
      appName: "QQ",
      aliases: ["QQ", "QQNT", "腾讯QQ"],
    });
    assert.deepEqual(parseFastDesktopIntent("帮我把QQ打开一下"), {
      kind: "launch",
      appName: "QQ",
      aliases: ["QQ", "QQNT", "腾讯QQ"],
    });
    assert.deepEqual(parseFastDesktopIntent("把记事本关掉"), {
      kind: "close",
      appName: "notepad",
      aliases: ["记事本", "notepad"],
    });
    assert.equal(parseFastDesktopIntent("把QQ打开然后发消息"), null);
  });
});
