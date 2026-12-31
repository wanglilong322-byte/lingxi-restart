import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { AgentDesktopClient } from "../src/desktop/agent-desktop-client.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import { createShellServer, THEME_IDS } from "../src/shell/server.ts";
import { createObsidianExampleTool } from "../examples/obsidian-tool.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const AUDIT_LOG_PATH = path.join(PROJECT_ROOT, "logs", "shell-e2e-audit.jsonl");
const HABIT_STORE_PATH = path.join(PROJECT_ROOT, "logs", "shell-e2e-habits.json");
const THEME_PREFS_PATH = path.join(PROJECT_ROOT, "logs", "shell-e2e-theme-prefs.json");
const BOARD_STORE_PATH = path.join(PROJECT_ROOT, "logs", "shell-e2e-board.json");
const OBSIDIAN_SANDBOX = path.join(PROJECT_ROOT, "data", "obsidian-sandbox");
const TARGET_SCRIPT = path.join(PROJECT_ROOT, "scripts", "harmless-target.ps1");
const TARGET_TITLE = "LingxiGateTestTarget";

interface UiaNode {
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

async function postJson(url: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function readCounter(
  baseUrl: string,
  windowId: string,
): Promise<{ name: string; count: number }> {
  const { json: payload } = await postJson(`${baseUrl}/api/desktop/observe`, {
    command: "snapshot",
    args: ["--window-id", windowId],
    targetWindow: TARGET_TITLE,
  });
  const tree = (payload.details as { result?: { data?: { tree?: UiaNode } } } | undefined)?.result?.data?.tree;
  const node = findNode(
    tree,
    (n) => n.native_id?.value === "ClickCounter" || String(n.name ?? "").startsWith("Clicks:"),
  );
  const name = node?.name ?? "";
  const count = Number.parseInt(name.replace(/\D+/g, ""), 10);
  return { name, count };
}

async function waitForWindow(
  baseUrl: string,
  timeoutMs = 12_000,
): Promise<{ id: string; title: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { json: payload } = await postJson(`${baseUrl}/api/desktop/observe`, {
      command: "list-windows",
      args: [],
    });
    const rawData = (payload.details as { result?: { data?: unknown } } | undefined)?.result?.data;
    const windows = Array.isArray(rawData)
      ? (rawData as Array<Record<string, unknown>>)
      : ((rawData as { windows?: Array<Record<string, unknown>> } | undefined)?.windows ?? []);
    const found = windows.find((w) => String(w.title ?? "").includes(TARGET_TITLE));
    if (found && typeof found.id === "string") {
      return { id: found.id, title: String(found.title ?? "") };
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for '${TARGET_TITLE}'`);
}

async function main(): Promise<void> {
  fs.mkdirSync(path.dirname(AUDIT_LOG_PATH), { recursive: true });
  fs.writeFileSync(AUDIT_LOG_PATH, "", "utf8");
  fs.rmSync(HABIT_STORE_PATH, { force: true });
  fs.rmSync(THEME_PREFS_PATH, { force: true });
  fs.rmSync(BOARD_STORE_PATH, { force: true });

  const client = new AgentDesktopClient();
  const exampleGate = new HardPermissionGate({
    allowedApps: [],
    allowedWindows: [TARGET_TITLE],
    allowedTier1Actions: ["click"],
    auditLogPath: AUDIT_LOG_PATH,
  });
  const obsidianPlugin = createObsidianExampleTool({
    vaultRoot: OBSIDIAN_SANDBOX,
    gate: exampleGate,
    runner: client,
  });

  const shell = await createShellServer({
    host: "127.0.0.1",
    port: 0,
    projectRoot: PROJECT_ROOT,
    allowedWindows: [TARGET_TITLE],
    allowedTier1Actions: ["click", "set-value", "focus", "scroll"],
    auditLogPath: AUDIT_LOG_PATH,
    habitStorePath: HABIT_STORE_PATH,
    themePrefsPath: THEME_PREFS_PATH,
    boardStorePath: BOARD_STORE_PATH,
    approvalTimeoutMs: 10_000,
    runner: client,
    resultTools: [obsidianPlugin],
  });

  const targetProc = spawn(
    "powershell.exe",
    ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", TARGET_SCRIPT],
    { windowsHide: false, stdio: "ignore" },
  );

  const sseAbort = new AbortController();
  const sseEvents: Array<{ event: string; data: unknown }> = [];
  let approvalWaiter: ((data: Record<string, unknown>) => void) | undefined;

  const sseTask = (async () => {
    const res = await fetch(`${shell.url}/api/events`, { signal: sseAbort.signal });
    assert.equal(res.status, 200);
    const reader = res.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let sep = buffer.indexOf("\n\n");
        while (sep >= 0) {
          const frame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          let eventName = "message";
          let dataRaw = "";
          for (const line of frame.split(/\r?\n/)) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
          }
          if (dataRaw) {
            const parsed = JSON.parse(dataRaw) as Record<string, unknown>;
            sseEvents.push({ event: eventName, data: parsed });
            if (eventName === "approval_required" && approvalWaiter) {
              const fn = approvalWaiter;
              approvalWaiter = undefined;
              fn(parsed);
            }
          }
          sep = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // Expected on abort
    }
  })();

  try {
    // 1. 1:1 Original WebGL Digital Life Assets & Entry Routing
    for (const asset of [
      "/",
      "/core.html",
      "/sculpture.html",
      "/bridge.js",
      "/bridge.css",
      "/favicon.png",
      "/core/app.js",
      "/core/surface.css",
      "/core/city.css",
      "/core/pujiang-data.js",
      "/core/lib/three.module.js",
      "/sculpture/main.js",
      "/sculpture/style.css",
      "/sculpture/corolla.vert.glsl",
      "/sculpture/thumb.jpg",
    ]) {
      const r = await fetch(`${shell.url}${asset}`);
      assert.equal(r.status, 200, `Expected 200 for ${asset}`);
      if (asset === "/core/pujiang-data.js" || asset === "/sculpture/corolla.vert.glsl") {
        assert.ok(String(r.headers.get("content-type") || "").startsWith("text/javascript"));
        const body = await r.text();
        assert.ok(body.startsWith("export default "), `Expected ESM export default for ${asset}`);
      }
    }
    const sculptHtml = await (await fetch(`${shell.url}/?theme=sound-sculpture`)).text();
    assert.ok(sculptHtml.includes("声音雕塑"));
    assert.ok(sculptHtml.includes("/sculpture/main.js"));
    const cityHtml = await (await fetch(`${shell.url}/?theme=city-pulse`)).text();
    assert.ok(cityHtml.includes("/core/city.css"));
    assert.ok(cityHtml.includes("/core/app.js"));
    const islandHtmlRes = await fetch(`${shell.url}/island`);
    assert.equal(islandHtmlRes.status, 200, "Expected 200 for /island");
    const islandHtml = await islandHtmlRes.text();
    for (const token of [
      "lingxi-island v0.1+",
      "view-idle",
      "view-active",
      "view-drawer",
      "皮肤",
      "设置",
      "体检",
      "语音",
      "置顶",
      "chat-card",
      "Codex",
      "AGY",
      "DSH",
      "进入指挥台",
    ]) {
      assert.ok(islandHtml.includes(token), `Expected /island to contain ${token}`);
    }
    assert.equal((await fetch(`${shell.url}/island.css`)).status, 200);
    const islandJsRes = await fetch(`${shell.url}/island.js`);
    assert.equal(islandJsRes.status, 200);
    assert.ok((await islandJsRes.text()).includes("/api/session/prompt"));
    const subtitleHtmlRes = await fetch(`${shell.url}/subtitle`);
    assert.equal(subtitleHtmlRes.status, 200, "Expected 200 for /subtitle");
    const subtitleHtml = await subtitleHtmlRes.text();
    assert.ok(subtitleHtml.includes("sub-pill"), "Expected /subtitle to contain sub-pill");
    assert.ok(subtitleHtml.includes("sub-text"), "Expected /subtitle to contain sub-text");
    assert.equal((await fetch(`${shell.url}/subtitle.css`)).status, 200);
    assert.equal((await fetch(`${shell.url}/subtitle.js`)).status, 200);
    assert.equal((await fetch(`${shell.url}/skins.js`)).status, 404);
    assert.equal((await fetch(`${shell.url}/api/ui/skin`)).status, 404);

    const statusRes = await fetch(`${shell.url}/api/status`);
    const statusJson = (await statusRes.json()) as Record<string, unknown>;
    assert.deepEqual(statusJson.activeTools, [
      "desktop_observe",
      "desktop_act",
      "desktop_screen_locate",
      "desktop_type_at",
      "desktop_visual_verify",
      "desktop_batch",
      "board_list",
      "board_create_task",
      "board_update_task",
      "board_dispatch_preview",
      "board_inspect_run",
      "obsidian_write_note",
    ]);
    assert.equal("apiKey" in (statusJson.llm as Record<string, unknown>), false);

    // 2. Cycle ALL 4 Digital Life themes + verify persistence + invalid theme 400
    const badTheme = await postJson(`${shell.url}/api/ui/theme`, { theme: "not-a-theme" });
    assert.equal(badTheme.status, 400);
    for (const theme of THEME_IDS) {
      const switched = await postJson(`${shell.url}/api/ui/theme`, { theme });
      assert.equal(switched.status, 200);
      assert.equal(switched.json.theme, theme);
      const saved = JSON.parse(fs.readFileSync(THEME_PREFS_PATH, "utf8")) as { theme: string };
      assert.equal(saved.theme, theme);
      const readBack = (await (await fetch(`${shell.url}/api/ui/theme`)).json()) as { theme: string };
      assert.equal(readBack.theme, theme);
    }

    // 3. Duplex frame-diff dedup & interrupt
    const fr1 = await postJson(`${shell.url}/api/duplex/frame`, { samples: [10, 10, 10, 10], timestampMs: 1000, source: "e2e" });
    const fr2 = await postJson(`${shell.url}/api/duplex/frame`, { samples: [10, 11, 10, 10], timestampMs: 1400, source: "e2e" });
    const fr3 = await postJson(`${shell.url}/api/duplex/frame`, { samples: [220, 220, 220, 220], timestampMs: 1800, source: "e2e" });
    assert.equal((fr1.json.decision as { accepted: boolean }).accepted, true);
    assert.equal((fr2.json.decision as { accepted: boolean }).accepted, false);
    assert.equal((fr3.json.decision as { accepted: boolean }).accepted, true);
    const interruptRes = await postJson(`${shell.url}/api/duplex/interrupt`, { reason: "e2e_barge_in" });
    assert.equal(interruptRes.json.ok, true);

    // 4. Habit memory slot
    const prop = await postJson(`${shell.url}/api/memory/propose`, {
      key: "e2e_pref",
      summary: "直接返回结果与校验状态",
      category: "interaction",
    });
    const propId = (prop.json.proposal as { id: string }).id;
    const confirmed = await postJson(`${shell.url}/api/memory/${encodeURIComponent(propId)}/confirm`, { approved: true });
    assert.equal(confirmed.json.approved, true);
    await fetch(`${shell.url}/api/memory/e2e_pref`, { method: "DELETE" });

    // 5. Direct desktop observe + whitelisted click
    const win = await waitForWindow(shell.url);
    const snap1 = await postJson(`${shell.url}/api/desktop/observe`, {
      command: "snapshot",
      args: ["--window-id", win.id, "-i"],
      targetWindow: win.title,
    });
    const snap1Data = (snap1.json.details as { result?: { data?: { snapshot_id?: string; tree?: UiaNode } } })?.result?.data;
    const ping = findNode(
      snap1Data?.tree,
      (n) => n.name === "HarmlessPing" && typeof n.ref_id === "string",
    );
    assert.ok(ping?.ref_id, "Expected HarmlessPing ref_id from snapshot");
    const counter0 = await readCounter(shell.url, win.id);
    assert.equal(counter0.name, "Clicks: 0");

    const clickRes = await postJson(`${shell.url}/api/desktop/act`, {
      command: "click",
      args: [ping.ref_id],
      targetWindow: win.title,
      targetRef: ping.ref_id,
    });
    assert.equal((clickRes.json.details as { blocked?: boolean })?.blocked, false);
    await sleep(300);
    const counter1 = await readCounter(shell.url, win.id);
    assert.equal(counter1.name, "Clicks: 1");

    // 6. Generic ResultToolPlugin invocation (optional Obsidian example)
    const missingTool = await postJson(`${shell.url}/api/tools/nonexistent_tool`, {});
    assert.equal(missingTool.status, 404);
    const obsRes = await postJson(`${shell.url}/api/tools/obsidian_write_note`, {
      notePath: "inbox/phase4-e2e-note",
      title: "Phase 4 示例插件实测",
      body: "验证通用 ResultToolPlugin 挂载与桌面快照核验。",
      tags: ["phase4", "example"],
      links: ["INDEX"],
      indexNote: "INDEX.md",
      verifyWindowId: win.id,
      verifyWindowTitle: win.title,
    });
    assert.equal(obsRes.status, 200);
    const obsDetails = obsRes.json.details as { ok: boolean; wikilink: string; uiVerification?: { verified: boolean } };
    assert.equal(obsDetails.ok, true);
    assert.equal(obsDetails.uiVerification?.verified, true);

    // 7. Tier 2 local confirmation popup (reject) + unwhitelisted block
    const approvalPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for approval_required SSE")), 5_000);
      approvalWaiter = (data) => {
        clearTimeout(timer);
        resolve(data);
      };
    });
    const closeAppPromise = postJson(`${shell.url}/api/desktop/act`, {
      command: "close-app",
      args: [TARGET_TITLE],
      targetWindow: TARGET_TITLE,
    });
    const approvalEvent = await approvalPromise;
    await postJson(`${shell.url}/api/approvals/${encodeURIComponent(String(approvalEvent.id))}/resolve`, { approved: false });
    const closeAppRes = await closeAppPromise;
    assert.equal((closeAppRes.json.details as { blocked?: boolean })?.blocked, true);

    const unwhitelistedRes = await postJson(`${shell.url}/api/desktop/act`, {
      command: "click",
      args: ["@fake:e1"],
      targetWindow: "Windows Explorer",
      targetRef: "@fake:e1",
    });
    assert.equal((unwhitelistedRes.json.details as { blocked?: boolean })?.blocked, true);

    // 8. Offline stub session.prompt() closed loop
    const promptRes = await postJson(`${shell.url}/api/session/prompt`, {
      mode: "stub",
      prompt: "观察 LingxiGateTestTarget 并点击 HarmlessPing 后复核计数",
    });
    assert.equal(promptRes.json.ok, true);
    await sleep(300);
    const counter2 = await readCounter(shell.url, win.id);
    assert.equal(counter2.name, "Clicks: 2");

    const themeChangedEvents = sseEvents.filter((e) => e.event === "theme_changed").length;
    assert.equal(themeChangedEvents, THEME_IDS.length);

    console.log(
      JSON.stringify(
        {
          ok: true,
          shellUrl: shell.url,
          themesVerified: THEME_IDS.length,
          themeChangedSseEvents: themeChangedEvents,
          activeTools: shell.activeTools,
          duplex: {
            framesAccepted: (fr3.json.stats as { keyframesAccepted: number }).keyframesAccepted,
            framesDropped: (fr3.json.stats as { framesDropped: number }).framesDropped,
          },
          memorySlotVerified: true,
          optionalToolExample: {
            name: "obsidian_write_note",
            wikilink: obsDetails.wikilink,
            uiVerified: obsDetails.uiVerification?.verified,
          },
          desktopFlow: {
            counterBefore: counter0.name,
            counterAfterClick: counter1.name,
            counterAfterStubPrompt: counter2.name,
            closeAppRejected: true,
            unwhitelistedBlocked: true,
          },
          sseEventCount: sseEvents.length,
        },
        null,
        2,
      ),
    );
  } finally {
    sseAbort.abort();
    await sseTask;
    await shell.close();
    fs.rmSync(AUDIT_LOG_PATH, { force: true });
    fs.rmSync(HABIT_STORE_PATH, { force: true });
    fs.rmSync(THEME_PREFS_PATH, { force: true });
    fs.rmSync(BOARD_STORE_PATH, { force: true });
    fs.rmSync(OBSIDIAN_SANDBOX, { recursive: true, force: true });
    if (!targetProc.killed && targetProc.exitCode === null) {
      targetProc.kill("SIGKILL");
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
