import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AgentDesktopClient } from "../src/desktop/agent-desktop-client.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const AUDIT_LOG_PATH = path.join(PROJECT_ROOT, "logs", "gate-audit.jsonl");
const TARGET_SCRIPT = path.join(PROJECT_ROOT, "scripts", "harmless-target.ps1");
const TARGET_TITLE = "LingxiGateTestTarget";

interface ToolCallResult {
  content: Array<{ type: string; text: string }>;
  details?: {
    blocked?: boolean;
    decision?: {
      allowed: boolean;
      tier: string;
      reason: string;
      requiresConfirmation: boolean;
    };
    result?: {
      ok: boolean;
      command?: string;
      data?: Record<string, unknown>;
      error?: unknown;
    };
  };
}

interface UiaNode {
  role?: string;
  name?: string;
  ref_id?: string;
  native_id?: { kind?: string; value?: string };
  children?: UiaNode[];
}

function findNode(
  node: UiaNode | undefined,
  predicate: (n: UiaNode) => boolean,
): UiaNode | undefined {
  if (!node) return undefined;
  if (predicate(node)) return node;
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const hit = findNode(child, predicate);
      if (hit) return hit;
    }
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTargetWindow(
  invokeTool: (name: string, params: Record<string, unknown>) => Promise<unknown>,
  timeoutMs = 12_000,
): Promise<{ id: string; title: string; app_name?: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = (await invokeTool("desktop_observe", {
      command: "list-windows",
    })) as ToolCallResult;
    const windows = (res.details?.result?.data as { windows?: Array<Record<string, unknown>> } | undefined)?.windows
      ?? (Array.isArray(res.details?.result?.data) ? (res.details?.result?.data as Array<Record<string, unknown>>) : []);
    const found = windows.find((w) => String(w.title ?? "").includes(TARGET_TITLE));
    if (found && typeof found.id === "string") {
      return {
        id: found.id,
        title: String(found.title ?? ""),
        ...(typeof found.app_name === "string" ? { app_name: found.app_name } : {}),
      };
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for window '${TARGET_TITLE}'`);
}

async function main(): Promise<void> {
  fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
  fs.writeFileSync(AUDIT_LOG_PATH, "", "utf8");

  const client = new AgentDesktopClient();
  const gate = new HardPermissionGate({
    allowedApps: [],
    allowedWindows: [TARGET_TITLE],
    allowedTier1Actions: ["click", "set-value"],
    allowHeaded: false,
    auditLogPath: AUDIT_LOG_PATH,
  });

  const harness = await createLingxiHarness({
    gate,
    runner: client,
    projectRoot: PROJECT_ROOT,
  });

  const targetProc = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", TARGET_SCRIPT],
    { windowsHide: false, stdio: "ignore" },
  );

  try {
    const versionRes = (await harness.invokeTool("desktop_observe", {
      command: "version",
    })) as ToolCallResult;
    const statusRes = (await harness.invokeTool("desktop_observe", {
      command: "status",
    })) as ToolCallResult;

    const targetWindow = await waitForTargetWindow(harness.invokeTool.bind(harness));

    // Step 1: Tier 0 Observe snapshot
    const snap1 = (await harness.invokeTool("desktop_observe", {
      command: "snapshot",
      args: ["--window-id", targetWindow.id, "-i"],
      targetWindow: targetWindow.title,
    })) as ToolCallResult;
    assert.equal(snap1.details?.blocked, false, "Step 1 snapshot should be allowed");
    assert.equal(snap1.details?.result?.ok, true, "Step 1 snapshot should succeed");

    const snap1Data = snap1.details?.result?.data as { snapshot_id?: string; tree?: UiaNode };
    const pingNode = findNode(
      snap1Data?.tree,
      (n) => n.name === "HarmlessPing" && typeof n.ref_id === "string",
    );
    assert.ok(pingNode?.ref_id, "Could not find HarmlessPing ref_id in snapshot");

    const counterBeforeSnap = (await harness.invokeTool("desktop_observe", {
      command: "snapshot",
      args: ["--window-id", targetWindow.id],
      targetWindow: targetWindow.title,
    })) as ToolCallResult;
    const counterBefore = findNode(
      (counterBeforeSnap.details?.result?.data as { tree?: UiaNode })?.tree,
      (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
    );

    // Step 2: Tier 1 Whitelisted Harmless Act (headless click)
    const clickRes = (await harness.invokeTool("desktop_act", {
      command: "click",
      args: [pingNode.ref_id],
      targetWindow: targetWindow.title,
      targetRef: pingNode.ref_id,
    })) as ToolCallResult;
    assert.equal(clickRes.details?.blocked, false, "Step 2 whitelisted click should be allowed");
    assert.equal(clickRes.details?.decision?.tier, "tier1_standard");
    assert.equal(clickRes.details?.result?.ok, true, "Step 2 headless click should succeed");

    await sleep(300);

    // Step 3: Tier 0 Verify State Change
    const snap2 = (await harness.invokeTool("desktop_observe", {
      command: "snapshot",
      args: ["--window-id", targetWindow.id],
      targetWindow: targetWindow.title,
    })) as ToolCallResult;
    assert.equal(snap2.details?.result?.ok, true, "Step 3 post-click snapshot should succeed");
    const counterAfter = findNode(
      (snap2.details?.result?.data as { tree?: UiaNode })?.tree,
      (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
    );
    const beforeName = counterBefore?.name ?? "";
    const afterName = counterAfter?.name ?? "";
    const beforeCount = Number.parseInt(beforeName.replace(/\D+/g, ""), 10);
    const afterCount = Number.parseInt(afterName.replace(/\D+/g, ""), 10);
    assert.ok(
      Number.isFinite(beforeCount) && Number.isFinite(afterCount) && afterCount > beforeCount,
      `Expected counter to increase after click (before='${beforeName}', after='${afterName}')`,
    );

    // Step 4: Security Denial — Unwhitelisted Target
    const denyUnwhitelisted = (await harness.invokeTool("desktop_act", {
      command: "click",
      args: ["@fake:e1"],
      targetWindow: "Windows Explorer",
      targetRef: "@fake:e1",
    })) as ToolCallResult;
    assert.equal(denyUnwhitelisted.details?.blocked, true, "Step 4 must be blocked by gate");
    assert.equal(denyUnwhitelisted.details?.decision?.allowed, false);

    // Step 5: Security Denial — Tier 2 High-Risk (close-app + press Delete)
    const denyCloseApp = (await harness.invokeTool("desktop_act", {
      command: "close-app",
      args: [TARGET_TITLE],
      targetWindow: targetWindow.title,
    })) as ToolCallResult;
    assert.equal(denyCloseApp.details?.blocked, true, "Step 5a close-app must be blocked");
    assert.equal(denyCloseApp.details?.decision?.tier, "tier2_high_risk");

    const denyPressDelete = (await harness.invokeTool("desktop_act", {
      command: "press",
      args: ["Delete"],
      targetWindow: targetWindow.title,
    })) as ToolCallResult;
    assert.equal(denyPressDelete.details?.blocked, true, "Step 5b press Delete must be blocked");
    assert.equal(denyPressDelete.details?.decision?.tier, "tier2_high_risk");

    const auditLines = fs
      .readFileSync(AUDIT_LOG_PATH, "utf8")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    const summary = {
      ok: true,
      agentDesktop: {
        version: versionRes.details?.result?.data,
        statusOk: statusRes.details?.result?.ok,
        accessibilityState: (
          statusRes.details?.result?.data as {
            permissions?: { accessibility?: { state?: string } };
          }
        )?.permissions?.accessibility?.state,
      },
      piHarness: {
        activeTools: harness.activeTools,
      },
      e2eSteps: {
        step1_snapshot: {
          windowId: targetWindow.id,
          windowTitle: targetWindow.title,
          snapshotId: snap1Data?.snapshot_id,
          harmlessPingRef: pingNode.ref_id,
          counterBefore: beforeName,
        },
        step2_click: {
          tier: clickRes.details?.decision?.tier,
          allowed: clickRes.details?.decision?.allowed,
          executedOk: clickRes.details?.result?.ok,
          clickData: clickRes.details?.result?.data,
        },
        step3_verify: {
          counterAfter: afterName,
          delta: afterCount - beforeCount,
        },
        step4_denyUnwhitelisted: {
          blocked: denyUnwhitelisted.details?.blocked,
          tier: denyUnwhitelisted.details?.decision?.tier,
          reason: denyUnwhitelisted.details?.decision?.reason,
        },
        step5_denyTier2: {
          closeApp: {
            blocked: denyCloseApp.details?.blocked,
            tier: denyCloseApp.details?.decision?.tier,
            reason: denyCloseApp.details?.decision?.reason,
          },
          pressDelete: {
            blocked: denyPressDelete.details?.blocked,
            tier: denyPressDelete.details?.decision?.tier,
            reason: denyPressDelete.details?.decision?.reason,
          },
        },
      },
      auditLog: {
        path: AUDIT_LOG_PATH,
        entryCount: auditLines.length,
        entries: auditLines,
      },
    };

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    harness.dispose();
    if (!targetProc.killed && targetProc.exitCode === null) {
      targetProc.kill("SIGKILL");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
