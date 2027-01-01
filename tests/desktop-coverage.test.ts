import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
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
  launchResolvedWindowsTarget,
  resolveWindowsAppTarget,
} from "../src/desktop/win-app-launch.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type { DesktopRunner } from "../src/gate/types.ts";
import {
  fetchModelsForProtocol,
  loadSavedLlmPrefs,
  maskApiKey,
  normalizeProtocolBaseUrl,
  probeLlmConnection,
  protocolToPiApi,
  saveLlmPrefs,
} from "../src/harness/llm-config.ts";
import { createDesktopExtension, RunLoopGuard } from "../src/harness/pi-desktop-extension.ts";

const TEST_AUDIT_LOG = "F:\\新灵犀-新起跑\\logs\\test-desktop-coverage-audit.jsonl";
const TMP_ROOT = "F:\\新灵犀-新起跑\\logs\\test-desktop-coverage-tmp";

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

describe("pi-desktop-extension slim tools & tool_call guard", () => {
  function mountExtension(opts: { runner: DesktopRunner }) {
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
    })(mockPi);

    return { tools, toolCallHook };
  }

  it("registers only slim desktop_observe/desktop_act and enforces tool_call guard hook", async () => {
    const ext = mountExtension({
      runner: {
        async run(command) {
          return { ok: true, command };
        },
      },
    });
    assert.deepEqual([...ext.tools.keys()], ["desktop_observe", "desktop_act"]);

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

describe("action-compiler remaining edge branches", () => {
  it("handles --x=/--y=, pair string, double-click coords, preserved flags, stripping conflicting coords, close-app, headless press, and clipboard image", () => {
    assert.deepEqual(
      normalizeDesktopIntent({ command: "click", args: ["--button", "right", "--x=100", "--y=200"] }),
      { command: "mouse-click", args: ["--button", "right", "--xy", "100,200"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "click", args: ["320,480"] }),
      { command: "mouse-click", args: ["--xy", "320,480"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "double-click", x: 466, y: 252 }),
      { command: "mouse-click", args: ["--xy", "466,252", "--count", "2"] },
    );
    assert.deepEqual(
      normalizeDesktopIntent({ command: "double-click", args: ["@s1:e2"], targetRef: "@s1:e2" }),
      { command: "double-click", args: ["@s1:e2"] },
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
  function makeGate(confirmHandler?: () => Promise<boolean> | boolean) {
    return new HardPermissionGate({
      allowedApps: [],
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click", "type", "press", "focus-window", "mouse-click", "clipboard-set"],
      fullDesktopControl: true,
      auditLogPath: TEST_AUDIT_LOG,
      ...(confirmHandler ? { confirmHandler } : {}),
    });
  }

  it("Receipt test 1: waits for delayed click completion receipt and reports durationMs", async () => {
    const client = new AgentDesktopClient({
      execRawOverride: async (command) => {
        if (command === "mouse-click") {
          await new Promise((r) => setTimeout(r, 120));
        }
        return { ok: true, command, data: { disposition: { delivery: "delivered" } } };
      },
    });
    const res = await client.run("mouse-click", ["--headed", "--xy", "120,240"]);
    assert.equal(res.ok, true);
    assert.equal(res.receipt?.delivered, true);
    assert.equal(res.receipt?.delivery, "delivered");
    assert.ok((res.receipt?.durationMs ?? 0) >= 100);
  });

  it("Receipt test 2: fails closed on non-delivered disposition", async () => {
    const notDeliveredClient = new AgentDesktopClient({
      execRawOverride: async (command) => {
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
  });

  it("Receipt test 3: abort signal stops gate cleanly and aborts real agent-desktop wait", async () => {
    let confirmCalled = false;
    let runnerCalled = false;
    const gate = makeGate(async () => {
      confirmCalled = true;
      return true;
    });
    const preAborted = new AbortController();
    preAborted.abort();
    const gatedRes = await gate.execute(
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

  it("Test 22: dual-channel LLM prefs migration, masking, protocol mapping, model fetch & probe", async () => {
    const tmpDir = path.join(TMP_ROOT, "llm-prefs");
    fs.mkdirSync(tmpDir, { recursive: true });
    const legacyPath = path.join(tmpDir, "legacy.json");
    fs.writeFileSync(legacyPath, JSON.stringify({ model: "auto/glm-5.3-flash" }), "utf8");
    const migrated = loadSavedLlmPrefs(legacyPath);
    assert.equal(migrated.channel, "magpie");
    assert.equal(migrated.magpieModel, "auto/glm-5.3-flash");

    const customPath = path.join(tmpDir, "custom.json");
    saveLlmPrefs(customPath, {
      channel: "custom",
      magpieModel: "auto/glm-5.3-flash",
      custom: {
        protocol: "gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "test-key-12345678",
        model: "gemini-2.5-flash",
      },
    });
    const loaded = loadSavedLlmPrefs(customPath);
    assert.equal(loaded.channel, "custom");
    assert.equal(loaded.custom?.protocol, "gemini");
    assert.equal(loaded.custom?.model, "gemini-2.5-flash");

    assert.equal(maskApiKey(""), "");
    assert.equal(maskApiKey("short"), "****");
    assert.equal(maskApiKey("test-key-12345678"), "****5678");
    assert.equal(protocolToPiApi("openai").api, "openai-completions");
    assert.equal(protocolToPiApi("anthropic").api, "anthropic-messages");
    assert.equal(protocolToPiApi("gemini").api, "google-generative-ai");
    assert.equal(normalizeProtocolBaseUrl("openai", "https://www.juapi.net"), "https://www.juapi.net/v1");
    assert.equal(normalizeProtocolBaseUrl("openai", "https://example.com/api/v1"), "https://example.com/api/v1");
    assert.equal(
      normalizeProtocolBaseUrl("gemini", "https://generativelanguage.googleapis.com"),
      "https://generativelanguage.googleapis.com/v1beta",
    );

    const server = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/v1/models") {
        if (req.headers["x-api-key"] === "ant-key") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: [{ id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5" }] }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }));
        return;
      }
      if (req.method === "GET" && req.url === "/v1beta/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ models: [{ name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash" }] }));
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ choices: [{ message: { content: "OK" } }] }));
        return;
      }
      if (req.method === "POST" && req.url === "/v1/messages") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ content: [{ type: "text", text: "OK" }] }));
        return;
      }
      if (req.method === "POST" && req.url?.includes(":generateContent")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address() as { port: number };
    const origin = `http://127.0.0.1:${addr.port}`;
    try {
      const oaiModels = await fetchModelsForProtocol({ protocol: "openai", baseUrl: `${origin}/v1`, apiKey: "oai-key" });
      assert.equal(oaiModels[0]?.id, "gpt-4o-mini");
      const antModels = await fetchModelsForProtocol({ protocol: "anthropic", baseUrl: origin, apiKey: "ant-key" });
      assert.equal(antModels[0]?.id, "claude-sonnet-4-5");
      const gemModels = await fetchModelsForProtocol({ protocol: "gemini", baseUrl: `${origin}/v1beta`, apiKey: "gem-key" });
      assert.equal(gemModels[0]?.id, "gemini-2.5-flash");

      const pOai = await probeLlmConnection({ provider: "openai-compatible", api: "openai-completions", baseUrl: `${origin}/v1`, model: "gpt-4o-mini", apiKey: "oai-key", thinkingLevel: "off", source: "env" });
      assert.equal(pOai.ok, true);
      const pAnt = await probeLlmConnection({ provider: "anthropic-compatible", api: "anthropic-messages", baseUrl: origin, model: "claude-sonnet-4-5", apiKey: "ant-key", thinkingLevel: "off", source: "env" });
      assert.equal(pAnt.ok, true);
      const pGem = await probeLlmConnection({ provider: "google-compatible", api: "google-generative-ai", baseUrl: `${origin}/v1beta`, model: "gemini-2.5-flash", apiKey: "gem-key", thinkingLevel: "off", source: "env" });
      assert.equal(pGem.ok, true);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("island.js fetch-models checks res.ok and displays real error before empty-list fallback", () => {
    const islandJs = fs.readFileSync(path.join(process.cwd(), "ui", "public", "island.js"), "utf8");
    const fetchIdx = islandJs.indexOf('fetch("/api/llm/fetch-models"');
    assert.ok(fetchIdx >= 0, "fetch-models handler must exist in ui/public/island.js");
    const block = islandJs.slice(fetchIdx, fetchIdx + 1200);
    const okCheckIdx = block.indexOf("if (!res.ok || data.ok === false)");
    const modelsIdx = block.indexOf("Array.isArray(data.models)");
    assert.ok(okCheckIdx >= 0, "must check !res.ok || data.ok === false");
    assert.ok(modelsIdx > okCheckIdx, "must check !res.ok before inspecting data.models");
    assert.match(block, /拉取失败：\$\{reason\}/);
    assert.match(block, /HTTP \$\{res\.status\}/);
    assert.match(block, /data\.error/);
  });
});
