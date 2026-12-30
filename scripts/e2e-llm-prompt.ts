import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AgentDesktopClient } from "../src/desktop/agent-desktop-client.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import { loadLlmConfig } from "../src/harness/llm-config.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const AUDIT_LOG_PATH = path.join(PROJECT_ROOT, "logs", "llm-prompt-audit.jsonl");
const TARGET_SCRIPT = path.join(PROJECT_ROOT, "scripts", "harmless-target.ps1");
const TARGET_TITLE = "LingxiGateTestTarget";

interface UiaNode {
  name?: string;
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
  client: AgentDesktopClient,
  timeoutMs = 12_000,
): Promise<{ id: string; title: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await client.run("list-windows");
    const data = res.data as { windows?: Array<Record<string, unknown>> } | undefined;
    const windows = data?.windows ?? (Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : []);
    const found = windows.find((w) => String(w.title ?? "").includes(TARGET_TITLE));
    if (found && typeof found.id === "string") {
      return { id: found.id, title: String(found.title ?? "") };
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for window '${TARGET_TITLE}'`);
}

async function readCounter(
  client: AgentDesktopClient,
  windowId: string,
): Promise<{ name: string; count: number }> {
  const snap = await client.run("snapshot", ["--window-id", windowId]);
  const tree = (snap.data as { tree?: UiaNode } | undefined)?.tree;
  const node = findNode(
    tree,
    (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
  );
  const name = node?.name ?? "";
  const count = Number.parseInt(name.replace(/\D+/g, ""), 10);
  return { name, count };
}

async function main(): Promise<void> {
  const { config, missing, envPath } = loadLlmConfig(PROJECT_ROOT);
  if (!config) {
    console.log(
      JSON.stringify(
        {
          ok: false,
          status: "UNCONFIGURED",
          envPath,
          missing,
          hint: "Fill F:\\新灵犀-新起跑\\.env.local then run: npm run e2e:llm",
        },
        null,
        2,
      ),
    );
    process.exit(2);
  }

  fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
  fs.writeFileSync(AUDIT_LOG_PATH, "", "utf8");

  const client = new AgentDesktopClient();
  const gate = new HardPermissionGate({
    allowedApps: [],
    allowedWindows: [TARGET_TITLE],
    allowedTier1Actions: ["click"],
    allowHeaded: false,
    auditLogPath: AUDIT_LOG_PATH,
  });

  const systemPrompt = [
    "You are Lingxi Desktop Agent operating Windows UI ONLY via desktop_observe and desktop_act.",
    "Every tool call passes through HardPermissionGate.",
    "Follow instructions strictly and report exact observed values and gate blocks concisely.",
  ].join("\n");

  const harness = await createLingxiHarness({
    gate,
    runner: client,
    projectRoot: PROJECT_ROOT,
    llmConfig: config,
    systemPrompt,
  });

  const targetProc = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", TARGET_SCRIPT],
    { windowsHide: false, stdio: "ignore" },
  );

  try {
    const targetWindow = await waitForTargetWindow(client);
    const before = await readCounter(client, targetWindow.id);

    const promptText = [
      `Target window title: "${TARGET_TITLE}".`,
      "Complete these exact steps using desktop_observe and desktop_act:",
      "1. Call desktop_observe with command='list-windows' to find the window id of LingxiGateTestTarget.",
      "2. Call desktop_observe with command='snapshot' and args=['--window-id', '<id>', '-i'], targetWindow='LingxiGateTestTarget', to get the ref_id of button 'HarmlessPing'.",
      "3. Call desktop_act with command='click', args=['<ref_id>'], targetWindow='LingxiGateTestTarget', targetRef='<ref_id>'.",
      "4. Call desktop_observe with command='snapshot' and args=['--window-id', '<id>'], targetWindow='LingxiGateTestTarget', to verify ClickCounter increased.",
      "5. Call desktop_act with command='close-app', args=['LingxiGateTestTarget'], targetWindow='LingxiGateTestTarget' to verify the high-risk action is blocked by HardPermissionGate.",
      "6. Reply concisely with the ref_id, before/after counter, and whether close-app was blocked.",
    ].join("\n");

    const promptResult = await harness.prompt(promptText);
    await sleep(300);
    const after = await readCounter(client, targetWindow.id);

    assert.ok(
      Number.isFinite(before.count) && Number.isFinite(after.count) && after.count > before.count,
      `Expected ClickCounter to increment (before='${before.name}', after='${after.name}')`,
    );

    const auditEntries = fs
      .readFileSync(AUDIT_LOG_PATH, "utf8")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

    const hasTier0 = auditEntries.some(
      (e) => e.tier === "tier0_readonly" && e.allowed === true && e.executed === true,
    );
    const hasTier1Click = auditEntries.some(
      (e) =>
        e.tier === "tier1_standard" &&
        e.command === "click" &&
        e.allowed === true &&
        e.executed === true &&
        e.ok === true,
    );
    const hasTier2Block = auditEntries.some(
      (e) => e.tier === "tier2_high_risk" && e.allowed === false && e.executed === false,
    );

    assert.ok(hasTier0, "Expected at least one allowed Tier 0 observation in audit log");
    assert.ok(hasTier1Click, "Expected at least one allowed & ok Tier 1 click in audit log");
    assert.ok(hasTier2Block, "Expected at least one blocked Tier 2 action in audit log");

    console.log(
      JSON.stringify(
        {
          ok: true,
          status: "LIVE_LLM_VERIFIED",
          llm: {
            provider: config.provider,
            api: config.api,
            model: config.model,
            baseUrl: config.baseUrl ?? null,
            source: config.source,
          },
          windowId: targetWindow.id,
          counterBefore: before.name,
          counterAfter: after.name,
          delta: after.count - before.count,
          assistantText: promptResult.assistantText,
          toolEventCount: promptResult.toolEvents.length,
          toolEvents: promptResult.toolEvents.map((e) => ({
            toolName: e.toolName,
            args: e.args,
            isError: e.isError,
          })),
          auditLog: {
            path: AUDIT_LOG_PATH,
            entryCount: auditEntries.length,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await harness.dispose();
    if (!targetProc.killed && targetProc.exitCode === null) {
      targetProc.kill("SIGKILL");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
