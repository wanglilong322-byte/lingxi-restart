import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type {
  AuditLogEntry,
  DesktopEnvelope,
  DesktopRunner,
  GatePolicy,
} from "../src/gate/types.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";
import { createShellServer } from "../src/shell/server.ts";
import { extractLaunchAppArg, resolveWindowsAppTarget } from "../src/desktop/win-app-launch.ts";
import { AgentDesktopClient, extractRefBoundsFromEnvelope } from "../src/desktop/agent-desktop-client.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const TEST_AUDIT_LOG = "F:\\新灵犀-新起跑\\logs\\test-gate-audit.jsonl";

function readAuditEntries(): AuditLogEntry[] {
  if (!existsSync(TEST_AUDIT_LOG)) {
    return [];
  }
  const content = readFileSync(TEST_AUDIT_LOG, "utf8").trim();
  if (!content) {
    return [];
  }
  return content.split("\n").map((line) => JSON.parse(line) as AuditLogEntry);
}

function createMockRunner(): {
  runner: DesktopRunner;
  calls: Array<{ command: string; args: string[] }>;
} {
  const calls: Array<{ command: string; args: string[] }> = [];
  const runner: DesktopRunner = {
    async run(command: string, args: string[] = []): Promise<DesktopEnvelope> {
      calls.push({ command, args });
      return { ok: true, command, data: { mocked: true, command, args } };
    },
  };
  return { runner, calls };
}

function createBasePolicy(overrides: Partial<GatePolicy> = {}): GatePolicy {
  return {
    allowedApps: ["HarmlessTargetApp"],
    allowedWindows: ["LingxiGateTestTarget"],
    allowedTier1Actions: ["click", "type", "press", "focus-window"],
    allowHeaded: false,
    auditLogPath: TEST_AUDIT_LOG,
    ...overrides,
  };
}

