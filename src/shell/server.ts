import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer } from "ws";
import { AgentDesktopClient } from "../desktop/agent-desktop-client.ts";
import { DesktopHandRouter, type DesktopRunner } from "../desktop/contract.ts";
import {
  QwenOmniRealtimeSession,
  type RealtimeToolSchema,
  type WebSocketLike,
} from "../duplex/realtime-bridge.ts";
import { findSecretOrProtectedViolation, HardPermissionGate } from "../gate/hard-gate.ts";
import type { AuditLogEntry, DesktopActionRequest } from "../gate/types.ts";
import {
  loadLlmConfig,
  loadRealtimeConfig,
  type LlmConfig,
  type RealtimeVoiceConfig,
} from "../harness/llm-config.ts";
import { createLingxiHarness } from "../harness/pi-session.ts";
import { DuplexSlot, type FrameInput } from "../slots/duplex.ts";
import { HabitMemorySlot, type HabitCategory } from "../slots/memory.ts";
import { ResultToolRegistry, type ResultToolPlugin } from "../slots/tools.ts";
import { AdapterRegistry, createDefaultAdapters } from "../orchestrator/adapters.ts";
import { DispatchDraftManager } from "../orchestrator/dispatch.ts";
import {
  isBoardTaskStatus,
  type AgentAdapter,
  type BoardTaskStatus,
  type OrchestratorStateSnapshot,
} from "../orchestrator/contract.ts";
import { createBoardResultTools } from "../orchestrator/pi-board-tools.ts";
import { KanbanBoardStore } from "../orchestrator/store.ts";
import { startOfflineStubServer, type OfflineStubServer } from "./offline-stub.ts";

