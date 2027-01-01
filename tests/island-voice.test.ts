import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it } from "node:test";
import { createShellServer } from "../src/shell/server.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const ISLAND_JS_PATH = path.join(PROJECT_ROOT, "ui", "public", "island.js");
const SERVER_TS_PATH = path.join(PROJECT_ROOT, "src", "shell", "server.ts");
const ISLAND_JS_SOURCE = fs.readFileSync(ISLAND_JS_PATH, "utf8");
const SERVER_TS_SOURCE = fs.readFileSync(SERVER_TS_PATH, "utf8");

interface MockElement {
  id: string;
  tagName: string;
  textContent: string;
  value: string;
  hidden: boolean;
  disabled: boolean;
  dataset: Record<string, string>;
  children: MockElement[];
  classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): boolean;
    contains(name: string): boolean;
  };
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  addEventListener(type: string, fn: (ev?: any) => void): void;
  click(): void;
  appendChild(child: MockElement): MockElement;
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
  querySelectorAll(): MockElement[];
  closest(): MockElement | null;
  innerHTML: string;
}

function makeEl(id = "", tagName = "DIV"): MockElement {
  const classes = new Set<string>();
  const attrs = new Map<string, string>();
  const listeners = new Map<string, Array<(ev?: any) => void>>();
  const el: MockElement = {
    id,
    tagName,
    textContent: "",
    value: "",
    hidden: true,
    disabled: false,
    dataset: {},
    children: [],
    innerHTML: "",
    classList: {
      add(...names: string[]) {
        for (const n of names) classes.add(n);
      },
      remove(...names: string[]) {
        for (const n of names) classes.delete(n);
      },
      toggle(name: string, force?: boolean) {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      contains(name: string) {
        return classes.has(name);
      },
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, String(value));
    },
    getAttribute(name: string) {
      return attrs.get(name) ?? null;
    },
    addEventListener(type: string, fn: (ev?: any) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    click() {
      const ev = { preventDefault() {}, stopPropagation() {} };
      for (const fn of listeners.get("click") ?? []) fn(ev);
    },
    appendChild(child: MockElement) {
      el.children.push(child);
      return child;
    },
    getBoundingClientRect() {
      return { left: 100, top: 20, right: 300, bottom: 80, width: 200, height: 60 };
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
  };
  return el;
}

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static last: MockWebSocket | null = null;
  readyState = MockWebSocket.OPEN;
  binaryType = "arraybuffer";
  private listeners = new Map<string, Array<(ev?: any) => void>>();
  constructor(_url: string) {
    MockWebSocket.last = this;
  }
  addEventListener(type: string, fn: (ev?: any) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  send(_data: unknown) {}
  close() {
    this.readyState = 3;
  }
  emitMessage(payload: Record<string, unknown>) {
    const ev = { data: JSON.stringify(payload) };
    for (const fn of this.listeners.get("message") ?? []) fn(ev);
  }
  emitClose() {
    this.readyState = 3;
    for (const fn of this.listeners.get("close") ?? []) fn({});
  }
}

class MockEventSource {
  static last: MockEventSource | null = null;
  private listeners = new Map<string, Array<(ev?: any) => void>>();
  constructor(_url: string) {
    MockEventSource.last = this;
  }
  addEventListener(type: string, fn: (ev?: any) => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  emit(type: string, payload: Record<string, unknown>) {
    const ev = { data: JSON.stringify(payload) };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
  close() {}
}

function readAuditEntries(auditPath: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(auditPath)) return [];
  return fs
    .readFileSync(auditPath, "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function waitForAudit(
  auditPath: string,
  predicate: (entry: Record<string, unknown>) => boolean,
  timeoutMs = 1500,
): Promise<Array<Record<string, unknown>>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const entries = readAuditEntries(auditPath);
    if (entries.some(predicate)) return entries;
    await sleep(30);
  }
  return readAuditEntries(auditPath);
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function createIslandHarness(baseUrl: string, opts?: { initialWorkMode?: "silent" | "chat" }) {
  const elements = new Map<string, MockElement>();
  const getEl = (id: string) => {
    let el = elements.get(id);
    if (!el) {
      el = makeEl(id, id.includes("input") ? "INPUT" : "DIV");
      elements.set(id, el);
    }
    return el;
  };
  const bodyEl = makeEl("body", "BODY");
  const docEl = makeEl("html", "HTML");
  const docListeners = new Map<string, Array<(ev?: any) => void>>();
  const subtitleUpdates: Array<Record<string, unknown>> = [];
  const fetchCalls: Array<{ url: string; method: string; body?: string; status?: number; err?: string }> = [];
  let statusResolved = false;
  const timers = new Set<NodeJS.Timeout>();
  let hostCmdHandler: ((cmd: Record<string, unknown>) => void) | null = null;
  const prefs = new Map<string, string>([
    ["lingxi.workMode", opts?.initialWorkMode ?? "silent"],
    ["lingxi.alwaysListen", "false"],
    ["lingxi.preemptive", "false"],
    ["lingxi.autoHide", "false"],
  ]);

  const context = {
    console: { info() {}, log() {}, warn() {}, error() {} },
    Date,
    Math,
    JSON,
    URL,
    Promise,
    AbortController,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Map,
    Set,
    Element: function Element() {},
    setTimeout(fn: (...args: any[]) => void, ms?: number, ...args: any[]) {
      const h = setTimeout(() => {
        timers.delete(h);
        fn(...args);
      }, ms);
      timers.add(h);
      return h;
    },
    clearTimeout(h: NodeJS.Timeout | null | undefined) {
      if (h) {
        timers.delete(h);
        clearTimeout(h);
      }
    },
    requestAnimationFrame(fn: () => void) {
      fn();
      return 0;
    },
    localStorage: {
      getItem: (k: string) => prefs.get(k) ?? null,
      setItem: (k: string, v: string) => prefs.set(k, String(v)),
    },
    location: { protocol: "http:", host: new URL(baseUrl).host },
    WebSocket: MockWebSocket,
    EventSource: MockEventSource,
    navigator: {
      mediaDevices: {
        async getUserMedia() {
          return { getTracks: () => [{ stop() {} }] };
        },
      },
    },
    AudioContext: class {
      audioWorklet = { async addModule() {} };
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      close() {}
    },
    AudioWorkletNode: class {
      port = { onmessage: null as ((e: any) => void) | null };
      connect() {}
      disconnect() {}
    },
    document: {
      body: bodyEl,
      documentElement: docEl,
      activeElement: bodyEl,
      getElementById: getEl,
      querySelectorAll: () => [],
      createElement: (tag: string) => makeEl("", tag.toUpperCase()),
      addEventListener(type: string, fn: (ev?: any) => void) {
        const list = docListeners.get(type) ?? [];
        list.push(fn);
        docListeners.set(type, list);
      },
    },
    window: null as any,
    fetch(rawUrl: string, init?: RequestInit) {
      const fullUrl = rawUrl.startsWith("http") ? rawUrl : `${baseUrl}${rawUrl}`;
      const rec: { url: string; method: string; body?: string; status?: number; err?: string } = {
        url: fullUrl,
        method: init?.method ?? "GET",
        ...(typeof init?.body === "string" ? { body: init.body } : {}),
      };
      fetchCalls.push(rec);
      return globalThis.fetch(fullUrl, init).then(
        (res) => {
          rec.status = res.status;
          if (fullUrl.endsWith("/api/status")) {
            statusResolved = true;
          }
          return res;
        },
        (err) => {
          rec.err = err instanceof Error ? err.message : String(err);
          throw err;
        },
      );
    },
  };
  context.window = {
    AudioContext: context.AudioContext,
    addEventListener() {},
    matchMedia: () => ({ matches: false }),
    menubar: { visible: true },
    lingxiDesktop: {
      isNative: true,
      setIgnoreMouseEvents() {},
      setHitRect() {},
      setDragging() {},
      setAlwaysOnTop() {},
      setAutoHide() {},
      setAiTaskState() {},
      notifyAiCursorAction() {},
      hideIsland() {},
      wakeIsland() {},
      updateSubtitle(payload: Record<string, unknown>) {
        subtitleUpdates.push(payload);
      },
      moveBy() {},
      resetPosition() {},
      openConsole() {},
      getEnv: async () => ({ scaleFactor: 1 }),
      onHostCommand(fn: (cmd: Record<string, unknown>) => void) {
        hostCmdHandler = fn;
      },
      onSubtitleConfirmAction() {},
    },
  };

  vm.runInNewContext(ISLAND_JS_SOURCE, context, { filename: "island.js" });
  // Wait for initial fetchStatus() to resolve AND populate llmConfigured
  for (let i = 0; i < 60; i += 1) {
    if (statusResolved && vm.runInContext("llmConfigured", context as any) === true) break;
    await sleep(25);
  }
  await sleep(30);

  return {
    getEl,
    subtitleUpdates,
    fetchCalls,
    sendHostCommand: (cmd: Record<string, unknown>) => hostCmdHandler?.(cmd),
    emitSse: (type: string, payload: Record<string, unknown>) => MockEventSource.last?.emit(type, payload),
    lastWs: () => MockWebSocket.last,
    isVoiceActive: () => Boolean(vm.runInContext("voiceActive", context as any)),
    triggerCommitVoice: () => vm.runInContext("commitVoiceTranscript({ stopMic: false })", context as any),
    dispose() {
      for (const h of timers) clearTimeout(h);
      timers.clear();
    },
  };
}

describe("Dynamic Island voice-drop fixes & structural laws", () => {
  it("manual stop-mic submits pending draft instead of discarding (fromVoice: true)", async () => {
    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-island-voice-stopmic.jsonl");
    const tmpPrefs = path.join(PROJECT_ROOT, "logs", "test-island-voice-stopmic-prefs.json");
    const tmpAliases = path.join(PROJECT_ROOT, "logs", "test-island-voice-stopmic-aliases.json");
    fs.writeFileSync(
      tmpPrefs,
      JSON.stringify({
        channel: "custom",
        custom: {
          protocol: "openai",
          baseUrl: "http://127.0.0.1:9/v1",
          model: "mock-voice-model",
          apiKey: "sk-mock-local-voice-123456",
        },
      }),
      "utf8",
    );
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      llmPrefsPath: tmpPrefs,
      habitStorePath: tmpAliases,
    });
    const harness = await createIslandHarness(handle.url, { initialWorkMode: "silent" });
    try {
      harness.getEl("btn-idle-mic").click();
      await sleep(30);
      const ws = harness.lastWs();
      assert.ok(ws, "expected ASR WebSocket to open");
      ws.emitMessage({ type: "ready" });
      ws.emitMessage({ type: "user_transcript", isFinal: true, text: "停止" });
      // Stop mic immediately — well before the 2500ms auto-exec timer
      harness.getEl("btn-idle-mic").click();
      await sleep(150);

      const promptReq = harness.fetchCalls.find((c) => c.url.endsWith("/api/session/prompt"));
      // Pure stop words trigger emergencyStop rather than prompt submit; verify non-stop draft!
      assert.equal(promptReq, undefined);

      // Now test an actual pending draft (non-stop word) in silent mode
      harness.getEl("btn-idle-mic").click();
      await sleep(30);
      const ws2 = harness.lastWs();
      assert.ok(ws2);
      ws2.emitMessage({ type: "ready" });
      ws2.emitMessage({ type: "user_transcript", isFinal: true, text: "以后把测试词叫灵犀" });
      harness.getEl("btn-idle-mic").click();
      await sleep(250);

      const promptReq2 = harness.fetchCalls.find((c) => c.url.endsWith("/api/session/prompt"));
      assert.ok(promptReq2, "manual stop-mic MUST submit pending draft");
      const sentBody = JSON.parse(promptReq2.body ?? "{}") as { fromVoice?: boolean; prompt?: string; mode?: string };
      assert.equal(sentBody.fromVoice, true);
      assert.equal(sentBody.mode, "live");
      assert.equal(sentBody.prompt, "以后把测试词叫灵犀");

      const entries = await waitForAudit(
        tmpAudit,
        (e) => e.source === "prompt:received" && e.fromVoice === true && String(e.promptPreview).includes("测试词"),
      );
      assert.ok(
        entries.some((e) => e.source === "prompt:received" && e.fromVoice === true && String(e.promptPreview).includes("测试词")),
        `expected prompt:received with fromVoice:true in audit log, got ${JSON.stringify(entries)} | fetch=${JSON.stringify(harness.fetchCalls.filter((c) => c.url.includes("session/prompt") || c.url.includes("audit")))}`,
      );
    } finally {
      harness.dispose();
      await handle.close();
      fs.rmSync(tmpAudit, { force: true });
      fs.rmSync(tmpPrefs, { force: true });
      fs.rmSync(tmpAliases, { force: true });
    }
  });

  it("mouse-takeover while idle / pending draft NEVER drops draft or sets cooldown", async () => {
    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-island-voice-mouse.jsonl");
    const tmpPrefs = path.join(PROJECT_ROOT, "logs", "test-island-voice-mouse-prefs.json");
    fs.writeFileSync(
      tmpPrefs,
      JSON.stringify({
        channel: "custom",
        custom: {
          protocol: "openai",
          baseUrl: "http://127.0.0.1:9/v1",
          model: "mock-voice-model",
          apiKey: "sk-mock-local-voice-123456",
        },
      }),
      "utf8",
    );
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      llmPrefsPath: tmpPrefs,
    });
    const harness = await createIslandHarness(handle.url, { initialWorkMode: "chat" });
    try {
      harness.getEl("btn-idle-mic").click();
      await sleep(30);
      const ws = harness.lastWs();
      assert.ok(ws);
      ws.emitMessage({ type: "ready" });
      ws.emitMessage({ type: "user_transcript", isFinal: true, text: "以后把测试词B叫灵犀B" });
      ws.emitMessage({ type: "speech_stopped" });

      // Move mouse while only waiting to submit (NO AI task is running; note chat mode sets currentState="active" while listening!)
      harness.sendHostCommand({ type: "mouse-takeover", distance: 120 });
      await sleep(40);

      // Manual stop-mic must still submit the preserved draft cleanly
      harness.getEl("btn-idle-mic").click();
      await sleep(250);

      const promptReq = harness.fetchCalls.find((c) => c.url.endsWith("/api/session/prompt"));
      assert.ok(promptReq, "draft must survive mouse-takeover while idle and still submit on stop-mic");
      const sentBody = JSON.parse(promptReq.body ?? "{}") as { fromVoice?: boolean; mode?: string };
      assert.equal(sentBody.fromVoice, true);
      assert.equal(sentBody.mode, "live");

      const entries = await waitForAudit(
        tmpAudit,
        (e) => e.source === "prompt:received" && e.fromVoice === true,
      );
      assert.ok(entries.some((e) => e.source === "prompt:received" && e.fromVoice === true));
      assert.equal(
        entries.some((e) => e.error === "USER_MOUSE_TAKEOVER" || e.error === "TAKEOVER_COOLDOWN"),
        false,
        "idle mouse move must not emit USER_MOUSE_TAKEOVER or TAKEOVER_COOLDOWN",
      );
    } finally {
      harness.dispose();
      await handle.close();
      fs.rmSync(tmpAudit, { force: true });
      fs.rmSync(tmpPrefs, { force: true });
    }
  });

  it("all frontend intercepts (DUPLICATE / TASK_IN_FLIGHT / active takeover / COOLDOWN) show visible UI notice AND log to audit", async () => {
    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-island-voice-intercepts.jsonl");
    const tmpPrefs = path.join(PROJECT_ROOT, "logs", "test-island-voice-intercepts-prefs.json");
    fs.writeFileSync(
      tmpPrefs,
      JSON.stringify({
        channel: "custom",
        custom: {
          protocol: "openai",
          baseUrl: "http://127.0.0.1:9/v1",
          model: "mock-voice-model",
          apiKey: "sk-mock-local-voice-123456",
        },
      }),
      "utf8",
    );
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      llmPrefsPath: tmpPrefs,
    });
    const harness = await createIslandHarness(handle.url, { initialWorkMode: "silent" });
    try {
      const submitVoice = async (text: string) => {
        if (!harness.isVoiceActive()) {
          harness.getEl("btn-idle-mic").click();
          await sleep(20);
        }
        const ws = harness.lastWs();
        assert.ok(ws);
        ws.emitMessage({ type: "ready" });
        ws.emitMessage({ type: "user_transcript", isFinal: true, text });
        harness.getEl("btn-idle-mic").click();
        await sleep(160);
      };

      // 1) First voice draft succeeds, second identical draft triggers DUPLICATE_VOICE_PROMPT
      await submitVoice("以后把重复词叫灵犀R");
      await submitVoice("以后把重复词叫灵犀R");
      assert.match(harness.getEl("island-toast").textContent, /重复/);
      assert.match(harness.getEl("chat-quiet").textContent, /重复/);
      assert.ok(harness.subtitleUpdates.some((u) => String(u.text ?? "").includes("重复")));

      // 2) Simulated active task triggers TASK_IN_FLIGHT via commitVoiceTranscript
      harness.emitSse("ai_task_state", { active: true });
      await sleep(20);
      harness.getEl("btn-idle-mic").click();
      await sleep(20);
      const wsInFlight = harness.lastWs();
      assert.ok(wsInFlight);
      wsInFlight.emitMessage({ type: "ready" });
      wsInFlight.emitMessage({ type: "user_transcript", isFinal: true, text: "另一条语音指令" });
      await harness.triggerCommitVoice();
      await sleep(120);
      assert.match(harness.getEl("island-toast").textContent, /执行中/);
      assert.ok(harness.subtitleUpdates.some((u) => String(u.text ?? "").includes("执行中")));

      // 3) mouse-takeover DURING active task aborts visibly and arms 4s TAKEOVER_COOLDOWN
      harness.sendHostCommand({ type: "mouse-takeover", distance: 150 });
      await sleep(120);
      assert.match(harness.getEl("island-toast").textContent, /接管/);

      // 4) Immediate voice submit during cooldown triggers TAKEOVER_COOLDOWN
      await submitVoice("冷却期语音指令");
      assert.match(harness.getEl("island-toast").textContent, /已拦截/);
      assert.match(harness.getEl("island-toast").textContent, /冷却/);

      const entries = await waitForAudit(
        tmpAudit,
        (e) => e.source === "ui:prompt_ignored" && e.error === "TAKEOVER_COOLDOWN",
      );
      assert.ok(entries.some((e) => e.source === "ui:prompt_ignored" && e.error === "DUPLICATE_VOICE_PROMPT"), `missing DUPLICATE_VOICE_PROMPT in ${JSON.stringify(entries)}`);
      assert.ok(entries.some((e) => e.source === "ui:prompt_ignored" && e.error === "TASK_IN_FLIGHT"), `missing TASK_IN_FLIGHT in ${JSON.stringify(entries)}`);
      assert.ok(entries.some((e) => e.source === "ui:task_aborted" && e.error === "USER_MOUSE_TAKEOVER"), `missing USER_MOUSE_TAKEOVER in ${JSON.stringify(entries)}`);
      assert.ok(entries.some((e) => e.source === "ui:prompt_ignored" && e.error === "TAKEOVER_COOLDOWN"), `missing TAKEOVER_COOLDOWN in ${JSON.stringify(entries)}`);
    } finally {
      harness.dispose();
      await handle.close();
      fs.rmSync(tmpAudit, { force: true });
      fs.rmSync(tmpPrefs, { force: true });
    }
  });

  it("backend idle user_mouse_takeover interrupt does NOT arm 4s cooldown", async () => {
    const tmpAudit = path.join(PROJECT_ROOT, "logs", "test-island-voice-backend-cd.jsonl");
    const tmpPrefs = path.join(PROJECT_ROOT, "logs", "test-island-voice-backend-cd-prefs.json");
    fs.writeFileSync(
      tmpPrefs,
      JSON.stringify({
        channel: "custom",
        custom: {
          protocol: "openai",
          baseUrl: "http://127.0.0.1:9/v1",
          model: "mock-voice-model",
          apiKey: "sk-mock-local-voice-123456",
        },
      }),
      "utf8",
    );
    const handle = await createShellServer({
      port: 0,
      auditLogPath: tmpAudit,
      llmPrefsPath: tmpPrefs,
    });
    try {
      await fetch(`${handle.url}/api/duplex/interrupt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "user_mouse_takeover" }),
      });
      const res = (await fetch(`${handle.url}/api/session/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "live", fromVoice: true, prompt: "以后把空闲词叫灵犀I" }),
      }).then((r) => r.json())) as { ok?: boolean; ignored?: boolean; error?: string };
      assert.equal(res.ignored, undefined);
      assert.notEqual(res.error, "TAKEOVER_COOLDOWN");
      assert.equal(res.ok, true);
    } finally {
      await handle.close();
      fs.rmSync(tmpAudit, { force: true });
      fs.rmSync(tmpPrefs, { force: true });
    }
  });

  it("structural law 1: server defaults useFastGridEngine to true with no !options.runner split", () => {
    assert.doesNotMatch(SERVER_TS_SOURCE, /options\.useFastGridEngine\s*\?\?\s*!options\.runner/);
    assert.match(SERVER_TS_SOURCE, /const useFastGrid = options\.useFastGridEngine \?\? true;/);
  });
});
