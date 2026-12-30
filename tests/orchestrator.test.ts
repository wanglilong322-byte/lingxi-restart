import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { AdapterRegistry, LiveCliAdapter, ReadOnlyProbeAdapter, createDefaultAdapters, parseTasklistCsv } from "../src/orchestrator/adapters.ts";
import { canTransitionTaskStatus, type AdapterDispatchConfirmResult, type AdapterDispatchDraft, type BoardTask, type OrchestratorRunRecord } from "../src/orchestrator/contract.ts";
import { DispatchDraftManager } from "../src/orchestrator/dispatch.ts";
import { BOARD_TOOL_NAMES, createBoardResultTools } from "../src/orchestrator/pi-board-tools.ts";
import { ExternalRunManager, parseStreamLine } from "../src/orchestrator/runner.ts";
import { KanbanBoardStore } from "../src/orchestrator/store.ts";
import { createTaskWorktree, inspectWorktreeDiff, removeTaskWorktree } from "../src/orchestrator/worktree.ts";
import { createShellServer } from "../src/shell/server.ts";
import { HardPermissionGate } from "../src/gate/hard-gate.ts";
import { createLingxiHarness } from "../src/harness/pi-session.ts";
import type { DesktopEnvelope, DesktopRunner } from "../src/desktop/contract.ts";

const PROJECT_ROOT = "F:\\新灵犀-新起跑";
const TMP_BOARD = path.join(PROJECT_ROOT, "logs", "test-orchestrator-board.json");
const TMP_HTTP_BOARD = path.join(PROJECT_ROOT, "logs", "test-orchestrator-http-board.json");
const TMP_PI_BOARD = path.join(PROJECT_ROOT, "logs", "test-orchestrator-pi-board.json");
const TMP_PROMPT_BOARD = path.join(PROJECT_ROOT, "logs", "test-orchestrator-prompt-board.json");
const TMP_AUDIT = path.join(PROJECT_ROOT, "logs", "test-orchestrator-audit.jsonl");