describe("HardPermissionGate and Pi Desktop Harness", () => {
  before(() => {
    rmSync(TEST_AUDIT_LOG, { force: true });
  });

  after(() => {
    rmSync(TEST_AUDIT_LOG, { force: true });
  });

  it("Test 1: allows Tier 0 read-only commands by default and logs them", async () => {
    const gate = new HardPermissionGate(createBasePolicy());
    const { runner, calls } = createMockRunner();
    const beforeCount = readAuditEntries().length;

    for (const cmd of ["snapshot", "list-windows", "status"]) {
      const { decision, result } = await gate.execute(
        { command: cmd, source: "test:tier0" },
        runner,
      );
      assert.equal(decision.allowed, true);
      assert.equal(decision.tier, "tier0_readonly");
      assert.equal(result?.ok, true);
    }

    assert.equal(calls.length, 3);
    const entries = readAuditEntries().slice(beforeCount);
    assert.equal(entries.length, 3);
    for (const entry of entries) {
      assert.equal(entry.allowed, true);
      assert.equal(entry.executed, true);
      assert.equal(entry.tier, "tier0_readonly");
    }
  });

  it("Test 2: allows Tier 1 click when targetWindow is whitelisted and logs it", async () => {
    const gate = new HardPermissionGate(createBasePolicy());
    const { runner, calls } = createMockRunner();
    const beforeCount = readAuditEntries().length;

    const { decision, result } = await gate.execute(
      {
        command: "click",
        args: ["--ref", "btn-ok"],
        targetWindow: "LingxiGateTestTarget",
        targetRef: "btn-ok",
        source: "test:tier1-allow",
      },
      runner,
    );

    assert.equal(decision.allowed, true);
    assert.equal(decision.tier, "tier1_standard");
    assert.equal(result?.ok, true);
    assert.equal(calls.length, 1);

    const entry = readAuditEntries().slice(beforeCount)[0];
    assert.ok(entry);
    assert.equal(entry.allowed, true);
    assert.equal(entry.executed, true);
    assert.equal(entry.ok, true);
    assert.equal(typeof entry.durationMs, "number");
  });

  it("Test 3: blocks Tier 1 click when target window/app is NOT whitelisted", async () => {
    const gate = new HardPermissionGate(createBasePolicy());
    const { runner, calls } = createMockRunner();
    const beforeCount = readAuditEntries().length;

    const { decision, result } = await gate.execute(
      {
        command: "click",
        args: ["--ref", "btn-danger"],
        targetWindow: "UnrelatedBankApp",
        source: "test:tier1-block",
      },
      runner,
    );

    assert.equal(decision.allowed, false);
    assert.equal(decision.tier, "tier1_standard");
    assert.equal(result, undefined);
    assert.equal(calls.length, 0);

    const entry = readAuditEntries().slice(beforeCount)[0];
    assert.ok(entry);
    assert.equal(entry.allowed, false);
    assert.equal(entry.executed, false);
  });

  it("Test 4: escalates Tier 1 with --headed to Tier 2 and blocks when allowHeaded=false", async () => {
    const gate = new HardPermissionGate(createBasePolicy({ allowHeaded: false }));
    const { runner, calls } = createMockRunner();

    const { decision, result } = await gate.execute(
      {
        command: "click",
        args: ["--headed", "--ref", "btn-ok"],
        targetWindow: "LingxiGateTestTarget",
        source: "test:headed-block",
      },
      runner,
    );

    assert.equal(decision.allowed, false);
    assert.equal(decision.tier, "tier2_high_risk");
    assert.equal(decision.requiresConfirmation, true);
    assert.equal(result, undefined);
    assert.equal(calls.length, 0);
  });

  it("Test 5: escalates Tier 1 press Delete to Tier 2 and blocks without confirm", async () => {
    const gate = new HardPermissionGate(createBasePolicy());
    const { runner, calls } = createMockRunner();

    const { decision, result } = await gate.execute(
      {
        command: "press",
        args: ["Delete"],
        targetWindow: "LingxiGateTestTarget",
        source: "test:dangerous-key",
      },
      runner,
    );

    assert.equal(decision.allowed, false);
    assert.equal(decision.tier, "tier2_high_risk");
    assert.equal(decision.requiresConfirmation, true);
    assert.equal(result, undefined);
    assert.equal(calls.length, 0);
  });

  it("Test 6: gates Tier 2 (close-app, batch, unknown) via confirmHandler", async () => {
    const gateNoConfirm = new HardPermissionGate(createBasePolicy());
    const mockNo = createMockRunner();
    for (const cmd of ["close-app", "batch", "totally-unknown-cmd"]) {
      const { decision } = await gateNoConfirm.execute(
        { command: cmd, source: "test:tier2-noconfirm" },
        mockNo.runner,
      );
      assert.equal(decision.allowed, false);
      assert.equal(decision.tier, "tier2_high_risk");
    }
    assert.equal(mockNo.calls.length, 0);

    const gateReject = new HardPermissionGate(
      createBasePolicy({ confirmHandler: async () => false }),
    );
    const mockReject = createMockRunner();
    const rejected = await gateReject.execute(
      { command: "close-app", source: "test:tier2-reject" },
      mockReject.runner,
    );
    assert.equal(rejected.decision.allowed, false);
    assert.equal(rejected.decision.confirmed, false);
    assert.equal(mockReject.calls.length, 0);

    const beforeCount = readAuditEntries().length;
    const gateAllow = new HardPermissionGate(
      createBasePolicy({ confirmHandler: async () => true }),
    );
    const mockAllow = createMockRunner();
    const allowed = await gateAllow.execute(
      { command: "close-app", source: "test:tier2-allow" },
      mockAllow.runner,
    );
    assert.equal(allowed.decision.allowed, true);
    assert.equal(allowed.decision.confirmed, true);
    assert.equal(mockAllow.calls.length, 1);

    const entry = readAuditEntries().slice(beforeCount)[0];
    assert.ok(entry);
    assert.equal(entry.allowed, true);
    assert.equal(entry.confirmed, true);
    assert.equal(entry.executed, true);
  });

  it("Test 7: blocks real secrets and protected paths unconditionally without over-blocking benign words", async () => {
    let confirmCalled = false;
    const gate = new HardPermissionGate(
      createBasePolicy({
        confirmHandler: async () => {
          confirmCalled = true;
          return true;
        },
      }),
    );
    const { runner, calls } = createMockRunner();

    const blockedPayloads = [
      { command: "type", text: "F:\\新灵犀开发\\源码", targetWindow: "LingxiGateTestTarget" },
      { command: "type", text: "%APPDATA%\\lingxi-agi\\", targetWindow: "LingxiGateTestTarget" },
      { command: "type", text: "read .env.local", targetWindow: "LingxiGateTestTarget" },
      { command: "type", text: "sk-testsecretkey1234567890", targetWindow: "LingxiGateTestTarget" },
      { command: "type", text: "sk-ws-H.FAKEORG.0000.FAKETOKEN1234567890", targetWindow: "LingxiGateTestTarget" },
    ];

    for (const payload of blockedPayloads) {
      const { decision, result } = await gate.execute(
        { ...payload, source: "test:secret-or-protected" },
        runner,
      );
      assert.equal(decision.allowed, false);
      assert.equal(decision.tier, "tier2_high_risk");
      assert.equal(result, undefined);
    }

    assert.equal(confirmCalled, false);
    assert.equal(calls.length, 0);

    // Ordinary benign words must NOT be spuriously blocked on whitelisted actions
    const benignPayloads = [
      { command: "type", text: "hello qwen note", targetWindow: "LingxiGateTestTarget" },
      { command: "type", text: "sensevoice demo label", targetWindow: "LingxiGateTestTarget" },
    ];
    for (const payload of benignPayloads) {
      const { decision, result } = await gate.execute(
        { ...payload, source: "test:benign-word" },
        runner,
      );
      assert.equal(decision.allowed, true);
      assert.equal(result?.ok, true);
    }
    assert.equal(calls.length, 2);
  });

  it("Test 8: boots real Pi createLingxiHarness with zero API keys and gates tool invocations", async () => {
    const gate = new HardPermissionGate(createBasePolicy());
    const { runner, calls } = createMockRunner();
    const harness = await createLingxiHarness({ gate, runner });

    try {
      const activeTools = harness.session.getActiveToolNames();
      assert.ok(
        activeTools.includes("desktop_observe"),
        `Expected desktop_observe in activeTools, got: ${JSON.stringify(activeTools)}`,
      );
      assert.ok(
        activeTools.includes("desktop_act"),
        `Expected desktop_act in activeTools, got: ${JSON.stringify(activeTools)}`,
      );
      assert.equal(activeTools.includes("bash"), false);
      assert.equal(activeTools.includes("write"), false);
      assert.equal(activeTools.includes("edit"), false);

      const obsResult = (await harness.invokeTool("desktop_observe", {
        command: "list-windows",
      })) as { details: { blocked: boolean; result?: DesktopEnvelope } };
      assert.equal(obsResult.details.blocked, false);
      assert.equal(obsResult.details.result?.ok, true);
      assert.equal(calls.length, 1);

      const blockedAct = (await harness.invokeTool("desktop_act", {
        command: "click",
        args: ["--ref", "btn-nope"],
        targetWindow: "ForbiddenApp",
      })) as { details: { blocked: boolean } };
      assert.equal(blockedAct.details.blocked, true);
      assert.equal(calls.length, 1);
    } finally {
      harness.dispose();
    }
  });

  it("Test 9: allows ordinary app launch & aliases by default while gating dangerous targets and redlines", async () => {
    const gate = new HardPermissionGate(createBasePolicy());
    const { runner, calls } = createMockRunner();
    const beforeCount = readAuditEntries().length;

    const r1 = await gate.execute(
      { command: "launch", args: ["QQ"], source: "test:launch-direct" },
      runner,
    );
    assert.equal(r1.decision.allowed, true);
    assert.equal(r1.decision.tier, "tier1_standard");
    assert.equal(r1.decision.requiresConfirmation, false);
    assert.equal(r1.result?.ok, true);

    const r2 = await gate.execute(
      { command: "launch-app", args: ["QQ"], source: "test:launch-alias" },
      runner,
    );
    assert.equal(r2.decision.allowed, true);
    assert.equal(r2.decision.tier, "tier1_standard");
    assert.equal(r2.decision.requiresConfirmation, false);

    const r3 = await gate.execute(
      { command: "open-app", targetApp: "WeChat", source: "test:open-alias" },
      runner,
    );
    assert.equal(r3.decision.allowed, true);
    assert.equal(r3.decision.tier, "tier1_standard");
    assert.equal(r3.decision.requiresConfirmation, false);

    assert.deepEqual(calls, [
      { command: "launch", args: ["QQ"] },
      { command: "launch", args: ["QQ"] },
      { command: "launch", args: ["WeChat"] },
    ]);

    const launchEntries = readAuditEntries().slice(beforeCount);
    assert.equal(launchEntries.length, 3);
    for (const entry of launchEntries) {
      assert.equal(entry.allowed, true);
      assert.equal(entry.executed, true);
      assert.equal(entry.tier, "tier1_standard");
    }

    // Dangerous launch targets still escalate to Tier 2 and block without confirmation
    for (const req of [
      { command: "launch", args: ["powershell"] },
      { command: "launch-app", args: ["C:\\Windows\\System32\\cmd.exe"] },
      { command: "launch", args: ["regedit"] },
      { command: "launch", args: ["QQ", "--headed"] },
      { command: "launch", args: ["QQ"], text: "sk-testsecretkey1234567890" },
      { command: "launch", args: ["F:\\新灵犀开发\\源码\\app.exe"] },
    ]) {
      const blocked = await gate.execute({ ...req, source: "test:launch-block" }, runner);
      assert.equal(blocked.decision.allowed, false);
      assert.equal(blocked.decision.tier, "tier2_high_risk");
    }
    assert.equal(calls.length, 3);

    // Explicit opt-out policy requires confirmation again
    const strictGate = new HardPermissionGate(createBasePolicy({ allowLaunchByDefault: false }));
    const strictRes = await strictGate.execute(
      { command: "launch", args: ["QQ"], source: "test:launch-strict" },
      runner,
    );
    assert.equal(strictRes.decision.allowed, false);
    assert.equal(strictRes.decision.tier, "tier2_high_risk");
    assert.equal(strictRes.decision.requiresConfirmation, true);
    assert.equal(calls.length, 3);
  });

  it("Test 10: fullDesktopControl unlocks all routine desktop ops across any app while keeping redlines and server API", async () => {
    const gate = new HardPermissionGate(createBasePolicy({ fullDesktopControl: true }));
    const { runner, calls } = createMockRunner();
    assert.equal(gate.isFullDesktopControlEnabled(), true);

    const allowedOps = [
      { command: "click", args: ["@s1:e1"], targetWindow: "QQ" },
      { command: "type", args: ["@s1:e2"], text: "hello", targetWindow: "微信" },
      { command: "press", args: ["Return"], targetWindow: "Chrome" },
      { command: "double-click", args: ["--headed", "@s1:e3"], targetWindow: "QQ" },
      { command: "drag", args: ["--headed", "10", "10", "200", "200"], targetWindow: "Desktop" },
      { command: "mouse-click", args: ["--headed", "100", "100"], targetWindow: "QQ" },
      { command: "clipboard-set", args: ["copied text"], targetWindow: "Notepad" },
      { command: "launch", args: ["QQ"] },
      { command: "launch-app", args: ["QQ"] },
      { command: "close-app", args: ["notepad.exe"], targetWindow: "无标题 - 记事本" },
      { command: "close", args: ["notepad.exe"], targetWindow: "无标题 - 记事本" },
      { command: "press", args: ["Alt+F4"], targetWindow: "QQ" },
      { command: "press", args: ["cmd+q"], targetWindow: "QQ" },
    ];
    for (const op of allowedOps) {
      const res = await gate.execute({ ...op, source: "test:full-control-allow" }, runner);
      assert.equal(res.decision.allowed, true, `Expected allowed for ${op.command} on ${op.targetWindow ?? "*"}`);
      assert.equal(res.decision.requiresConfirmation, false);
    }
    assert.equal(calls.length, allowedOps.length);

    // Core destructive delete keys, dangerous launchers, secrets & protected paths remain blocked
    for (const blockedOp of [
      { command: "press", args: ["Delete"], targetWindow: "QQ" },
      { command: "press", args: ["Shift+Delete"], targetWindow: "Explorer" },
      { command: "launch", args: ["powershell"] },
      { command: "type", text: "sk-testsecretkey1234567890", targetWindow: "QQ" },
      { command: "type", text: "F:\\新灵犀开发\\源码", targetWindow: "QQ" },
    ]) {
      const res = await gate.execute({ ...blockedOp, source: "test:full-control-block" }, runner);
      assert.equal(res.decision.allowed, false, `Expected blocked for ${blockedOp.command}`);
      assert.equal(res.decision.tier, "tier2_high_risk");
    }
    assert.equal(calls.length, allowedOps.length);

    // Runtime toggle off immediately restores strict allowlist & Tier 2 close-app confirmation
    gate.setFullDesktopControl(false);
    assert.equal(gate.isFullDesktopControlEnabled(), false);
    const afterOff = await gate.execute(
      { command: "click", args: ["@s1:e1"], targetWindow: "QQ", source: "test:full-control-off" },
      runner,
    );
    assert.equal(afterOff.decision.allowed, false);
    const closeAfterOff = await gate.execute(
      { command: "close-app", args: ["notepad.exe"], targetWindow: "无标题 - 记事本", source: "test:close-off" },
      runner,
    );
    assert.equal(closeAfterOff.decision.allowed, false);
    assert.equal(closeAfterOff.decision.tier, "tier2_high_risk");

    // Shell server defaults to fullDesktopControl=true when no explicit allowlist is supplied, and persists toggle
    const tmpPerms = path.join("F:\\新灵犀-新起跑\\logs", "test-desktop-permissions.json");
    const tmpBoard = path.join("F:\\新灵犀-新起跑\\logs", "test-permissions-board.json");
    rmSync(tmpPerms, { force: true });
    rmSync(tmpBoard, { force: true });
    const shell = await createShellServer({
      port: 0,
      runner,
      auditLogPath: TEST_AUDIT_LOG,
      permissionsPrefsPath: tmpPerms,
      boardStorePath: tmpBoard,
      adapters: [],
    });
    try {
      const status0 = (await (await fetch(`${shell.url}/api/status`)).json()) as {
        policy: { fullDesktopControl: boolean; allowHeaded: boolean; allowLaunchByDefault: boolean };
      };
      assert.equal(status0.policy.fullDesktopControl, true);
      assert.equal(status0.policy.allowHeaded, true);
      assert.equal(status0.policy.allowLaunchByDefault, true);

      const toggled = (await (
        await fetch(`${shell.url}/api/permissions/desktop-control`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: false }),
        })
      ).json()) as { ok: boolean; fullDesktopControl: boolean };
      assert.equal(toggled.ok, true);
      assert.equal(toggled.fullDesktopControl, false);
      const saved = JSON.parse(readFileSync(tmpPerms, "utf8")) as { fullDesktopControl: boolean };
      assert.equal(saved.fullDesktopControl, false);
    } finally {
      await shell.close();
      rmSync(tmpPerms, { force: true });
      rmSync(tmpBoard, { force: true });
    }
  });

  it("Test 11: Windows app launch fallback resolves shortcuts, aliases, and live QQ while blocking dangerous targets", async () => {
    assert.equal(extractLaunchAppArg(["QQ"]), "QQ");
    assert.equal(extractLaunchAppArg(["--app", "WeChat"]), "WeChat");
    assert.equal(extractLaunchAppArg(["--app=Chrome", "--activate"]), "Chrome");
    assert.equal(extractLaunchAppArg(["--timeout", "5000", "QQ"]), "QQ");
    assert.equal(extractLaunchAppArg(["--activate"]), null);

    const tmpDir = path.join("F:\\新灵犀-新起跑\\logs", "test-shortcuts");
    rmSync(tmpDir, { recursive: true, force: true });
    mkdirSync(tmpDir, { recursive: true });
    const exactLnk = path.join(tmpDir, "WeChat.lnk");
    const subLnk = path.join(tmpDir, "QQ音乐.lnk");
    const qqLnk = path.join(tmpDir, "QQ.lnk");
    writeFileSync(exactLnk, "dummy", "utf8");
    writeFileSync(subLnk, "dummy", "utf8");
    writeFileSync(qqLnk, "dummy", "utf8");

    try {
      // Exact match beats substring match
      const rQQ = await resolveWindowsAppTarget("QQ", {
        shortcutDirs: [tmpDir],
        skipProcessProbe: true,
      });
      assert.equal(rQQ.ok, true);
      assert.equal(rQQ.target?.path, qqLnk);
      assert.equal(rQQ.target?.source, "shortcut");

      // Chinese alias resolves to English shortcut
      const rWechat = await resolveWindowsAppTarget("微信", {
        shortcutDirs: [tmpDir],
        skipProcessProbe: true,
      });
      assert.equal(rWechat.ok, true);
      assert.equal(rWechat.target?.path, exactLnk);

      // Dangerous targets & protected paths blocked
      const rPs = await resolveWindowsAppTarget("powershell.exe", {
        shortcutDirs: [tmpDir],
        skipProcessProbe: true,
      });
      assert.equal(rPs.ok, false);
      assert.equal(rPs.blocked, true);

      const rOld = await resolveWindowsAppTarget("F:\\新灵犀开发\\源码\\app.exe", {
        shortcutDirs: [tmpDir],
        skipProcessProbe: true,
      });
      assert.equal(rOld.ok, false);
      assert.equal(rOld.blocked, true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }

    if (process.platform === "win32") {
      const liveQQ = await resolveWindowsAppTarget("QQ");
      assert.equal(liveQQ.ok, true, `Expected live QQ resolution on this machine, got ${JSON.stringify(liveQQ)}`);
      assert.ok(liveQQ.target?.path.toLowerCase().includes("qq"));
    }
  });

  it("Test 12: auto-fills targetRef/text args and extracts bounds from snapshot/find envelopes", async () => {
    const gate = new HardPermissionGate(createBasePolicy({ fullDesktopControl: true }));
    const { runner, calls } = createMockRunner();

    await gate.execute(
      { command: "click", args: [], targetWindow: "QQ", targetRef: "@s1:e5", source: "test:autofill" },
      runner,
    );
    await gate.execute(
      { command: "type", args: [], targetWindow: "QQ", targetRef: "@s1:e8", text: "这是一条测试", source: "test:autofill" },
      runner,
    );
    assert.deepEqual(calls, [
      { command: "click", args: ["@s1:e5"] },
      { command: "type", args: ["@s1:e8", "这是一条测试"] },
    ]);

    const snapRefs = extractRefBoundsFromEnvelope("snapshot", ["--window-id", "w-100"], {
      ok: true,
      command: "snapshot",
      data: {
        tree: {
          role: "window",
          bounds: { x: 100, y: 100, width: 800, height: 600 },
          children: [
            {
              ref_id: "@s1:e1",
              name: "我的手机",
              children: [{ name: "label", bounds: { x: 120, y: 200, width: 160, height: 40 } }],
            },
          ],
        },
      },
    });
    assert.equal(snapRefs.length, 1);
    assert.equal(snapRefs[0].ref, "@s1:e1");
    assert.equal(snapRefs[0].windowId, "w-100");
    assert.deepEqual(snapRefs[0].bounds, { x: 120, y: 200, width: 160, height: 40 });

    const findRefs = extractRefBoundsFromEnvelope("find", ["--window-id", "w-200", "--name", "发送"], {
      ok: true,
      command: "find",
      data: {
        matches: [{ ref_id: "@s2:e3", name: "发送", bounds: { x: 500, y: 400, width: 60, height: 30 } }],
      },
    });
    assert.equal(findRefs.length, 1);
    assert.equal(findRefs[0].windowId, "w-200");
    assert.deepEqual(findRefs[0].bounds, { x: 500, y: 400, width: 60, height: 30 });
  });

  it("Test 13: action compiler & single policy authority normalize intents and inject headed/force post-gate", async () => {
    const calls: Array<{ command: string; args: string[]; stdin?: string }> = [];
    const runner: DesktopRunner = {
      async run(command, args = [], opts = {}): Promise<DesktopEnvelope> {
        calls.push({ command, args, ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}) });
        return { ok: true, command, data: { mocked: true } };
      },
    };
    const gate = new HardPermissionGate(createBasePolicy({ fullDesktopControl: true }));

    // focus-window structured windowId & bare w-ID
    await gate.execute({ command: "focus-window", windowId: "w-13240980", source: "test:compiler" }, runner);
    await gate.execute({ command: "focus-window", args: ["w-13240980"], source: "test:compiler" }, runner);

    // coordinate normalization & click -> mouse-click promotion
    await gate.execute({ command: "click", x: 960, y: 655, source: "test:compiler" }, runner);
    await gate.execute({ command: "click", args: ["960", "655"], source: "test:compiler" }, runner);
    await gate.execute({ command: "mouse-click", args: ["--x", "960", "--y", "655"], source: "test:compiler" }, runner);
    await gate.execute({ command: "mouse-click", args: ["--headed", "960", "655"], source: "test:compiler" }, runner);

    // negative X coordinate uses --xy=-100,50
    await gate.execute({ command: "mouse-click", x: -100, y: 50, source: "test:compiler" }, runner);

    // headless window-relative mouse-click stays headless (no --headed)
    await gate.execute(
      { command: "mouse-click", args: ["--window-id", "w-1", "--window-xy", "10,20"], source: "test:compiler" },
      runner,
    );

    // other physical commands automatically receive --headed under fullDesktopControl
    await gate.execute({ command: "hover", x: 120, y: 240, source: "test:compiler" }, runner);
    await gate.execute({ command: "drag", args: ["10", "10", "200", "200"], source: "test:compiler" }, runner);
    await gate.execute({ command: "mouse-wheel", args: ["--xy", "100,100"], source: "test:compiler" }, runner);
    await gate.execute({ command: "double-click", args: ["@s1:e2"], source: "test:compiler" }, runner);

    // press receives --headed and --force under fullDesktopControl
    await gate.execute({ command: "press", key: "alt+f4", source: "test:compiler" }, runner);
    await gate.execute({ command: "press", args: ["win+d"], source: "test:compiler" }, runner);

    // close-app must NOT receive --force
    await gate.execute({ command: "close-app", args: ["notepad.exe"], source: "test:compiler" }, runner);

    // clipboard-set with text auto-binds --headed --stdin
    await gate.execute({ command: "clipboard-set", text: "测试文本", source: "test:compiler" }, runner);

    assert.deepEqual(calls, [
      { command: "focus-window", args: ["--headed", "--window-id", "w-13240980"] },
      { command: "focus-window", args: ["--headed", "--window-id", "w-13240980"] },
      { command: "mouse-click", args: ["--headed", "--xy", "960,655"] },
      { command: "mouse-click", args: ["--headed", "--xy", "960,655"] },
      { command: "mouse-click", args: ["--headed", "--xy", "960,655"] },
      { command: "mouse-click", args: ["--headed", "--xy", "960,655"] },
      { command: "mouse-click", args: ["--headed", "--xy=-100,50"] },
      { command: "mouse-click", args: ["--window-id", "w-1", "--window-xy", "10,20"] },
      { command: "hover", args: ["--headed", "--xy", "120,240"] },
      { command: "drag", args: ["--headed", "10", "10", "200", "200"] },
      { command: "mouse-wheel", args: ["--headed", "--xy", "100,100"] },
      { command: "double-click", args: ["--headed", "@s1:e2"] },
      { command: "press", args: ["--headed", "--force", "alt+f4"] },
      { command: "press", args: ["--headed", "--force", "win+d"] },
      { command: "close-app", args: ["notepad.exe"] },
      { command: "clipboard-set", args: ["--headed", "--stdin"], stdin: "测试文本" },
    ]);

    // press key='Delete' is STILL blocked without confirmation (zero bypass!)
    const blockedDel = await gate.execute({ command: "press", key: "Delete", source: "test:compiler-del" }, runner);
    assert.equal(blockedDel.decision.allowed, false);
    assert.equal(blockedDel.decision.tier, "tier2_high_risk");

    // When explicitly confirmed, press Delete runs with --force
    const confirmedCalls: Array<{ command: string; args: string[] }> = [];
    const confirmGate = new HardPermissionGate(
      createBasePolicy({ fullDesktopControl: true, confirmHandler: async () => true }),
    );
    const confirmRunner: DesktopRunner = {
      async run(command, args = []): Promise<DesktopEnvelope> {
        confirmedCalls.push({ command, args });
        return { ok: true, command };
      },
    };
    const allowedDel = await confirmGate.execute(
      { command: "press", key: "Delete", source: "test:compiler-del-ok" },
      confirmRunner,
    );
    assert.equal(allowedDel.decision.allowed, true);
    assert.equal(allowedDel.decision.confirmed, true);
    assert.deepEqual(confirmedCalls, [
      { command: "press", args: ["--headed", "--force", "Delete"] },
    ]);
  });

  it("Test 14: AgentDesktopClient fails fast on missing @ref for type and empty clipboard-set", async () => {
    const client = new AgentDesktopClient();

    const typeRes = await client.run("type", ["hello"]);
    assert.equal(typeRes.ok, false);
    assert.equal(typeRes.error && typeof typeRes.error === "object" ? typeRes.error.code : undefined, "INVALID_ARGS");
    assert.ok(
      typeRes.error && typeof typeRes.error === "object" && typeRes.error.message?.includes("desktop_type_at"),
      "Expected actionable message mentioning desktop_type_at",
    );

    const clipRes = await client.run("clipboard-set", []);
    assert.equal(clipRes.ok, false);
    assert.equal(clipRes.error && typeof clipRes.error === "object" ? clipRes.error.code : undefined, "INVALID_ARGS");
  });

  it("Test 15: onBeforeExecute fires strictly before runner.run with compiled args", async () => {
    const order: string[] = [];
    const seenArgs: string[][] = [];
    const gate = new HardPermissionGate({
      ...createBasePolicy({ fullDesktopControl: true }),
      onBeforeExecute: (_req, compiled) => {
        order.push(`before:${compiled.command}`);
        seenArgs.push(compiled.args);
      },
    });
    const runner: DesktopRunner = {
      async run(command) {
        order.push(`run:${command}`);
        return { ok: true, command };
      },
    };
    const res = await gate.execute({ command: "click", x: 321, y: 654, source: "test:before-hook" }, runner);
    assert.equal(res.decision.allowed, true);
    assert.deepEqual(order, ["before:mouse-click", "run:mouse-click"]);
    assert.deepEqual(seenArgs, [["--headed", "--xy", "321,654"]]);
  });
});
