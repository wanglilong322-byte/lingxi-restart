import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DesktopHandRouter, type DesktopEnvelope, type DesktopRunner } from "../src/desktop/contract.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";
import { startOfflineStubServer } from "../src/shell/offline-stub.ts";
import { DuplexSlot } from "../src/slots/duplex.ts";
import { HabitMemorySlot } from "../src/slots/memory.ts";
import { ResultToolRegistry } from "../src/slots/tools.ts";
import { createObsidianExampleTool, ObsidianVaultTool } from "../examples/obsidian-tool.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const TMP_LOG = path.join(PROJECT_ROOT, "logs", "test-slots-audit.jsonl");

describe("Phase 3 Slots & Unified DesktopRunner Contract", () => {
  after(() => {
    fs.rmSync(TMP_LOG, { force: true });
  });

  it("Test 1: DesktopHandRouter defaults to primary and routes fallback slot cleanly", async () => {
    const primary: DesktopRunner = {
      handId: "agent-desktop",
      capabilities: ["uia", "headless-ref"],
      async run(command): Promise<DesktopEnvelope> {
        return { ok: true, command, data: { hand: "primary" } };
      },
    };
    const fallback: DesktopRunner = {
      handId: "pixel-fallback-mock",
      capabilities: ["pixel"],
      async run(command): Promise<DesktopEnvelope> {
        return { ok: true, command, data: { hand: "fallback" } };
      },
    };

    const routerOnlyPrimary = new DesktopHandRouter({ primary });
    assert.equal(routerOnlyPrimary.listHands()[0]?.handId, "agent-desktop");
    assert.equal(routerOnlyPrimary.listHands()[1]?.available, false);
    const p1 = await routerOnlyPrimary.run("status");
    assert.deepEqual(p1.data, { hand: "primary" });

    const routerBoth = new DesktopHandRouter({ primary, fallback });
    assert.equal(routerBoth.listHands()[1]?.available, true);
    const f1 = await routerBoth.run("click", [], {}, { preferFallback: true });
    assert.deepEqual(f1.data, { hand: "fallback" });
  });

  it("Test 2: DuplexSlot deduplicates redundant frames and accepts keyframes", () => {
    const keyframes: number[] = [];
    const duplex = new DuplexSlot({
      minIntervalMs: 100,
      diffThreshold: 0.08,
      keepaliveMs: 10_000,
      onKeyframe: (decision) => {
        if (decision.keyframeSeq) keyframes.push(decision.keyframeSeq);
      },
    });

    const f1 = duplex.ingestFrame({ samples: [10, 10, 10, 10], timestampMs: 1000 });
    const f2 = duplex.ingestFrame({ samples: [11, 10, 10, 10], timestampMs: 1050 }); // min_interval
    const f3 = duplex.ingestFrame({ samples: [12, 11, 10, 10], timestampMs: 1500 }); // low_diff
    const f4 = duplex.ingestFrame({ samples: [200, 210, 190, 220], timestampMs: 1800 }); // diff_exceeded

    assert.equal(f1.accepted, true);
    assert.equal(f1.reason, "first_frame");
    assert.equal(f2.accepted, false);
    assert.equal(f2.reason, "min_interval");
    assert.equal(f3.accepted, false);
    assert.equal(f3.reason, "low_diff");
    assert.equal(f4.accepted, true);
    assert.equal(f4.reason, "diff_exceeded");
    assert.deepEqual(keyframes, [1, 2]);
    assert.equal(duplex.getStats().dedupRatio, 0.5);
  });

  it("Test 3: DuplexSlot.interrupt() bumps ticket, stops speech, and aborts live Pi prompt()", async () => {
    const stub = await startOfflineStubServer({ turnDelayMs: 4_000 });
    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click"],
      auditLogPath: TMP_LOG,
    });
    const mockRunner: DesktopRunner = {
      async run(command) {
        return { ok: true, command, data: [] };
      },
    };
    const harness = await createLingxiHarness({
      gate,
      runner: mockRunner,
      projectRoot: PROJECT_ROOT,
      llmConfig: {
        provider: "openai-compatible",
        api: "openai-completions",
        baseUrl: stub.baseUrl,
        model: "lingxi-offline-stub",
        apiKey: "local-no-key",
        thinkingLevel: "off",
        source: "env",
      },
    });
    const duplex = new DuplexSlot();
    duplex.bindAbortHandler(() => harness.abort());
    duplex.startSpeaking("正在播报上一轮结果…");
    const genBefore = duplex.getGeneration();

    try {
      const startMs = Date.now();
      const promptPromise = harness.prompt("slow_turn_test please wait");
      await new Promise((r) => setTimeout(r, 150));

      const interrupted = await duplex.interrupt("user_voice_barge_in");
      await promptPromise.catch(() => undefined);
      const elapsedMs = Date.now() - startMs;

      assert.ok(interrupted.generation > genBefore);
      assert.equal(interrupted.stoppedSpeech, true);
      assert.equal(interrupted.abortedActiveRun, true);
      assert.ok(elapsedMs < 3_000, `Expected prompt abort in <3s, got ${elapsedMs}ms`);
    } finally {
      await harness.dispose();
      await stub.close();
    }
  });

  it("Test 4: HabitMemorySlot stages proposals without persisting until confirmed", () => {
    const tmpStore = path.join(PROJECT_ROOT, "logs", "test-habits.json");
    if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);

    try {
      const memory = new HabitMemorySlot({ storePath: tmpStore });
      const p1 = memory.propose({
        key: "wrong_habit",
        summary: "不要记住这条",
        category: "style",
      });
      assert.equal(fs.existsSync(tmpStore), false);
      const rej = memory.confirmProposal(p1.id, false);
      assert.equal(rej.ok, true);
      assert.equal(rej.approved, false);
      assert.equal(fs.existsSync(tmpStore), false);

      const p2 = memory.propose({
        key: "reply_style",
        summary: "结果先行，简洁输出",
        category: "interaction",
      });
      const ok = memory.confirmProposal(p2.id, true);
      assert.equal(ok.ok, true);
      assert.equal(ok.approved, true);
      assert.equal(ok.habit?.version, 1);
      assert.equal(fs.existsSync(tmpStore), true);

      const reloaded = new HabitMemorySlot({ storePath: tmpStore });
      assert.equal(reloaded.listConfirmed().length, 1);
      assert.ok(reloaded.formatForSystemPrompt().includes("reply_style"));
      assert.equal(reloaded.remove("reply_style"), true);
      assert.equal(reloaded.listConfirmed().length, 0);
    } finally {
      if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
    }
  });

  it("Test 5: Generic ResultToolRegistry mounts optional Obsidian example and blocks traversal/secrets", async () => {
    const sandbox = path.join(PROJECT_ROOT, "logs", "test-obsidian-sandbox");
    fs.rmSync(sandbox, { recursive: true, force: true });

    try {
      const gate = new HardPermissionGate({
        allowedApps: [],
        allowedWindows: ["LingxiGateTestTarget"],
        allowedTier1Actions: ["click"],
        auditLogPath: TMP_LOG,
      });
      const runner: DesktopRunner = {
        async run(command) {
          return { ok: true, command, data: { snapshot_id: "s-mock-obs" } };
        },
      };
      const obsidian = new ObsidianVaultTool({ vaultRoot: sandbox, gate, runner });
      const registry = new ResultToolRegistry();
      registry.register(createObsidianExampleTool({ vaultRoot: sandbox, gate, runner }));
      assert.deepEqual(registry.listNames(), ["obsidian_write_note"]);

      const harness = await createLingxiHarness({
        gate,
        runner,
        projectRoot: PROJECT_ROOT,
        resultTools: registry.toArray(),
      });

      try {
        assert.ok(harness.activeTools.includes("obsidian_write_note"));
        const res = (await harness.invokeTool("obsidian_write_note", {
          notePath: "inbox/demo-note",
          title: "测试速记",
          body: "直接写入并建立 wikilink。",
          tags: ["test"],
          links: ["RelatedTopic"],
          indexNote: "INDEX.md",
          verifyWindowId: "w-mock",
          verifyWindowTitle: "LingxiGateTestTarget",
        })) as { details: { ok: boolean; wikilink: string; indexUpdated: boolean; uiVerification?: { verified: boolean; snapshotId?: string } } };

        assert.equal(res.details.ok, true);
        assert.equal(res.details.wikilink, "[[inbox/demo-note]]");
        assert.equal(res.details.indexUpdated, true);
        assert.equal(res.details.uiVerification?.verified, true);
        assert.equal(res.details.uiVerification?.snapshotId, "s-mock-obs");
        assert.ok(fs.readFileSync(path.join(sandbox, "INDEX.md"), "utf8").includes("[[inbox/demo-note]]"));
      } finally {
        await harness.dispose();
      }

      await assert.rejects(() =>
        obsidian.writeNote({ notePath: "../escape", title: "x", body: "y" }),
      );
      await assert.rejects(() =>
        obsidian.writeNote({
          notePath: "inbox/bad",
          title: "x",
          body: "leak sk-testsecretkey1234567890",
        }),
      );
    } finally {
      fs.rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