function cleanup(filePath: string): void {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

describe("Phase 5 Multi-Agent Orchestrator & Kanban API", () => {
  it("Test 1: default Codex / Antigravity / DSH adapters satisfy AgentAdapter contract and stay read-only", async () => {
    const registry = new AdapterRegistry(
      createDefaultAdapters(
        {
          PATH: "",
          DSH_ENDPOINT: "http://127.0.0.1:9999",
        },
        { processProbeFn: () => new Set() },
      ),
    );
    const ids = registry.list().map((a) => a.id);
    assert.deepEqual(ids, ["codex", "antigravity", "dsh"]);

    const probes = await registry.probeAll();
    assert.equal(probes.length, 3);
    for (const p of probes) {
      assert.equal(p.readOnly, true);
      assert.equal(p.mode, "probe-only");
      assert.ok(p.probedAt);
      assert.equal(p.lastProbedAt, p.probedAt);
      assert.ok(p.summary && p.summary.length > 0);
    }

    const codex = registry.get("codex");
    assert.ok(codex);
    assert.equal(codex.status().health, "standby");
    assert.equal(codex.status().lastProbedAt, codex.status().lastProbeAt);
    assert.ok(codex.status().summary.length > 0);
    const dispatchRes = await codex.dispatch({
      taskId: "t-1",
      title: "Sample read-only task",
      projectId: "proj-1",
    });
    assert.equal(dispatchRes.ok, true);
    assert.equal(dispatchRes.accepted, false);
    assert.equal(dispatchRes.readOnly, true);

    const cancelRes = await codex.cancel("t-1");
    assert.equal(cancelRes.ok, true);
    assert.equal(cancelRes.cancelled, false);

    const dsh = registry.get("dsh");
    assert.ok(dsh);
    assert.equal(dsh.status().health, "ready");
    assert.equal(dsh.status().readOnly, true);
  });

  it("Test 2: ReadOnlyProbeAdapter handles throwing probes gracefully", async () => {
    const broken = new ReadOnlyProbeAdapter({
      id: "broken",
      name: "Broken",
      probeFn() {
        throw new Error("probe_boom");
      },
    });
    const res = await broken.probe();
    assert.equal(res.health, "unavailable");
    assert.equal(res.detail, "probe_boom");
    assert.equal(broken.status().health, "unavailable");
  });

  it("Test 3: KanbanBoardStore handles CRUD, filtering, transitions, validation, and disk reload", () => {
    cleanup(TMP_BOARD);
    const events: string[] = [];
    try {
      const store = new KanbanBoardStore({
        storePath: TMP_BOARD,
        onChange: (ev) => events.push(`${ev.action}:${ev.taskId}`),
      });

      assert.throws(() => store.create({ title: "   " }), /INVALID_TITLE/);
      assert.equal(canTransitionTaskStatus("done", "running"), false);
      assert.equal(canTransitionTaskStatus("done", "queued"), true);

      const t1 = store.create({
        title: "接入 Codex 只读探测",
        projectId: "phase5",
        assignee: "codex",
        summary: "检查 CLI 路径",
      });
      assert.equal(t1.status, "queued");
      assert.equal(store.get(t1.id)?.title, "接入 Codex 只读探测");

      const running = store.update(t1.id, { status: "running", summary: "探测中" });
      assert.equal(running?.status, "running");
      const blocked = store.update(t1.id, { status: "blocked", summary: "等待确认" });
      assert.equal(blocked?.status, "blocked");
      const done = store.update(t1.id, { status: "done", summary: "已完成" });
      assert.equal(done?.status, "done");

      assert.throws(() => store.update(t1.id, { status: "running" }), /INVALID_TRANSITION/);
      const reopened = store.update(t1.id, { status: "queued" });
      assert.equal(reopened?.status, "queued");

      const t2 = store.create({ title: "DSH 预留接口", projectId: "phase5", assignee: "DSH", status: "running" });
      assert.equal(t2.assignee, "dsh");
      assert.equal(store.list({ assignee: "DSH" }).length, 1);
      assert.equal(store.list({ assignee: "dsh" }).length, 1);
      const tCase = store.create({ title: "Codex 大小写归一化", projectId: "phase5", assignee: "Codex" });
      assert.equal(tCase.assignee, "codex");
      store.remove(tCase.id);
      assert.equal(store.list({ status: "running" }).length, 1);
      assert.deepEqual(store.counts(), { queued: 1, running: 1, review: 0, blocked: 0, done: 0 });

      // Persistence reload check
      const reloaded = new KanbanBoardStore({ storePath: TMP_BOARD });
      assert.equal(reloaded.list().length, 2);
      assert.equal(reloaded.get(t2.id)?.assignee, "dsh");

      assert.equal(reloaded.remove(t1.id), true);
      assert.equal(reloaded.remove("missing-id"), false);
      assert.equal(reloaded.list().length, 1);
      assert.ok(events.length >= 5);
    } finally {
      cleanup(TMP_BOARD);
    }
  });

  it("Test 4: Shell server exposes /api/orchestrator/* routes and pushes SSE orchestrator_updated", async () => {
    cleanup(TMP_HTTP_BOARD);
    cleanup(TMP_AUDIT);

    const mockRunner: DesktopRunner = {
      handId: "mock-desktop",
      capabilities: ["uia"],
      async run(command): Promise<DesktopEnvelope> {
        return { ok: true, command, data: [] };
      },
    };

    const shell = await createShellServer({
      port: 0,
      projectRoot: PROJECT_ROOT,
      runner: mockRunner,
      boardStorePath: TMP_HTTP_BOARD,
      auditLogPath: TMP_AUDIT,
      adapters: createDefaultAdapters({ PATH: "" }),
    });

    const controller = new AbortController();
    const sseEvents: Array<{ event: string; data: unknown }> = [];

    const sseReader = (async () => {
      const res = await fetch(`${shell.url}/api/events`, { signal: controller.signal });
      const reader = res.body?.getReader();
      if (!reader) return;
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split("\n\n");
        buf = blocks.pop() ?? "";
        for (const block of blocks) {
          const evLine = block.split("\n").find((l) => l.startsWith("event: "));
          const dataLine = block.split("\n").find((l) => l.startsWith("data: "));
          if (evLine && dataLine) {
            sseEvents.push({
              event: evLine.slice(7).trim(),
              data: JSON.parse(dataLine.slice(6)),
            });
          }
        }
      }
    })().catch(() => undefined);

    try {
      await new Promise((r) => setTimeout(r, 80));

      const state0 = await fetch(`${shell.url}/api/orchestrator/state`).then((r) => r.json());
      assert.equal(state0.ok, true);
      assert.equal(state0.adapters.length, 3);
      assert.equal(state0.tasks.length, 0);

      const adaptersRes = await fetch(`${shell.url}/api/orchestrator/adapters?refresh=1`).then((r) => r.json());
      assert.equal(adaptersRes.ok, true);
      assert.deepEqual(
        adaptersRes.adapters.map((a: { id: string }) => a.id),
        ["codex", "antigravity", "dsh"],
      );

      const badCreate = await fetch(`${shell.url}/api/orchestrator/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "" }),
      });
      assert.equal(badCreate.status, 400);

      const protectedPathCreate = await fetch(`${shell.url}/api/orchestrator/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "touch F:\\新灵犀开发\\源码" }),
      });
      assert.equal(protectedPathCreate.status, 400);
      assert.equal((await protectedPathCreate.json()).error, "PROTECTED_OR_SECRET_BLOCKED");

      const secretCreate = await fetch(`${shell.url}/api/orchestrator/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "leak sk-testsecretkey1234567890" }),
      });
      assert.equal(secretCreate.status, 400);
      assert.equal((await secretCreate.json()).error, "PROTECTED_OR_SECRET_BLOCKED");

      const createRes = await fetch(`${shell.url}/api/orchestrator/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "多代理看板首卡",
          projectId: "lingxi",
          assignee: "antigravity",
          summary: "验证 REST + SSE",
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { ok: boolean; task: BoardTask };
      assert.equal(created.ok, true);
      assert.equal(created.task.status, "queued");

      const patchRes = await fetch(`${shell.url}/api/orchestrator/tasks/${encodeURIComponent(created.task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "running" }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as { ok: boolean; task: BoardTask };
      assert.equal(patched.task.status, "running");

      const missingPatch = await fetch(`${shell.url}/api/orchestrator/tasks/not-exist`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      assert.equal(missingPatch.status, 404);

      const toDoneRes = await fetch(`${shell.url}/api/orchestrator/tasks/${encodeURIComponent(created.task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      assert.equal(toDoneRes.status, 200);
      const invalidTransRes = await fetch(`${shell.url}/api/orchestrator/tasks/${encodeURIComponent(created.task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "running" }),
      });
      assert.equal(invalidTransRes.status, 400);
      assert.equal((await invalidTransRes.json()).error, "INVALID_TRANSITION");
      const reopenRes = await fetch(`${shell.url}/api/orchestrator/tasks/${encodeURIComponent(created.task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "queued" }),
      });
      assert.equal(reopenRes.status, 200);
      await fetch(`${shell.url}/api/orchestrator/tasks/${encodeURIComponent(created.task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "running" }),
      });

      const filtered = await fetch(`${shell.url}/api/orchestrator/tasks?status=running`).then((r) => r.json());
      assert.equal(filtered.tasks.length, 1);

      const delRes = await fetch(`${shell.url}/api/orchestrator/tasks/${encodeURIComponent(created.task.id)}`, {
        method: "DELETE",
      });
      assert.equal(delRes.status, 200);

      await new Promise((r) => setTimeout(r, 100));
      const orchUpdates = sseEvents.filter((e) => e.event === "orchestrator_updated");
      assert.ok(orchUpdates.length >= 3, `Expected >=3 orchestrator_updated SSE events, got ${orchUpdates.length}`);
    } finally {
      controller.abort();
      await sseReader;
      await shell.close();
      cleanup(TMP_HTTP_BOARD);
      cleanup(TMP_AUDIT);
    }
  });

  it("Test 5: Pi board_* tools respect Kanban contract, read-only adapters, and secret/path guards", async () => {
    cleanup(TMP_PI_BOARD);
    cleanup(TMP_AUDIT);
    const boardStore = new KanbanBoardStore({ storePath: TMP_PI_BOARD });
    const adapterRegistry = new AdapterRegistry(createDefaultAdapters({ PATH: "" }));
    await adapterRegistry.probeAll();

    const gate = new HardPermissionGate({
      allowedApps: [],
      allowedWindows: ["LingxiGateTestTarget"],
      allowedTier1Actions: ["click"],
      auditLogPath: TMP_AUDIT,
    });
    const mockRunner: DesktopRunner = {
      handId: "mock-desktop",
      capabilities: ["uia"],
      async run(command): Promise<DesktopEnvelope> {
        return { ok: true, command, data: [] };
      },
    };
    const harness = await createLingxiHarness({
      gate,
      runner: mockRunner,
      projectRoot: PROJECT_ROOT,
      resultTools: createBoardResultTools({ boardStore, adapterRegistry }),
    });

    try {
      for (const name of BOARD_TOOL_NAMES) {
        assert.ok(harness.activeTools.includes(name), `Missing ${name} in activeTools`);
      }

      const createdRes = (await harness.invokeTool("board_create_task", {
        title: "Pi 主控测试卡",
        projectId: "project-1",
        summary: "验证默认值与持久化",
      })) as { details: { ok: boolean; task: BoardTask } };
      assert.equal(createdRes.details.ok, true);
      assert.equal(createdRes.details.task.assignee, "lingxi");
      assert.equal(createdRes.details.task.status, "queued");
      const taskId = createdRes.details.task.id;

      const listRes = (await harness.invokeTool("board_list", {
        assignee: "lingxi",
        projectId: "project-1",
      })) as { details: { ok: boolean; tasks: BoardTask[]; adapters: Array<{ readOnly: boolean }> } };
      assert.equal(listRes.details.ok, true);
      assert.equal(listRes.details.tasks.length, 1);
      assert.equal(listRes.details.adapters.length, 3);
      for (const a of listRes.details.adapters) {
        assert.equal(a.readOnly, true);
      }

      const runRes = (await harness.invokeTool("board_update_task", {
        id: taskId,
        status: "running",
      })) as { details: { ok: boolean; task: BoardTask } };
      assert.equal(runRes.details.ok, true);
      assert.equal(runRes.details.task.status, "running");

      const blkRes = (await harness.invokeTool("board_update_task", {
        id: taskId,
        status: "blocked",
      })) as { details: { ok: boolean; task: BoardTask } };
      assert.equal(blkRes.details.task.status, "blocked");

      const doneRes = (await harness.invokeTool("board_update_task", {
        id: taskId,
        status: "done",
      })) as { details: { ok: boolean; task: BoardTask } };
      assert.equal(doneRes.details.task.status, "done");

      const badTrans = (await harness.invokeTool("board_update_task", {
        id: taskId,
        status: "running",
      })) as { details: { ok: boolean; error: string } };
      assert.equal(badTrans.details.ok, false);
      assert.equal(badTrans.details.error, "INVALID_TRANSITION");

      const reopenRes = (await harness.invokeTool("board_update_task", {
        id: taskId,
        status: "queued",
      })) as { details: { ok: boolean; task: BoardTask } };
      assert.equal(reopenRes.details.ok, true);
      assert.equal(reopenRes.details.task.status, "queued");

      const secretBlocked = (await harness.invokeTool("board_create_task", {
        title: "leak sk-testsecretkey1234567890",
      })) as { details: { ok: boolean; error: string } };
      assert.equal(secretBlocked.details.ok, false);
      assert.equal(secretBlocked.details.error, "PROTECTED_OR_SECRET_BLOCKED");

      const pathBlocked = (await harness.invokeTool("board_create_task", {
        title: "touch F:\\新灵犀开发\\源码",
      })) as { details: { ok: boolean; error: string } };
      assert.equal(pathBlocked.details.ok, false);
      assert.equal(pathBlocked.details.error, "PROTECTED_OR_SECRET_BLOCKED");

      assert.equal(boardStore.list().length, 1);
    } finally {
      await harness.dispose();
      cleanup(TMP_PI_BOARD);
      cleanup(TMP_AUDIT);
    }
  });

  it("Test 6: Shell server Pi session.prompt() drives board_* tools and broadcasts SSE orchestrator_updated", async () => {
    cleanup(TMP_PROMPT_BOARD);
    cleanup(TMP_AUDIT);

    const mockRunner: DesktopRunner = {
      handId: "mock-desktop",
      capabilities: ["uia"],
      async run(command): Promise<DesktopEnvelope> {
        return { ok: true, command, data: [] };
      },
    };

    const shell = await createShellServer({
      port: 0,
      projectRoot: PROJECT_ROOT,
      runner: mockRunner,
      boardStorePath: TMP_PROMPT_BOARD,
      auditLogPath: TMP_AUDIT,
      adapters: createDefaultAdapters({ PATH: "" }),
    });

    const controller = new AbortController();
    const sseEvents: Array<{ event: string; data: Record<string, unknown> }> = [];
    const sseReader = (async () => {
      const res = await fetch(`${shell.url}/api/events`, { signal: controller.signal });
      const reader = res.body?.getReader();
      if (!reader) return;
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split("\n\n");
        buf = blocks.pop() ?? "";
        for (const block of blocks) {
          const evLine = block.split("\n").find((l) => l.startsWith("event: "));
          const dataLine = block.split("\n").find((l) => l.startsWith("data: "));
          if (evLine && dataLine) {
            sseEvents.push({
              event: evLine.slice(7).trim(),
              data: JSON.parse(dataLine.slice(6)) as Record<string, unknown>,
            });
          }
        }
      }
    })().catch(() => undefined);

    try {
      for (const name of BOARD_TOOL_NAMES) {
        assert.ok(shell.activeTools.includes(name), `Missing ${name} in shell.activeTools`);
      }

      await new Promise((r) => setTimeout(r, 80));

      const promptRes = await fetch(`${shell.url}/api/session/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "stub",
          prompt: "board_tool_test: 创建并推进一张灵犀编排看板任务",
        }),
      }).then((r) => r.json()) as {
        ok: boolean;
        toolEvents: Array<{ toolName: string }>;
      };

      assert.equal(promptRes.ok, true);
      assert.deepEqual(
        promptRes.toolEvents.map((e) => e.toolName),
        ["board_create_task", "board_update_task", "board_list"],
      );

      const stateAfterPrompt = (await fetch(`${shell.url}/api/orchestrator/state`).then((r) => r.json())) as {
        tasks: BoardTask[];
      };
      assert.equal(stateAfterPrompt.tasks.length, 1);
      const task = stateAfterPrompt.tasks[0];
      assert.equal(task.assignee, "lingxi");
      assert.equal(task.status, "running");
      assert.equal(task.projectId, "phase5");

      const finishRes = (await fetch(`${shell.url}/api/tools/board_update_task`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: task.id, status: "done" }),
      }).then((r) => r.json())) as { details: { ok: boolean; task: BoardTask } };
      assert.equal(finishRes.details.ok, true);
      assert.equal(finishRes.details.task.status, "done");

      await new Promise((r) => setTimeout(r, 100));
      const orchUpdates = sseEvents.filter((e) => e.event === "orchestrator_updated");
      assert.ok(orchUpdates.length >= 3, `Expected >=3 orchestrator_updated SSE events, got ${orchUpdates.length}`);
      const latestCounts = (orchUpdates[orchUpdates.length - 1]?.data?.counts ?? {}) as { done?: number };
      assert.equal(latestCounts.done, 1);
    } finally {
      controller.abort();
      await sseReader;
      await shell.close();
      cleanup(TMP_PROMPT_BOARD);
      cleanup(TMP_AUDIT);
    }
  });

  it("Test 7: DispatchDraftManager enforces dry-run preview/confirm, single-use draft, and secret/path guards", async () => {
    cleanup(TMP_BOARD);
    const boardStore = new KanbanBoardStore({ storePath: TMP_BOARD });
    const registry = new AdapterRegistry(createDefaultAdapters({ PATH: "" }));
    await registry.probeAll();

    const draftedEvents: string[] = [];
    const resultEvents: string[] = [];
    const manager = new DispatchDraftManager({
      adapterRegistry: registry,
      boardStore,
      onDraft: (d) => draftedEvents.push(d.draftId),
      onResult: (r) => resultEvents.push(r.draftId),
    });

    try {
      for (const adapterId of ["codex", "antigravity", "dsh"] as const) {
        const task = boardStore.create({
          title: `派单演练-${adapterId}`,
          projectId: "project-1",
          assignee: adapterId,
          summary: "验证原文预览与待授权边界",
        });

        const preview = await manager.preview({ taskId: task.id, note: "仅演练确认" });
        assert.equal(preview.ok, true);
        if (!preview.ok) continue;
        const draft = preview.draft;
        assert.equal(draft.adapterId, adapterId);
        assert.equal(draft.channelStatus, "dry-run-unauthorized");
        assert.ok(draft.channelLabel.includes("dry-run / 待授权"));
        assert.equal(draft.readOnly, true);
        assert.equal(draft.requiresConfirmation, true);
        assert.ok(draft.targetBoundary.length > 0);
        assert.ok(draft.payloadText.includes(task.title));
        assert.ok(draft.payloadText.includes("project-1"));
        assert.ok(draft.payloadText.includes("仅演练确认"));
        assert.ok(draft.payloadText.includes(draft.targetBoundary));

        // Cancel flow
        const cancelled = await manager.confirm(draft.draftId, false);
        assert.equal(cancelled.ok, true);
        if (cancelled.ok) {
          assert.equal(cancelled.result.confirmed, false);
          assert.equal(cancelled.result.executed, false);
          assert.equal(cancelled.result.dryRun, true);
          assert.equal(cancelled.result.readOnly, true);
        }

        // Single-use enforcement
        const replay = await manager.confirm(draft.draftId, true);
        assert.equal(replay.ok, false);
        if (!replay.ok) assert.equal(replay.error, "DRAFT_NOT_FOUND");

        // Confirm flow (still dry-run, never dispatches)
        const preview2 = await manager.preview({ taskId: task.id });
        assert.equal(preview2.ok, true);
        if (!preview2.ok) continue;
        const confirmed = await manager.confirm(preview2.draft.draftId, true);
        assert.equal(confirmed.ok, true);
        if (confirmed.ok) {
          assert.equal(confirmed.result.confirmed, true);
          assert.equal(confirmed.result.executed, false);
          assert.equal(confirmed.result.dryRun, true);
          assert.equal(confirmed.result.readOnly, true);
          assert.equal(confirmed.result.channelStatus, "dry-run-unauthorized");
        }
      }

      // Lingxi or unknown adapter cannot create external dispatch draft
      const localTask = boardStore.create({ title: "本地任务", projectId: "project-1", assignee: "lingxi" });
      const badAdapter = await manager.preview({ taskId: localTask.id });
      assert.equal(badAdapter.ok, false);
      if (!badAdapter.ok) assert.equal(badAdapter.error, "ADAPTER_NOT_FOUND");

      // Secret and protected-path guards block preview
      const codexTask = boardStore.create({ title: "正常标题", projectId: "project-1", assignee: "codex" });
      const secretNote = await manager.preview({ taskId: codexTask.id, note: "sk-testsecretkey1234567890" });
      assert.equal(secretNote.ok, false);
      if (!secretNote.ok) assert.equal(secretNote.error, "PROTECTED_OR_SECRET_BLOCKED");

      const pathNote = await manager.preview({ taskId: codexTask.id, note: "touch F:\\新灵犀开发\\源码" });
      assert.equal(pathNote.ok, false);
      if (!pathNote.ok) assert.equal(pathNote.error, "PROTECTED_OR_SECRET_BLOCKED");

      assert.equal(draftedEvents.length, 6);
      assert.equal(resultEvents.length, 6);
    } finally {
      cleanup(TMP_BOARD);
    }
  });

  it("Test 8: Shell /api/orchestrator/dispatch/{preview,confirm} routes keep tasks dry-run and emit SSE", async () => {
    cleanup(TMP_HTTP_BOARD);
    cleanup(TMP_AUDIT);

    const mockRunner: DesktopRunner = {
      handId: "mock-desktop",
      capabilities: ["uia"],
      async run(command): Promise<DesktopEnvelope> {
        return { ok: true, command, data: [] };
      },
    };

    const shell = await createShellServer({
      port: 0,
      projectRoot: PROJECT_ROOT,
      runner: mockRunner,
      boardStorePath: TMP_HTTP_BOARD,
      auditLogPath: TMP_AUDIT,
      adapters: createDefaultAdapters({ PATH: "" }),
    });

    const controller = new AbortController();
    const sseEvents: Array<{ event: string; data: Record<string, unknown> }> = [];
    const sseReader = (async () => {
      const res = await fetch(`${shell.url}/api/events`, { signal: controller.signal });
      const reader = res.body?.getReader();
      if (!reader) return;
      const decoder = new TextDecoder();
      let buf = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const blocks = buf.split("\n\n");
        buf = blocks.pop() ?? "";
        for (const block of blocks) {
          const evLine = block.split("\n").find((l) => l.startsWith("event: "));
          const dataLine = block.split("\n").find((l) => l.startsWith("data: "));
          if (evLine && dataLine) {
            sseEvents.push({
              event: evLine.slice(7).trim(),
              data: JSON.parse(dataLine.slice(6)) as Record<string, unknown>,
            });
          }
        }
      }
    })().catch(() => undefined);

    try {
      await new Promise((r) => setTimeout(r, 80));

      for (const adapterId of ["codex", "antigravity", "dsh"] as const) {
        const created = (await fetch(`${shell.url}/api/orchestrator/tasks`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `HTTP 派单预览-${adapterId}`,
            projectId: "project-1",
            assignee: adapterId,
            summary: "仅预览不真派",
          }),
        }).then((r) => r.json())) as { task: BoardTask };

        const previewRes = await fetch(`${shell.url}/api/orchestrator/dispatch/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId: created.task.id }),
        });
        assert.equal(previewRes.status, 200);
        const previewJson = (await previewRes.json()) as { ok: boolean; draft: AdapterDispatchDraft };
        assert.equal(previewJson.ok, true);
        assert.equal(previewJson.draft.channelStatus, "dry-run-unauthorized");
        assert.ok(previewJson.draft.payloadText.includes(created.task.title));

        const confirmRes = await fetch(`${shell.url}/api/orchestrator/dispatch/confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draftId: previewJson.draft.draftId, confirmed: adapterId !== "dsh" }),
        });
        assert.equal(confirmRes.status, 200);
        const confirmJson = (await confirmRes.json()) as { ok: boolean; result: AdapterDispatchConfirmResult };
        assert.equal(confirmJson.ok, true);
        assert.equal(confirmJson.result.executed, false);
        assert.equal(confirmJson.result.dryRun, true);
        assert.equal(confirmJson.result.confirmed, adapterId !== "dsh");

        // Task status stays queued (never flipped to running)
        const checkState = (await fetch(`${shell.url}/api/orchestrator/tasks`).then((r) => r.json())) as {
          tasks: BoardTask[];
        };
        const persisted = checkState.tasks.find((t) => t.id === created.task.id);
        assert.equal(persisted?.status, "queued");

        // Replaying the consumed draft returns 404
        const replayRes = await fetch(`${shell.url}/api/orchestrator/dispatch/confirm`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draftId: previewJson.draft.draftId, confirmed: true }),
        });
        assert.equal(replayRes.status, 404);

        // Protected path note blocked with 400
        const blockedRes = await fetch(`${shell.url}/api/orchestrator/dispatch/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId: created.task.id, note: "F:\\新灵犀开发\\源码" }),
        });
        assert.equal(blockedRes.status, 400);
        assert.equal((await blockedRes.json()).error, "PROTECTED_OR_SECRET_BLOCKED");
      }

      await new Promise((r) => setTimeout(r, 100));
      assert.equal(sseEvents.filter((e) => e.event === "orchestrator_dispatch_draft").length, 3);
      assert.equal(sseEvents.filter((e) => e.event === "orchestrator_dispatch_result").length, 3);
    } finally {
      controller.abort();
      await sseReader;
      await shell.close();
      cleanup(TMP_HTTP_BOARD);
      cleanup(TMP_AUDIT);
    }
  });

  it("Test 9: WorktreeManager isolates task edits, inspects diff, removes worktree/branch, and blocks traversal", async () => {
    const wt = await createTaskWorktree(PROJECT_ROOT, "t9-worktree-demo");
    const markerFile = path.join(wt.worktreePath, "wt-isolation-marker.txt");
    try {
      assert.ok(fs.existsSync(wt.worktreePath));
      assert.ok(wt.branch.startsWith("lx/task-"));
      assert.ok(wt.baseCommit.length >= 4);

      fs.writeFileSync(markerFile, "isolated edit\n", "utf8");
      // Main working tree must stay completely untouched
      assert.equal(fs.existsSync(path.join(PROJECT_ROOT, "wt-isolation-marker.txt")), false);

      const diff = await inspectWorktreeDiff(wt.worktreePath, wt.baseCommit);
      assert.equal(diff.hasChanges, true);
      assert.ok(diff.changedFiles.some((f) => f.includes("wt-isolation-marker.txt")));

      // Path-traversal guard must refuse paths outside .worktrees/
      const badRm = await removeTaskWorktree(PROJECT_ROOT, path.join(PROJECT_ROOT, "src"), "main");
      assert.equal(badRm.ok, false);
      assert.equal(badRm.error, "PATH_OUTSIDE_WORKTREES_ROOT");
    } finally {
      const removed = await removeTaskWorktree(PROJECT_ROOT, wt.worktreePath, wt.branch);
      assert.equal(removed.ok, true);
      assert.equal(fs.existsSync(wt.worktreePath), false);
    }
  });

  it("Test 10: LiveCliAdapter + ExternalRunManager enforce preview/confirm, stream-json review gate, failure blocked, and cancel", async () => {
    cleanup(TMP_BOARD);
    const mockScript = path.join(PROJECT_ROOT, "logs", "test-mock-cli-agent.mjs");
    fs.writeFileSync(
      mockScript,
      [
        'const mode = process.argv[2] || "ok";',
        'if (mode === "sleep") {',
        '  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "sleeping..." }] } }));',
        '  setTimeout(() => process.exit(0), 15000);',
        '} else if (mode === "fail") {',
        '  console.error("mock boom");',
        '  process.exit(2);',
        '} else {',
        '  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "working on task" }] } }));',
        '  console.log(JSON.stringify({ type: "result", result: "MOCK_DONE_OK" }));',
        '  process.exit(0);',
        '}',
      ].join("\n"),
      "utf8",
    );

    assert.equal(parseStreamLine('{"type":"result","result":"hello"}').isResult, true);
    assert.equal(parseStreamLine('{"item":{"text":"codex step"}}').text, "codex step");
    assert.equal(
      parseStreamLine('{"event":"result","result":{"status":"SUCCESS","response":"LINGXI_OK\\n"}}').text,
      "LINGXI_OK",
    );
    assert.equal(
      parseStreamLine('{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"hi"}}').text,
      "hi",
    );

    const boardStore = new KanbanBoardStore({ storePath: TMP_BOARD });
    const runEvents: OrchestratorRunRecord[] = [];
    const runManager = new ExternalRunManager({
      onRunUpdate: (r) => runEvents.push(r),
      onTaskTransition: (taskId, patch) => {
        boardStore.update(taskId, patch);
      },
    });

    let scriptMode = "ok";
    const adapter = new LiveCliAdapter({
      id: "antigravity",
      name: "Antigravity",
      repoRoot: PROJECT_ROOT,
      runManager,
      resolveBinary: () => process.execPath,
      targetBoundary: "test boundary",
      fallbackProbeDetail: "missing",
      buildCommand: (bin) => ({ command: bin, args: [mockScript, scriptMode] }),
    });
    const registry = new AdapterRegistry([adapter]);
    await registry.probeAll();
    const dispatchManager = new DispatchDraftManager({ adapterRegistry: registry, boardStore });
    const tools = createBoardResultTools({ boardStore, adapterRegistry: registry, dispatchManager, runManager });
    const previewTool = tools.find((t) => t.name === "board_dispatch_preview")!;
    const inspectTool = tools.find((t) => t.name === "board_inspect_run")!;

    try {
      // Direct unconfirmed dispatch MUST be refused
      const direct = await adapter.dispatch({ taskId: "x", title: "direct", projectId: "p" });
      assert.equal(direct.accepted, false);

      // 1) Success flow: preview -> confirm -> running -> review -> inspect -> approve(done)
      const task = boardStore.create({ title: "Mock live ok", projectId: "p1", assignee: "antigravity" });
      const previewOut = JSON.parse(
        (await previewTool.execute({ taskId: task.id, executionMode: "read-only" })).text,
      ) as { ok: boolean; draft: AdapterDispatchDraft; awaitingHumanConfirm: boolean };
      assert.equal(previewOut.ok, true);
      assert.equal(previewOut.awaitingHumanConfirm, true);
      assert.equal(previewOut.draft.channelStatus, "live-authorized");
      assert.equal(boardStore.get(task.id)?.status, "queued");

      const confirmOut = await dispatchManager.confirm(previewOut.draft.draftId, true);
      assert.equal(confirmOut.ok, true);
      assert.ok(confirmOut.ok && confirmOut.result.executed);
      const runId = confirmOut.ok ? confirmOut.result.runId! : "";

      // Wait briefly for child exit -> review
      for (let i = 0; i < 40; i += 1) {
        if (boardStore.get(task.id)?.status === "review") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(boardStore.get(task.id)?.status, "review");

      const inspectOut = JSON.parse((await inspectTool.execute({ runId })).text) as {
        ok: boolean;
        run: OrchestratorRunRecord;
      };
      assert.equal(inspectOut.ok, true);
      assert.equal(inspectOut.run.status, "review");
      assert.equal(inspectOut.run.exitCode, 0);
      assert.ok(inspectOut.run.outputExcerpt.includes("MOCK_DONE_OK"));

      const approved = boardStore.update(task.id, { status: "done" });
      assert.equal(approved?.status, "done");

      // 2) Failure flow: exit 2 -> blocked
      scriptMode = "fail";
      const failTask = boardStore.create({ title: "Mock live fail", projectId: "p1", assignee: "antigravity" });
      const pFail = await dispatchManager.preview({ taskId: failTask.id, executionMode: "read-only" });
      assert.equal(pFail.ok, true);
      if (pFail.ok) await dispatchManager.confirm(pFail.draft.draftId, true);
      for (let i = 0; i < 40; i += 1) {
        if (boardStore.get(failTask.id)?.status === "blocked") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(boardStore.get(failTask.id)?.status, "blocked");

      // 3) Cancel flow: sleep -> cancel -> queued
      scriptMode = "sleep";
      const sleepTask = boardStore.create({ title: "Mock live cancel", projectId: "p1", assignee: "antigravity" });
      const pSleep = await dispatchManager.preview({ taskId: sleepTask.id, executionMode: "read-only" });
      assert.equal(pSleep.ok, true);
      if (pSleep.ok) await dispatchManager.confirm(pSleep.draft.draftId, true);
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(boardStore.get(sleepTask.id)?.status, "running");
      const cancelled = await adapter.cancel(sleepTask.id);
      assert.equal(cancelled.cancelled, true);
      for (let i = 0; i < 40; i += 1) {
        if (boardStore.get(sleepTask.id)?.status === "queued") break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(boardStore.get(sleepTask.id)?.status, "queued");
      assert.ok(runEvents.length >= 3);
    } finally {
      runManager.dispose();
      cleanup(mockScript);
      cleanup(TMP_BOARD);
    }
  });

  it("Test 11: Shell server exposes /api/orchestrator/runs, /cancel, and /cleanup routes", async () => {
    cleanup(TMP_HTTP_BOARD);
    cleanup(TMP_AUDIT);

    const shell = await createShellServer({
      port: 0,
      projectRoot: PROJECT_ROOT,
      runner: {
        handId: "mock-desktop",
        capabilities: ["uia"],
        async run(command): Promise<DesktopEnvelope> {
          return { ok: true, command, data: [] };
        },
      },
      boardStorePath: TMP_HTTP_BOARD,
      auditLogPath: TMP_AUDIT,
      adapters: createDefaultAdapters({ PATH: "" }),
    });

    try {
      const runsRes = await fetch(`${shell.url}/api/orchestrator/runs`).then((r) => r.json());
      assert.equal(runsRes.ok, true);
      assert.deepEqual(runsRes.runs, []);

      const missingRun = await fetch(`${shell.url}/api/orchestrator/runs/nonexistent`);
      assert.equal(missingRun.status, 404);

      const cancelRes = await fetch(`${shell.url}/api/orchestrator/runs/task-x/cancel`, {
        method: "POST",
      }).then((r) => r.json());
      assert.equal(cancelRes.ok, true);
      assert.equal(cancelRes.cancelled, false);

      const cleanupRes = await fetch(`${shell.url}/api/orchestrator/runs/run-x/cleanup`, {
        method: "POST",
      });
      assert.equal(cleanupRes.status, 400);
    } finally {
      await shell.close();
      cleanup(TMP_HTTP_BOARD);
      cleanup(TMP_AUDIT);
    }
  });

  it("Test 12: Local environment health-check probes running processes read-only with caching and graceful errors", async () => {
    const parsed = parseTasklistCsv(
      [
        '"ChatGPT.exe","1234","Console","1","120,000 K"',
        '"Antigravity.exe","5678","Console","1","240,000 K"',
        '"dsh.exe","9012","Console","1","45,000 K"',
        "",
        "not-csv",
      ].join("\r\n"),
    );
    assert.deepEqual([...parsed], ["chatgpt.exe", "antigravity.exe", "dsh.exe"]);

    let probeCalls = 0;
    const registry = new AdapterRegistry(
      createDefaultAdapters(
        { PATH: "", ANTIGRAVITY_AGENT: "1" },
        {
          processProbeFn: () => {
            probeCalls += 1;
            return parsed;
          },
        },
      ),
    );
    const probes = await registry.probeAll();
    assert.equal(probeCalls, 1, "probeAll() should share cached process snapshot across adapters");
    assert.equal(probes.length, 3);

    const codex = registry.get("codex")!.status();
    assert.equal(codex.health, "ready");
    assert.equal(codex.readOnly, true);
    assert.equal(codex.channelStatus, "dry-run-unauthorized");
    assert.ok(codex.detail.includes("ChatGPT.exe"));

    const agy = registry.get("antigravity")!.status();
    assert.equal(agy.health, "ready");
    assert.equal(agy.readOnly, true);
    assert.equal(agy.channelStatus, "dry-run-unauthorized");
    assert.ok(agy.detail.includes("Antigravity.exe"));
    assert.ok(agy.detail.includes("ANTIGRAVITY_AGENT"));

    const dsh = registry.get("dsh")!.status();
    assert.equal(dsh.health, "ready");
    assert.equal(dsh.readOnly, true);
    assert.equal(dsh.channelStatus, "dry-run-unauthorized");
    assert.ok(dsh.detail.includes("dsh.exe"));

    // Throwing process probe must degrade gracefully to standby without throwing
    const fallbackRegistry = new AdapterRegistry(
      createDefaultAdapters(
        { PATH: "" },
        {
          processProbeFn: () => {
            throw new Error("tasklist_unavailable");
          },
        },
      ),
    );
    const fallbackProbes = await fallbackRegistry.probeAll();
    for (const p of fallbackProbes) {
      assert.equal(p.health, "standby");
      assert.equal(p.readOnly, true);
      assert.equal(p.mode, "probe-only");
    }
  });
});