export const THEME_IDS = [
  "deep-echo",
  "floating-garden",
  "city-pulse",
  "sound-sculpture",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export interface ShellServerOptions {
  host?: string;
  port?: number;
  projectRoot?: string;
  allowedWindows?: string[];
  allowedApps?: string[];
  allowedTier1Actions?: string[];
  auditLogPath?: string;
  habitStorePath?: string;
  themePrefsPath?: string;
  boardStorePath?: string;
  approvalTimeoutMs?: number;
  runner?: DesktopRunner;
  fallbackRunner?: DesktopRunner;
  resultTools?: ResultToolPlugin[];
  adapters?: AgentAdapter[];
  realtimeConfigOverride?: RealtimeVoiceConfig;
  createRealtimeWebSocket?: (url: string, options: { headers: Record<string, string> }) => WebSocketLike;
}

export interface PendingApprovalRecord {
  id: string;
  command: string;
  args: string[];
  targetApp?: string;
  targetWindow?: string;
  targetRef?: string;
  reason: string;
  createdAt: string;
  expiresAt: string;
}

interface PendingApprovalEntry {
  record: PendingApprovalRecord;
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

export interface ShellServerHandle {
  url: string;
  port: number;
  activeTools: string[];
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function safeResolveUnder(baseDir: string, relativePath: string): string | null {
  const normalized = path.normalize(relativePath).replace(/^(\.\.[/\\])+/, "");
  const resolved = path.resolve(baseDir, normalized);
  const rel = path.relative(baseDir, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return null;
  }
  return resolved;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function loadRecentAudit(auditLogPath: string, limit = 50): AuditLogEntry[] {
  if (!fs.existsSync(auditLogPath)) {
    return [];
  }
  const raw = fs.readFileSync(auditLogPath, "utf8").trim();
  if (!raw) {
    return [];
  }
  const lines = raw.split(/\r?\n/).filter(Boolean);
  return lines.slice(-limit).map((line) => JSON.parse(line) as AuditLogEntry);
}

function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}

function loadSavedTheme(themePrefsPath: string): ThemeId {
  if (!fs.existsSync(themePrefsPath)) {
    return "deep-echo";
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(themePrefsPath, "utf8")) as { theme?: unknown };
    return isThemeId(parsed.theme) ? parsed.theme : "deep-echo";
  } catch {
    return "deep-echo";
  }
}

function saveTheme(themePrefsPath: string, theme: ThemeId): void {
  fs.mkdirSync(path.dirname(themePrefsPath), { recursive: true });
  fs.writeFileSync(
    themePrefsPath,
    `${JSON.stringify({ theme, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
}

const REALTIME_TOOLS: RealtimeToolSchema[] = [
  {
    type: "function",
    name: "desktop_observe",
    description:
      "Read-only Windows desktop observation through HardPermissionGate. Examples: command='list-windows' args=[]; command='snapshot' args=['--window-id','w-123','-i'] targetWindow='Title'.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "list-windows, snapshot, status, find, get" },
        args: { type: "array", items: { type: "string" } },
        targetApp: { type: "string" },
        targetWindow: { type: "string" },
      },
      required: ["command"],
    },
  },
  {
    type: "function",
    name: "desktop_act",
    description:
      "Gated Windows desktop action through HardPermissionGate. Tier 1 actions (e.g. click) require targetWindow matching policy allowlist. High-risk actions (e.g. close-app) require local confirmation and may be blocked.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "click, set-value, focus, scroll, close-app, etc." },
        args: { type: "array", items: { type: "string" } },
        targetApp: { type: "string" },
        targetWindow: { type: "string" },
        targetRef: { type: "string" },
        text: { type: "string" },
        confirmReason: { type: "string" },
      },
      required: ["command"],
    },
  },
  {
    type: "function",
    name: "board_list",
    description: "List multi-agent Kanban tasks and read-only adapter states.",
    parameters: {
      type: "object",
      properties: {
        assignee: { type: "string" },
        status: { type: "string" },
        projectId: { type: "string" },
      },
    },
  },
  {
    type: "function",
    name: "board_create_task",
    description: "Create a Kanban task card on the shared orchestrator board.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        projectId: { type: "string" },
        assignee: { type: "string" },
        summary: { type: "string" },
      },
      required: ["title"],
    },
  },
  {
    type: "function",
    name: "board_update_task",
    description: "Update status or summary of an existing Kanban task.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string" },
        status: { type: "string", description: "queued, running, blocked, or done" },
        assignee: { type: "string" },
        summary: { type: "string" },
      },
      required: ["id"],
    },
  },
];

function extractHarnessToolText(result: unknown): { output: string; blocked: boolean } {
  const details = (result as { details?: { blocked?: unknown } } | undefined)?.details;
  const blocked = Boolean(details?.blocked);
  const content = (result as { content?: unknown } | undefined)?.content;
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (part && typeof part === "object" && (part as { type?: unknown }).type === "text") {
        const text = (part as { text?: unknown }).text;
        if (typeof text === "string") parts.push(text);
      }
    }
    if (parts.length > 0) return { output: parts.join("\n"), blocked };
  }
  return { output: JSON.stringify(result ?? { ok: false }), blocked };
}

function findBoardPayloadViolation(body: Record<string, unknown>): string | null {
  const combined = [body.title, body.projectId, body.assignee, body.summary]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join("\n");
  return combined ? findSecretOrProtectedViolation(combined) : null;
}

export async function createShellServer(
  options: ShellServerOptions = {},
): Promise<ShellServerHandle> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 18765;
  const projectRoot = options.projectRoot ?? "F:\\新灵犀-新起跑";
  const publicDir = path.join(projectRoot, "ui", "public");
  const allowedWindows = options.allowedWindows ?? ["LingxiGateTestTarget"];
  const allowedApps = options.allowedApps ?? [];
  const allowedTier1Actions = options.allowedTier1Actions ?? ["click", "set-value", "focus", "scroll"];
  const auditLogPath = options.auditLogPath ?? path.join(projectRoot, "logs", "shell-audit.jsonl");
  const themePrefsPath = options.themePrefsPath ?? path.join(projectRoot, "data", "theme-prefs.json");
  const approvalTimeoutMs = options.approvalTimeoutMs ?? 30_000;

  let activeTheme: ThemeId = loadSavedTheme(themePrefsPath);
  let cachedPujiangModule: string | null = null;
  const vendorLibDir = path.join(publicDir, "vendor", "lib");

  const primaryRunner = options.runner ?? new AgentDesktopClient();
  const handRouter = new DesktopHandRouter({
    primary: primaryRunner,
    ...(options.fallbackRunner ? { fallback: options.fallbackRunner } : {}),
  });

  const sseClients = new Set<http.ServerResponse>();
  const pendingApprovals = new Map<string, PendingApprovalEntry>();
  const activeRealtimeSessions = new Set<QwenOmniRealtimeSession>();
  const wss = new WebSocketServer({ noServer: true });
  let stubServer: OfflineStubServer | undefined;

  const broadcast = (event: string, data: unknown): void => {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      if (!res.destroyed) {
        res.write(chunk);
      }
    }
  };

  const confirmHandler = (req: DesktopActionRequest, reason: string): Promise<boolean> => {
    const id = crypto.randomUUID();
    const now = Date.now();
    const record: PendingApprovalRecord = {
      id,
      command: req.command,
      args: [...(req.args ?? [])],
      ...(req.targetApp ? { targetApp: req.targetApp } : {}),
      ...(req.targetWindow ? { targetWindow: req.targetWindow } : {}),
      ...(req.targetRef ? { targetRef: req.targetRef } : {}),
      reason,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + approvalTimeoutMs).toISOString(),
    };

    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (pendingApprovals.has(id)) {
          pendingApprovals.delete(id);
          broadcast("approval_resolved", { id, approved: false, timedOut: true });
          resolve(false);
        }
      }, approvalTimeoutMs);

      pendingApprovals.set(id, {
        record,
        resolve: (approved: boolean) => {
          clearTimeout(timer);
          pendingApprovals.delete(id);
          broadcast("approval_resolved", { id, approved });
          resolve(approved);
        },
        timer,
      });

      broadcast("approval_required", record);
    });
  };

  const gate = new HardPermissionGate({
    allowedApps,
    allowedWindows,
    allowedTier1Actions,
    allowHeaded: false,
    auditLogPath,
    confirmHandler,
    onAudit: (entry) => broadcast("audit_entry", entry),
  });

  const duplexSlot = new DuplexSlot({
    onEvent: (event) => {
      broadcast("duplex_event", { event, stats: duplexSlot.getStats() });
    },
    onKeyframe: (decision, frame) => {
      broadcast("duplex_keyframe", { decision, source: frame.source ?? "unknown" });
    },
  });

  const memorySlot = new HabitMemorySlot({
    ...(options.habitStorePath ? { storePath: options.habitStorePath } : {}),
    onChange: (snapshot) => broadcast("memory_updated", snapshot),
  });

  const adapterRegistry = new AdapterRegistry(options.adapters ?? createDefaultAdapters());
  await adapterRegistry.probeAll();

  const boardStorePath = options.boardStorePath ?? path.join(projectRoot, "data", "board.json");
  let boardStore!: KanbanBoardStore;
  const buildOrchestratorState = (): OrchestratorStateSnapshot => ({
    tasks: boardStore.list(),
    counts: boardStore.counts(),
    adapters: adapterRegistry.snapshots(),
    updatedAt: new Date().toISOString(),
  });
  boardStore = new KanbanBoardStore({
    storePath: boardStorePath,
    onChange: () => broadcast("orchestrator_updated", buildOrchestratorState()),
  });

  const dispatchManager = new DispatchDraftManager({
    adapterRegistry,
    boardStore,
    onDraft: (draft) => broadcast("orchestrator_dispatch_draft", draft),
    onResult: (result) => broadcast("orchestrator_dispatch_result", result),
  });

  const registry = new ResultToolRegistry();
  for (const boardTool of createBoardResultTools({ boardStore, adapterRegistry })) {
    registry.register(boardTool);
  }
  for (const plugin of options.resultTools ?? []) {
    registry.register(plugin);
  }
  const resultTools = registry.toArray();
  const resultToolNames = registry.listNames();

  const primaryHarness = await createLingxiHarness({
    gate,
    runner: handRouter,
    projectRoot,
    resultTools,
    memorySlot,
  });

  const systemPrompt = [
    "You are Lingxi (灵犀就是 Pi), a real-time duplex desktop assistant and primary multi-agent orchestrator.",
    "Operate Windows UI ONLY via desktop_observe and desktop_act (all gated by HardPermissionGate).",
    "Manage the shared Kanban board via board_list, board_create_task, and board_update_task. External adapters (Codex / Antigravity / DSH) remain read-only probes.",
    ...(resultToolNames.length > 0
      ? [`Available direct-to-result plugins: ${resultToolNames.join(", ")}.`]
      : []),
    "Keep replies concise and result-first.",
  ].join("\n");

  const ensureStubServer = async (): Promise<OfflineStubServer> => {
    if (!stubServer) {
      stubServer = await startOfflineStubServer();
    }
    return stubServer;
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? "/", `http://${host}`);
      const pathname = reqUrl.pathname;

      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const qTheme = reqUrl.searchParams.get("theme");
        const effectiveTheme: ThemeId = isThemeId(qTheme) ? qTheme : activeTheme;
        const entryFile = effectiveTheme === "sound-sculpture" ? "sculpture.html" : "core.html";
        const content = fs.readFileSync(path.join(publicDir, entryFile));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(content);
        return;
      }

      if (req.method === "GET" && pathname === "/core/pujiang-data.js") {
        if (cachedPujiangModule === null) {
          const rawJson = fs.readFileSync(path.join(publicDir, "core", "pujiang.json"), "utf8");
          cachedPujiangModule = `export default ${rawJson};`;
        }
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        });
        res.end(cachedPujiangModule);
        return;
      }

      if (req.method === "GET" && pathname.startsWith("/sculpture/") && pathname.endsWith(".glsl")) {
        const rel = pathname.slice("/sculpture/".length);
        const filePath = safeResolveUnder(path.join(publicDir, "sculpture"), rel);
        if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const glsl = fs.readFileSync(filePath, "utf8");
          res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
          res.end(`export default ${JSON.stringify(glsl)};`);
          return;
        }
      }

      if (req.method === "GET" && (pathname.startsWith("/core/lib/") || pathname.startsWith("/sculpture/lib/"))) {
        const prefix = pathname.startsWith("/core/lib/") ? "/core/lib/" : "/sculpture/lib/";
        const rel = pathname.slice(prefix.length);
        const filePath = safeResolveUnder(vendorLibDir, rel);
        if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
          res.end(fs.readFileSync(filePath));
          return;
        }
      }

      if (req.method === "GET" && !pathname.startsWith("/api/")) {
        const decoded = decodeURIComponent(pathname).replace(/^\/+/, "");
        const filePath = safeResolveUnder(publicDir, decoded);
        if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          const contentType = MIME_TYPES[ext];
          if (contentType) {
            res.writeHead(200, { "Content-Type": contentType });
            res.end(fs.readFileSync(filePath));
            return;
          }
        }
      }

      if (req.method === "GET" && pathname === "/api/status") {
        const llmState = loadLlmConfig(projectRoot);
        const rtState = options.realtimeConfigOverride
          ? { config: options.realtimeConfigOverride, missing: [] as string[] }
          : loadRealtimeConfig(projectRoot);
        sendJson(res, 200, {
          ok: true,
          activeTools: primaryHarness.activeTools,
          resultTools: resultToolNames,
          hands: handRouter.listHands(),
          ui: {
            theme: activeTheme,
            themes: THEME_IDS,
          },
          duplex: duplexSlot.getStats(),
          realtime: {
            configured: Boolean(rtState.config),
            model: rtState.config?.model ?? null,
            voice: rtState.config?.voice ?? null,
            wsPath: "/api/duplex/ws",
            tools: REALTIME_TOOLS.map((t) => t.name),
            activeConnections: activeRealtimeSessions.size,
          },
          memory: {
            confirmed: memorySlot.listConfirmed(),
            pending: memorySlot.listPending(),
          },
          orchestrator: {
            counts: boardStore.counts(),
            adapters: adapterRegistry.snapshots(),
          },
          llm: {
            configured: Boolean(llmState.config),
            provider: llmState.config?.provider ?? null,
            model: llmState.config?.model ?? null,
            baseUrl: llmState.config?.baseUrl ?? null,
            missing: llmState.missing,
            envPath: llmState.envPath,
          },
          policy: {
            allowedWindows,
            allowedApps,
            allowedTier1Actions,
            allowHeaded: false,
          },
          pendingApprovals: [...pendingApprovals.values()].map((p) => p.record),
          recentAudit: loadRecentAudit(auditLogPath, 50),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/ui/theme") {
        sendJson(res, 200, { ok: true, theme: activeTheme, themes: THEME_IDS });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ui/theme") {
        const body = await readJsonBody(req);
        if (!isThemeId(body.theme)) {
          sendJson(res, 400, { ok: false, error: "INVALID_THEME", allowed: THEME_IDS });
          return;
        }
        activeTheme = body.theme;
        saveTheme(themePrefsPath, activeTheme);
        broadcast("theme_changed", { theme: activeTheme });
        sendJson(res, 200, { ok: true, theme: activeTheme });
        return;
      }

      if (req.method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      if (req.method === "POST" && pathname === "/api/duplex/interrupt") {
        const body = await readJsonBody(req);
        const reason = typeof body.reason === "string" ? body.reason : "user_barge_in";
        const result = await duplexSlot.interrupt(reason);
        sendJson(res, 200, { ok: true, interrupt: result, stats: duplexSlot.getStats() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/duplex/frame") {
        const body = await readJsonBody(req);
        const decision = duplexSlot.ingestFrame(body as unknown as FrameInput);
        sendJson(res, 200, { ok: true, decision, stats: duplexSlot.getStats() });
        return;
      }

      if (req.method === "GET" && pathname === "/api/memory") {
        sendJson(res, 200, {
          ok: true,
          confirmed: memorySlot.listConfirmed(),
          pending: memorySlot.listPending(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/orchestrator/state") {
        sendJson(res, 200, {
          ok: true,
          ...buildOrchestratorState(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/orchestrator/adapters") {
        if (reqUrl.searchParams.get("refresh") === "1") {
          await adapterRegistry.probeAll();
          broadcast("orchestrator_updated", buildOrchestratorState());
        }
        sendJson(res, 200, {
          ok: true,
          adapters: adapterRegistry.snapshots(),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/orchestrator/tasks") {
        const statusParam = reqUrl.searchParams.get("status");
        if (statusParam !== null && !isBoardTaskStatus(statusParam)) {
          sendJson(res, 400, { ok: false, error: "INVALID_STATUS" });
          return;
        }
        const projectId = reqUrl.searchParams.get("projectId") ?? undefined;
        const assignee = reqUrl.searchParams.get("assignee") ?? undefined;
        const tasks = boardStore.list({
          ...(statusParam ? { status: statusParam as BoardTaskStatus } : {}),
          ...(projectId ? { projectId } : {}),
          ...(assignee ? { assignee } : {}),
        });
        sendJson(res, 200, { ok: true, tasks, counts: boardStore.counts() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/orchestrator/tasks") {
        const body = await readJsonBody(req);
        const violation = findBoardPayloadViolation(body);
        if (violation) {
          sendJson(res, 400, { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation });
          return;
        }
        try {
          const task = boardStore.create({
            title: String(body.title ?? ""),
            ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
            ...(typeof body.assignee === "string" ? { assignee: body.assignee } : {}),
            ...(body.status !== undefined ? { status: body.status as BoardTaskStatus } : {}),
            ...(typeof body.summary === "string" ? { summary: body.summary } : {}),
          });
          sendJson(res, 201, { ok: true, task, counts: boardStore.counts() });
        } catch (err) {
          const code = err instanceof Error ? err.message : "INVALID_TASK";
          sendJson(res, 400, { ok: false, error: code });
        }
        return;
      }

      const orchTaskMatch = pathname.match(/^\/api\/orchestrator\/tasks\/([^/]+)$/);
      if (req.method === "PATCH" && (orchTaskMatch || pathname === "/api/orchestrator/tasks")) {
        const body = await readJsonBody(req);
        const rawId = orchTaskMatch ? decodeURIComponent(orchTaskMatch[1]) : String(body.id ?? "").trim();
        if (!rawId) {
          sendJson(res, 400, { ok: false, error: "MISSING_TASK_ID" });
          return;
        }
        const violation = findBoardPayloadViolation(body);
        if (violation) {
          sendJson(res, 400, { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation });
          return;
        }
        try {
          const updated = boardStore.update(rawId, {
            ...(typeof body.title === "string" ? { title: body.title } : {}),
            ...(typeof body.projectId === "string" ? { projectId: body.projectId } : {}),
            ...(typeof body.assignee === "string" ? { assignee: body.assignee } : {}),
            ...(body.status !== undefined ? { status: body.status as BoardTaskStatus } : {}),
            ...(typeof body.summary === "string" ? { summary: body.summary } : {}),
          });
          if (!updated) {
            sendJson(res, 404, { ok: false, error: "TASK_NOT_FOUND" });
            return;
          }
          sendJson(res, 200, { ok: true, task: updated, counts: boardStore.counts() });
        } catch (err) {
          const code = err instanceof Error ? err.message : "INVALID_TASK_UPDATE";
          sendJson(res, 400, { ok: false, error: code });
        }
        return;
      }

      if (req.method === "DELETE" && orchTaskMatch) {
        const id = decodeURIComponent(orchTaskMatch[1]);
        const removed = boardStore.remove(id);
        sendJson(res, removed ? 200 : 404, { ok: removed, id, counts: boardStore.counts() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/orchestrator/dispatch/preview") {
        const body = await readJsonBody(req);
        const outcome = await dispatchManager.preview({
          taskId: typeof body.taskId === "string" ? body.taskId : "",
          ...(typeof body.adapterId === "string" ? { adapterId: body.adapterId } : {}),
          ...(typeof body.note === "string" ? { note: body.note } : {}),
        });
        if (!outcome.ok) {
          const status = outcome.error === "TASK_NOT_FOUND" ? 404 : 400;
          sendJson(res, status, outcome);
          return;
        }
        sendJson(res, 200, outcome);
        return;
      }

      if (req.method === "POST" && pathname === "/api/orchestrator/dispatch/confirm") {
        const body = await readJsonBody(req);
        const draftId = typeof body.draftId === "string" ? body.draftId : "";
        const outcome = await dispatchManager.confirm(draftId, body.confirmed === true);
        if (!outcome.ok) {
          const status =
            outcome.error === "DRAFT_NOT_FOUND"
              ? 404
              : outcome.error === "DRAFT_EXPIRED"
                ? 410
                : 400;
          sendJson(res, status, outcome);
          return;
        }
        sendJson(res, 200, outcome);
        return;
      }

      if (req.method === "POST" && pathname === "/api/memory/propose") {
        const body = await readJsonBody(req);
        const proposal = memorySlot.propose({
          key: String(body.key ?? ""),
          summary: String(body.summary ?? ""),
          category: (["interaction", "workflow", "style", "tool"].includes(String(body.category))
            ? String(body.category)
            : "interaction") as HabitCategory,
          ...(typeof body.evidence === "string" ? { evidence: body.evidence } : {}),
        });
        sendJson(res, 200, { ok: true, proposal });
        return;
      }

      const memConfirmMatch = pathname.match(/^\/api\/memory\/([^/]+)\/confirm$/);
      if (req.method === "POST" && memConfirmMatch) {
        const id = decodeURIComponent(memConfirmMatch[1]);
        const body = await readJsonBody(req);
        const outcome = memorySlot.confirmProposal(id, Boolean(body.approved));
        sendJson(res, outcome.ok ? 200 : 404, outcome);
        return;
      }

      const memDeleteMatch = pathname.match(/^\/api\/memory\/([^/]+)$/);
      if (req.method === "DELETE" && memDeleteMatch) {
        const key = decodeURIComponent(memDeleteMatch[1]);
        const removed = memorySlot.remove(key);
        sendJson(res, removed ? 200 : 404, { ok: removed, key });
        return;
      }

      const toolMatch = pathname.match(/^\/api\/tools\/([^/]+)$/);
      if (req.method === "POST" && toolMatch) {
        const toolName = decodeURIComponent(toolMatch[1]);
        if (!registry.get(toolName)) {
          sendJson(res, 404, { ok: false, error: "TOOL_NOT_REGISTERED", toolName });
          return;
        }
        const body = await readJsonBody(req);
        const outcome = await primaryHarness.invokeTool(toolName, body);
        sendJson(res, 200, outcome);
        return;
      }

      if (req.method === "POST" && pathname === "/api/desktop/observe") {
        const body = await readJsonBody(req);
        const result = await primaryHarness.invokeTool("desktop_observe", body);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/api/desktop/act") {
        const body = await readJsonBody(req);
        const result = await primaryHarness.invokeTool("desktop_act", body);
        sendJson(res, 200, result);
        return;
      }

      const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/resolve$/);
      if (req.method === "POST" && approvalMatch) {
        const id = decodeURIComponent(approvalMatch[1]);
        const pending = pendingApprovals.get(id);
        if (!pending) {
          sendJson(res, 404, { ok: false, error: "APPROVAL_NOT_FOUND" });
          return;
        }
        const body = await readJsonBody(req);
        const approved = Boolean(body.approved);
        pending.resolve(approved);
        sendJson(res, 200, { ok: true, id, approved });
        return;
      }

      if (req.method === "POST" && pathname === "/api/session/prompt") {
        const body = await readJsonBody(req);
        const promptText = typeof body.prompt === "string" ? body.prompt.trim() : "";
        const mode = body.mode === "live" ? "live" : "stub";
        if (!promptText) {
          sendJson(res, 400, { ok: false, error: "EMPTY_PROMPT" });
          return;
        }

        let llmConfig: LlmConfig;
        if (mode === "live") {
          const loaded = loadLlmConfig(projectRoot);
          if (!loaded.config) {
            sendJson(res, 400, {
              ok: false,
              error: "LLM_UNCONFIGURED",
              missing: loaded.missing,
              envPath: loaded.envPath,
            });
            return;
          }
          llmConfig = loaded.config;
        } else {
          const stub = await ensureStubServer();
          llmConfig = {
            provider: "openai-compatible",
            api: "openai-completions",
            baseUrl: stub.baseUrl,
            model: "lingxi-offline-stub",
            apiKey: "local-no-key",
            thinkingLevel: "off",
            source: "env",
          };
        }

        const promptHarness = await createLingxiHarness({
          gate,
          runner: handRouter,
          projectRoot,
          llmConfig,
          systemPrompt,
          resultTools,
          memorySlot,
        });
        duplexSlot.setPhase("thinking", "prompt_started");
        duplexSlot.bindAbortHandler(() => promptHarness.abort());
        try {
          const result = await promptHarness.prompt(promptText);
          duplexSlot.setPhase("idle", "prompt_finished");
          sendJson(res, 200, {
            ok: true,
            mode,
            model: llmConfig.model,
            assistantText: result.assistantText,
            toolEvents: result.toolEvents.map((e) => ({
              toolName: e.toolName,
              args: e.args,
              isError: e.isError,
            })),
          });
        } finally {
          duplexSlot.bindAbortHandler(undefined);
          await promptHarness.dispose();
        }
        return;
      }

      sendJson(res, 404, { ok: false, error: "NOT_FOUND" });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  server.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url ?? "/", `http://${host}`);
    if (reqUrl.pathname !== "/api/duplex/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      const rtConfig =
        options.realtimeConfigOverride ?? loadRealtimeConfig(projectRoot).config;
      if (!rtConfig) {
        clientWs.send(
          JSON.stringify({
            type: "error",
            code: "REALTIME_UNCONFIGURED",
            message: "Realtime voice model is not configured in .env.local",
          }),
        );
        clientWs.close(1008, "unconfigured");
        return;
      }

      const habitPrompt = memorySlot.formatForSystemPrompt();
      const rtInstructions = [
        "你是灵犀（Lingxi），运行在桌面灵动岛上的实时双工语音与视觉助手。回答简洁自然、直达结果。",
        "操控 Windows 界面必须先调用 desktop_observe（如 list-windows -> snapshot --window-id <id> -i 并传 targetWindow）拿到元素 ref_id，再调用 desktop_act（click 等）。",
        "所有桌面动作都经过 HardPermissionGate 硬权限闸门；高危命令（如 close-app）需本地弹窗确认，若返回 blocked=true 如实说明已拦截。",
        "可使用 board_list / board_create_task / board_update_task 管理多代理编排看板。",
        habitPrompt,
      ]
        .filter(Boolean)
        .join("\n\n");

      const rtSession = new QwenOmniRealtimeSession({
        config: rtConfig,
        duplexSlot,
        instructions: rtInstructions,
        tools: REALTIME_TOOLS,
        onToolCall: async (call) => {
          const outcome = await primaryHarness.invokeTool(call.name, call.args);
          const { output, blocked } = extractHarnessToolText(outcome);
          return { output, blocked, isError: false };
        },
        ...(options.createRealtimeWebSocket
          ? { createWebSocket: options.createRealtimeWebSocket }
          : {}),
        onClientEvent: (event) => {
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify(event));
          }
        },
        onClose: () => {
          activeRealtimeSessions.delete(rtSession);
          if (clientWs.readyState === 1) {
            clientWs.close(1000, "upstream_closed");
          }
        },
      });

      activeRealtimeSessions.add(rtSession);
      rtSession.connect();

      clientWs.on("message", async (data, isBinary) => {
        if (isBinary) {
          const buf = Buffer.isBuffer(data)
            ? data
            : Buffer.from(data as ArrayBuffer);
          rtSession.appendAudioBuffer(buf);
          return;
        }
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(data.toString()) as Record<string, unknown>;
        } catch {
          return;
        }
        const msgType = String(msg.type ?? "");
        if (msgType === "audio" && typeof msg.data === "string") {
          rtSession.appendAudioBase64(msg.data);
        } else if (msgType === "image" && typeof msg.data === "string") {
          const decision = rtSession.appendImageFrame({
            imageBase64: msg.data,
            ...(Array.isArray(msg.samples) ? { samples: msg.samples as number[] } : {}),
            ...(typeof msg.hash === "string" ? { hash: msg.hash } : {}),
            ...(typeof msg.force === "boolean" ? { force: msg.force } : {}),
            ...(typeof msg.timestampMs === "number" ? { timestampMs: msg.timestampMs } : {}),
            source: typeof msg.source === "string" ? msg.source : "browser_screen",
          });
          if (clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: "frame_decision", decision }));
          }
        } else if (msgType === "text" && typeof msg.text === "string") {
          rtSession.sendTextTurn(msg.text);
        } else if (msgType === "interrupt") {
          await rtSession.interrupt(
            typeof msg.reason === "string" ? msg.reason : "client_barge_in",
          );
        } else if (msgType === "commit") {
          rtSession.commitAudio();
        } else if (msgType === "ping" && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        }
      });

      const cleanup = () => {
        rtSession.close();
        activeRealtimeSessions.delete(rtSession);
      };
      clientWs.on("close", cleanup);
      clientWs.on("error", cleanup);
    });
  });

  await new Promise<void>((resolve) => server.listen(requestedPort, host, () => resolve()));
  const address = server.address();
  if (!address || typeof address !== "object") {
    throw new Error("Failed to bind shell server");
  }

  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    activeTools: primaryHarness.activeTools,
    async close(): Promise<void> {
      for (const rt of [...activeRealtimeSessions]) {
        rt.close();
      }
      activeRealtimeSessions.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      for (const entry of [...pendingApprovals.values()]) {
        entry.resolve(false);
      }
      for (const res of sseClients) {
        res.destroy();
      }
      sseClients.clear();
      if (stubServer) {
        await stubServer.close();
        stubServer = undefined;
      }
      await primaryHarness.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
