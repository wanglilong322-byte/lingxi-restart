import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { before, describe, it } from "node:test";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import type {
  AuditLogEntry,
  DesktopEnvelope,
  DesktopRunner,
  GatePolicy,
} from "../src/gate/types.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";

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
});
