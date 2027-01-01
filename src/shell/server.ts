import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer } from "ws";
import { AgentDesktopClient } from "../desktop/agent-desktop-client.ts";
import { DesktopHandRouter, type DesktopRunner } from "../desktop/contract.ts";
import { runCuaDesktopLoop, shouldRouteToCuaLoop } from "../desktop/cua-loop.ts";
import { normalizeSpokenIntent, SPOKEN_INTENT_RULES_PROMPT } from "../desktop/spoken-intent.ts";
import { executeFastDesktopIntent, parseFastDesktopIntent } from "../desktop/fast-intent.ts";
import { disposeDefaultJpegWorker, getDefaultJpegWorker } from "../desktop/jpeg-worker.ts";
import { disposeDefaultWinNativeWorker } from "../desktop/win-native-worker.ts";
import { CuaMacroCache } from "../desktop/macro-cache.ts";
import { SpeculationGate } from "../desktop/speculation-gate.ts";
import { LocalSenseVoiceEngine } from "../duplex/local-asr.ts";
import { findSecretOrProtectedViolation, HardPermissionGate } from "../gate/hard-gate.ts";
import type { AuditLogEntry, DesktopActionRequest } from "../gate/types.ts";
import {
  fetchMagpieModels,
  fetchModelsForProtocol,
  loadLlmConfig,
  loadSavedLlmPrefs,
  maskApiKey,
  normalizeProtocolBaseUrl,
  probeLlmConnection,
  protocolToPiApi,
  saveLlmPrefs,
  type LlmConfig,
  type LlmProtocol,
  type SavedLlmPrefs,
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
import { ExternalRunManager } from "../orchestrator/runner.ts";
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
  permissionsPrefsPath?: string;
  llmPrefsPath?: string;
  modelsDir?: string;
  enableAiCursorOverlay?: boolean;
  fullDesktopControl?: boolean;
  useFastGridEngine?: boolean;
  approvalTimeoutMs?: number;
  runner?: DesktopRunner;
  fallbackRunner?: DesktopRunner;
  resultTools?: ResultToolPlugin[];
  adapters?: AgentAdapter[];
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

function loadSavedDesktopControl(prefsPath: string, defaultValue: boolean): boolean {
  if (!fs.existsSync(prefsPath)) {
    return defaultValue;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(prefsPath, "utf8")) as { fullDesktopControl?: unknown };
    return typeof parsed.fullDesktopControl === "boolean" ? parsed.fullDesktopControl : defaultValue;
  } catch {
    return defaultValue;
  }
}

function saveDesktopControl(prefsPath: string, enabled: boolean): void {
  fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
  fs.writeFileSync(
    prefsPath,
    `${JSON.stringify({ fullDesktopControl: enabled, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
}

const VALID_PROTOCOLS: ReadonlySet<string> = new Set(["openai", "anthropic", "gemini", "qwen-realtime"]);

function isLocalhostHost(urlString: string): boolean {
  try {
    const h = new URL(urlString).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

const PHYSICAL_CURSOR_COMMANDS: ReadonlySet<string> = new Set([
  "mouse-click",
  "mouse-move",
  "drag",
  "double-click",
  "triple-click",
  "click",
  "focus-window",
  "launch",
]);

function extractXyFromArgs(args: string[]): { x: number; y: number } | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const token = String(args[i] ?? "").trim();
    let val: string | undefined;
    if (token === "--xy" && i + 1 < args.length) {
      val = String(args[i + 1] ?? "").trim();
    } else if (token.startsWith("--xy=")) {
      val = token.slice(5).trim();
    }
    if (val) {
      const parts = val.split(",");
      if (parts.length === 2) {
        const x = Number(parts[0].trim());
        const y = Number(parts[1].trim());
        if (Number.isFinite(x) && Number.isFinite(y)) {
          return { x, y };
        }
      }
    }
  }
  return undefined;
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
  const permissionsPrefsPath =
    options.permissionsPrefsPath ?? path.join(projectRoot, "data", "desktop-permissions.json");
  const llmPrefsPath = options.llmPrefsPath ?? path.join(projectRoot, "data", "llm-prefs.json");
  let llmPrefs: SavedLlmPrefs = loadSavedLlmPrefs(llmPrefsPath);
  const cuaMacroCache = new CuaMacroCache(path.join(projectRoot, "data", "cua-macro-cache.json"));
  const speculationGate = new SpeculationGate();
  const resolveEffectiveLlmConfig = (): LlmConfig | null => {
    if (llmPrefs.channel === "custom" && llmPrefs.custom?.baseUrl && llmPrefs.custom?.model) {
      const protocol = VALID_PROTOCOLS.has(llmPrefs.custom.protocol)
        ? llmPrefs.custom.protocol
        : "openai";
      const mapped = protocolToPiApi(protocol);
      const baseUrl = llmPrefs.custom.baseUrl.replace(/\/$/, "");
      const apiKey = llmPrefs.custom.apiKey || (isLocalhostHost(baseUrl) ? "local-no-key" : "");
      if (apiKey) {
        return {
          provider: mapped.provider,
          api: mapped.api,
          baseUrl,
          model: llmPrefs.custom.model,
          visionModel: llmPrefs.custom.visionModel || llmPrefs.custom.model,
          supportsImages: true,
          apiKey,
          thinkingLevel: "off",
          source: "dotenv",
        };
      }
    }
    const loaded = loadLlmConfig(projectRoot);
    if (!loaded.config) return null;
    const overrideModel = llmPrefs.magpieModel || llmPrefs.model;
    if (overrideModel) {
      return {
        ...loaded.config,
        model: overrideModel,
        visionModel: loaded.config.visionModel || overrideModel,
      };
    }
    return loaded.config;
  };
  const buildSanitizedLlmConfig = () => {
    const loaded = loadLlmConfig(projectRoot);
    const effective = resolveEffectiveLlmConfig();
    const custom = llmPrefs.custom;
    const protocol: LlmProtocol =
      custom && VALID_PROTOCOLS.has(custom.protocol) ? custom.protocol : "openai";
    return {
      ok: true,
      channel: llmPrefs.channel,
      magpie: {
        baseUrl: loaded.config?.baseUrl ?? null,
        model: llmPrefs.magpieModel || llmPrefs.model || loaded.config?.model || null,
      },
      custom: {
        protocol,
        baseUrl: custom?.baseUrl ?? "",
        model: custom?.model ?? "",
        visionModel: custom?.visionModel ?? "",
        hasApiKey: Boolean(custom?.apiKey),
        apiKeyMasked: maskApiKey(custom?.apiKey ?? ""),
      },
      active: {
        configured: Boolean(effective),
        channel: llmPrefs.channel,
        provider: effective?.provider ?? null,
        api: effective?.api ?? null,
        baseUrl: effective?.baseUrl ?? null,
        model: effective?.model ?? null,
      },
    };
  };
  const localAsrEngine = new LocalSenseVoiceEngine(
    options.modelsDir ?? path.join(projectRoot, "models"),
  );
  const hasExplicitAllowlist =
    options.allowedWindows !== undefined || options.allowedApps !== undefined;
  const initialFullDesktopControl =
    options.fullDesktopControl !== undefined
      ? Boolean(options.fullDesktopControl)
      : hasExplicitAllowlist
        ? false
        : loadSavedDesktopControl(permissionsPrefsPath, true);
  const approvalTimeoutMs = options.approvalTimeoutMs ?? 30_000;

  let activeTheme: ThemeId = loadSavedTheme(themePrefsPath);
  let cachedPujiangModule: string | null = null;
  const vendorLibDir = path.join(publicDir, "vendor", "lib");

  const primaryRunner =
    options.runner ??
    new AgentDesktopClient({
      enableAiCursorOverlay: Boolean(options.enableAiCursorOverlay),
      cursorLabel: "AI",
    });
  const handRouter = new DesktopHandRouter({
    primary: primaryRunner,
    ...(options.fallbackRunner ? { fallback: options.fallbackRunner } : {}),
  });

  const sseClients = new Set<http.ServerResponse>();
  const pendingApprovals = new Map<string, PendingApprovalEntry>();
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
    allowLaunchByDefault: true,
    fullDesktopControl: initialFullDesktopControl,
    auditLogPath,
    confirmHandler,
    onBeforeExecute: (_req, compiled) => {
      if (PHYSICAL_CURSOR_COMMANDS.has(compiled.command)) {
        const xy = extractXyFromArgs(compiled.args);
        broadcast("ai_cursor_action", {
          command: compiled.command,
          ...(xy ? xy : {}),
          phase: "before",
          ts: Date.now(),
        });
      }
    },
    onAudit: (entry) => {
      broadcast("audit_entry", entry);
      if (entry.executed && PHYSICAL_CURSOR_COMMANDS.has(entry.command)) {
        const xy = extractXyFromArgs(entry.args);
        broadcast("ai_cursor_action", {
          command: entry.command,
          ...(xy ? xy : {}),
          phase: "after",
          ts: Date.now(),
        });
      }
    },
  });

  const buildPolicySnapshot = () => ({
    allowedWindows,
    allowedApps,
    allowedTier1Actions,
    allowHeaded: gate.isFullDesktopControlEnabled(),
    allowLaunchByDefault: true,
    fullDesktopControl: gate.isFullDesktopControlEnabled(),
  });

  const buildDesktopPolicyPrompt = (): string => {
    if (gate.isFullDesktopControlEnabled()) {
      return "已开通全局桌面操控总授权，可直接对任意窗口执行 desktop_observe 和 desktop_act；仅涉及密钥/密码、删除文件或高危系统命令才需二次确认。";
    }
    return "常规桌面操作按白名单校验；高危命令需本地弹窗确认，若返回 blocked=true 如实说明已拦截。";
  };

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

  const boardStorePath = options.boardStorePath ?? path.join(projectRoot, "data", "board.json");
  let boardStore!: KanbanBoardStore;
  let adapterRegistry!: AdapterRegistry;
  let runManager!: ExternalRunManager;
  const buildOrchestratorState = (): OrchestratorStateSnapshot => ({
    tasks: boardStore.list(),
    counts: boardStore.counts(),
    adapters: adapterRegistry.snapshots(),
    runs: runManager.listRuns(),
    updatedAt: new Date().toISOString(),
  });
  boardStore = new KanbanBoardStore({
    storePath: boardStorePath,
    onChange: () => broadcast("orchestrator_updated", buildOrchestratorState()),
  });

  runManager = new ExternalRunManager({
    onRunUpdate: (run) => {
      broadcast("orchestrator_run_updated", run);
      broadcast("orchestrator_updated", buildOrchestratorState());
    },
    onTaskTransition: (taskId, patch) => {
      try {
        boardStore.update(taskId, patch);
      } catch {
        // ignore transition errors if task was deleted mid-run
      }
    },
  });

  adapterRegistry = new AdapterRegistry(
    options.adapters ??
      createDefaultAdapters(process.env, {
        repoRoot: projectRoot,
        runManager,
        enableLive: true,
      }),
  );
  await adapterRegistry.probeAll();

  const dispatchManager = new DispatchDraftManager({
    adapterRegistry,
    boardStore,
    onDraft: (draft) => broadcast("orchestrator_dispatch_draft", draft),
    onResult: (result) => broadcast("orchestrator_dispatch_result", result),
  });

  const registry = new ResultToolRegistry();
  for (const boardTool of createBoardResultTools({
    boardStore,
    adapterRegistry,
    dispatchManager,
    runManager,
  })) {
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
    getLlmConfig: resolveEffectiveLlmConfig,
    resultTools,
    memorySlot,
  });

  const systemPrompt = [
    "你是灵犀（Lingxi），极速静默桌面助手。",
    "看板外部助手（antigravity/codex）支持经 board_dispatch_preview 弹出原文预览窗由用户确认后启动（隔离 git worktree 或只读模式）；严禁谎称未经用户确认的任务已在后台运行；任务进入 review 后可调用 board_inspect_run 只读验收并汇报结果。",
    ...(resultToolNames.length > 0 ? [`扩展工具: ${resultToolNames.join(", ")}。`] : []),
    SPOKEN_INTENT_RULES_PROMPT,
    "回复极简（≤1句），直接报结果。",
  ].join("\n");

  let warmLiveHarness: { key: string; harness: LingxiHarness; turnCount: number } | null = null;
  let warmLiveChain: Promise<void> = Promise.resolve();
  let livePromptEpoch = 0;
  let activeLiveAbort: AbortController | null = null;
  let lastVoicePrompt = { text: "", at: 0 };
  let lastTakeoverAt = 0;
  const disposeWarmLiveHarness = async (): Promise<void> => {
    const old = warmLiveHarness;
    warmLiveHarness = null;
    if (old) {
      await old.harness.dispose();
    }
  };

  const flushInterruptPipeline = async (reason: string) => {
    const hadActiveTask = activeLiveAbort !== null || duplexSlot.getStats().phase !== "idle";
    if (reason === "user_mouse_takeover" && hadActiveTask) {
      lastTakeoverAt = Date.now();
    }
    livePromptEpoch += 1;
    activeLiveAbort?.abort();
    const speculationCancelled = speculationGate.cancel(reason);
    let approvalsCleared = 0;
    for (const entry of [...pendingApprovals.values()]) {
      clearTimeout(entry.timer);
      entry.resolve(false);
      approvalsCleared += 1;
    }
    if (approvalsCleared > 0) {
      broadcast("approvals_cleared", { reason, count: approvalsCleared });
    }
    const interrupt = await duplexSlot.interrupt(reason);
    duplexSlot.setPhase("idle", "interrupt_complete");
    const hadWarmHarness = warmLiveHarness !== null;
    await disposeWarmLiveHarness();
    lastVoicePrompt = { text: "", at: 0 };
    broadcast("ai_task_state", { active: false, reason });
    if (
      hadActiveTask ||
      approvalsCleared > 0 ||
      speculationCancelled ||
      reason === "user_emergency_stop" ||
      reason === "voice_cancel" ||
      reason === "user_mouse_takeover"
    ) {
      appendAuditEntry({
        timestamp: new Date().toISOString(),
        source: "prompt:aborted",
        command: "duplex-interrupt",
        args: [] as string[],
        tier: "tier0_readonly",
        allowed: true,
        executed: true,
        ok: false,
        aborted: true,
        reason,
        hadActiveTask,
        approvalsCleared,
        speculationCancelled,
      });
    }
    return {
      interrupt,
      flushed: {
        approvalsCleared,
        warmHarnessDisposed: hadWarmHarness,
        speculationCancelled,
      },
    };
  };

  const ensureStubServer = async (): Promise<OfflineStubServer> => {
    if (!stubServer) {
      stubServer = await startOfflineStubServer();
    }
    return stubServer;
  };

  const appendAuditEntry = (entry: Record<string, unknown>): void => {
    try {
      fs.mkdirSync(path.dirname(auditLogPath), { recursive: true });
      fs.appendFileSync(auditLogPath, `${JSON.stringify(entry)}\n`, "utf8");
    } catch {
      // Non-fatal audit write error
    }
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

      if (req.method === "GET" && pathname === "/island") {
        const content = fs.readFileSync(path.join(publicDir, "island.html"));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(content);
        return;
      }

      if (req.method === "GET" && pathname === "/subtitle") {
        const content = fs.readFileSync(path.join(publicDir, "subtitle.html"));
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
        const effectiveLlm = resolveEffectiveLlmConfig();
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
          cuaMacroCacheCount: cuaMacroCache.size(),
          speculation: speculationGate.getStats(),
          realtime: {
            configured: false,
          },
          voice: {
            localAsrAvailable: localAsrEngine.getStatus().available,
            browserSpeechFallback: true,
          },
          localAsr: {
            ...localAsrEngine.getStatus(),
            wsPath: "/api/asr/ws",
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
            configured: Boolean(effectiveLlm),
            channel: llmPrefs.channel,
            provider: effectiveLlm?.provider ?? null,
            api: effectiveLlm?.api ?? null,
            model: effectiveLlm?.model ?? null,
            visionModel: effectiveLlm?.visionModel ?? effectiveLlm?.model ?? null,
            baseUrl: effectiveLlm?.baseUrl ?? null,
            missing: llmState.missing,
            envPath: llmState.envPath,
          },
          policy: buildPolicySnapshot(),
          pendingApprovals: [...pendingApprovals.values()].map((p) => p.record),
          recentAudit: loadRecentAudit(auditLogPath, 50),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/llm/models") {
        const magpieLoaded = loadLlmConfig(projectRoot);
        const baseUrl = magpieLoaded.config?.baseUrl ?? "";
        const currentModel = llmPrefs.magpieModel || llmPrefs.model || magpieLoaded.config?.model || null;
        const fetched = baseUrl ? await fetchMagpieModels(baseUrl) : [];
        const models = [...fetched];
        if (currentModel && !models.some((m) => m.id === currentModel)) {
          models.unshift({
            id: currentModel,
            name: currentModel,
            free: /hy4\.1-flash/i.test(currentModel),
            supportsImage: true,
            supportsTools: true,
          });
        }
        sendJson(res, 200, {
          ok: true,
          currentModel,
          baseUrl: baseUrl || null,
          models,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/llm/model") {
        const body = await readJsonBody(req);
        const nextModel = typeof body.model === "string" ? body.model.trim() : "";
        if (!nextModel) {
          sendJson(res, 400, { ok: false, error: "INVALID_MODEL" });
          return;
        }
        const violation = findSecretOrProtectedViolation(nextModel);
        if (violation) {
          sendJson(res, 400, { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation });
          return;
        }
        llmPrefs = {
          ...llmPrefs,
          channel: "magpie",
          magpieModel: nextModel,
        };
        saveLlmPrefs(llmPrefsPath, llmPrefs);
        await disposeWarmLiveHarness();
        broadcast("llm_updated", { channel: "magpie", model: nextModel });
        sendJson(res, 200, { ok: true, channel: "magpie", model: nextModel });
        return;
      }

      if (req.method === "GET" && pathname === "/api/llm/config") {
        sendJson(res, 200, buildSanitizedLlmConfig());
        return;
      }

      if (req.method === "POST" && pathname === "/api/llm/config") {
        const body = await readJsonBody(req);
        const channel = body.channel === "custom" ? "custom" : body.channel === "magpie" ? "magpie" : null;
        if (!channel) {
          sendJson(res, 400, { ok: false, error: "INVALID_CHANNEL" });
          return;
        }
        if (channel === "magpie") {
          const nextMagpieModel =
            typeof body.magpieModel === "string" && body.magpieModel.trim()
              ? body.magpieModel.trim()
              : llmPrefs.magpieModel;
          if (nextMagpieModel) {
            const v = findSecretOrProtectedViolation(nextMagpieModel);
            if (v) {
              sendJson(res, 400, { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation: v });
              return;
            }
          }
          llmPrefs = {
            ...llmPrefs,
            channel: "magpie",
            ...(nextMagpieModel ? { magpieModel: nextMagpieModel } : {}),
          };
          saveLlmPrefs(llmPrefsPath, llmPrefs);
          await disposeWarmLiveHarness();
          const sanitized = buildSanitizedLlmConfig();
          broadcast("llm_updated", sanitized.active);
          sendJson(res, 200, sanitized);
          return;
        }

        const rawProtocol = typeof body.protocol === "string" ? body.protocol.trim().toLowerCase() : "openai";
        if (!VALID_PROTOCOLS.has(rawProtocol)) {
          sendJson(res, 400, { ok: false, error: "INVALID_PROTOCOL" });
          return;
        }
        const protocol = rawProtocol as LlmProtocol;
        const rawBaseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
        const baseUrl = normalizeProtocolBaseUrl(protocol, rawBaseUrl);
        const model = typeof body.model === "string" ? body.model.trim() : "";
        const visionModel = typeof body.visionModel === "string" ? body.visionModel.trim() : "";
        if (!/^https?:\/\//i.test(baseUrl)) {
          sendJson(res, 400, { ok: false, error: "INVALID_BASE_URL" });
          return;
        }
        if (!model) {
          sendJson(res, 400, { ok: false, error: "INVALID_MODEL" });
          return;
        }
        const urlViolation = findSecretOrProtectedViolation(baseUrl);
        const modelViolation = findSecretOrProtectedViolation(model);
        const visionModelViolation = visionModel ? findSecretOrProtectedViolation(visionModel) : undefined;
        if (urlViolation || modelViolation || visionModelViolation) {
          sendJson(res, 400, {
            ok: false,
            error: "PROTECTED_OR_SECRET_BLOCKED",
            violation: urlViolation || modelViolation || visionModelViolation,
          });
          return;
        }
        const submittedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        const clearApiKey = body.clearApiKey === true;
        const apiKey = clearApiKey ? "" : (submittedKey || llmPrefs.custom?.apiKey || "");
        if (!apiKey && !isLocalhostHost(baseUrl)) {
          sendJson(res, 400, { ok: false, error: "API_KEY_REQUIRED" });
          return;
        }
        llmPrefs = {
          ...llmPrefs,
          channel: "custom",
          custom: {
            protocol,
            baseUrl,
            apiKey,
            model,
            ...(visionModel ? { visionModel } : {}),
          },
        };
        saveLlmPrefs(llmPrefsPath, llmPrefs);
        await disposeWarmLiveHarness();
        const sanitized = buildSanitizedLlmConfig();
        broadcast("llm_updated", sanitized.active);
        sendJson(res, 200, sanitized);
        return;
      }

      if (req.method === "POST" && pathname === "/api/llm/fetch-models") {
        const body = await readJsonBody(req);
        const rawProtocol = typeof body.protocol === "string" ? body.protocol.trim().toLowerCase() : "openai";
        if (!VALID_PROTOCOLS.has(rawProtocol)) {
          sendJson(res, 400, { ok: false, error: "INVALID_PROTOCOL" });
          return;
        }
        const protocol = rawProtocol as LlmProtocol;
        const rawBaseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
        const baseUrl = normalizeProtocolBaseUrl(protocol, rawBaseUrl);
        if (!/^https?:\/\//i.test(baseUrl)) {
          sendJson(res, 400, { ok: false, error: "INVALID_BASE_URL" });
          return;
        }
        const fetchUrlViolation = findSecretOrProtectedViolation(baseUrl);
        if (fetchUrlViolation) {
          sendJson(res, 400, { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation: fetchUrlViolation });
          return;
        }
        const submittedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        const apiKey = submittedKey || llmPrefs.custom?.apiKey || "";
        const models = await fetchModelsForProtocol({ protocol, baseUrl, apiKey, timeoutMs: 8000 });
        sendJson(res, 200, { ok: true, protocol, baseUrl, models });
        return;
      }

      if (req.method === "POST" && pathname === "/api/llm/test") {
        const body = await readJsonBody(req);
        let testCfg: LlmConfig | null = null;
        if (body.channel === "magpie") {
          const loaded = loadLlmConfig(projectRoot);
          if (loaded.config) {
            const overrideModel =
              (typeof body.magpieModel === "string" && body.magpieModel.trim()) ||
              llmPrefs.magpieModel ||
              llmPrefs.model ||
              loaded.config.model;
            const overrideViolation = findSecretOrProtectedViolation(overrideModel);
            if (overrideViolation) {
              sendJson(res, 400, { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation: overrideViolation });
              return;
            }
            testCfg = { ...loaded.config, model: overrideModel };
          }
        } else {
          const rawProtocol = typeof body.protocol === "string" ? body.protocol.trim().toLowerCase() : "openai";
          if (!VALID_PROTOCOLS.has(rawProtocol)) {
            sendJson(res, 400, { ok: false, error: "INVALID_PROTOCOL" });
            return;
          }
          const protocol = rawProtocol as LlmProtocol;
          const rawBaseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
          const baseUrl = normalizeProtocolBaseUrl(protocol, rawBaseUrl);
          const model = typeof body.model === "string" ? body.model.trim() : "";
          if (!/^https?:\/\//i.test(baseUrl) || !model) {
            sendJson(res, 400, { ok: false, error: "INVALID_BASE_URL_OR_MODEL" });
            return;
          }
          const testUrlViolation = findSecretOrProtectedViolation(baseUrl);
          const testModelViolation = findSecretOrProtectedViolation(model);
          if (testUrlViolation || testModelViolation) {
            sendJson(res, 400, {
              ok: false,
              error: "PROTECTED_OR_SECRET_BLOCKED",
              violation: testUrlViolation || testModelViolation,
            });
            return;
          }
          const submittedKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
          const apiKey = submittedKey || llmPrefs.custom?.apiKey || (isLocalhostHost(baseUrl) ? "local-no-key" : "");
          if (!apiKey) {
            sendJson(res, 400, { ok: false, error: "API_KEY_REQUIRED" });
            return;
          }
          const mapped = protocolToPiApi(protocol);
          testCfg = {
            provider: mapped.provider,
            api: mapped.api,
            baseUrl,
            model,
            apiKey,
            thinkingLevel: "off",
            source: "env",
          };
        }
        if (!testCfg) {
          sendJson(res, 400, { ok: false, error: "LLM_UNCONFIGURED" });
          return;
        }
        const probe = await probeLlmConnection(testCfg, 12_000);
        sendJson(res, 200, probe);
        return;
      }

      if (req.method === "GET" && pathname === "/api/permissions") {
        sendJson(res, 200, {
          ok: true,
          fullDesktopControl: gate.isFullDesktopControlEnabled(),
          policy: buildPolicySnapshot(),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/permissions/desktop-control") {
        const body = await readJsonBody(req);
        const enabled = Boolean(body.enabled);
        gate.setFullDesktopControl(enabled);
        saveDesktopControl(permissionsPrefsPath, enabled);
        const payload = {
          ok: true,
          fullDesktopControl: enabled,
          policy: buildPolicySnapshot(),
        };
        broadcast("permissions_updated", payload);
        sendJson(res, 200, payload);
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

      if (req.method === "POST" && pathname === "/api/asr/transcribe") {
        const asrStatus = localAsrEngine.getStatus();
        if (!asrStatus.available) {
          sendJson(res, 503, {
            ok: false,
            error: "LOCAL_ASR_UNAVAILABLE",
            missing: asrStatus.missing,
          });
          return;
        }
        const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
        try {
          if (contentType.includes("audio/wav") || contentType.includes("application/octet-stream")) {
            const chunks: Buffer[] = [];
            await new Promise<void>((resolve, reject) => {
              req.on("data", (c: Buffer) => chunks.push(c));
              req.on("end", () => resolve());
              req.on("error", reject);
            });
            const rawBuf = Buffer.concat(chunks);
            const result = contentType.includes("audio/wav")
              ? localAsrEngine.transcribeWav(rawBuf)
              : localAsrEngine.transcribePcm16(rawBuf, 16000);
            sendJson(res, 200, { ok: true, ...result, engine: asrStatus.engine });
            return;
          }
          const body = await readJsonBody(req);
          if (typeof body.wavBase64 === "string" && body.wavBase64.trim()) {
            const wavBuf = Buffer.from(body.wavBase64.replace(/^data:[^;]+;base64,/i, ""), "base64");
            const result = localAsrEngine.transcribeWav(wavBuf);
            sendJson(res, 200, { ok: true, ...result, engine: asrStatus.engine });
            return;
          }
          if (typeof body.pcm16Base64 === "string" && body.pcm16Base64.trim()) {
            const pcmBuf = Buffer.from(body.pcm16Base64.replace(/^data:[^;]+;base64,/i, ""), "base64");
            const sampleRate = typeof body.sampleRate === "number" && body.sampleRate > 0 ? body.sampleRate : 16000;
            const result = localAsrEngine.transcribePcm16(pcmBuf, sampleRate);
            sendJson(res, 200, { ok: true, ...result, engine: asrStatus.engine });
            return;
          }
          sendJson(res, 400, { ok: false, error: "MISSING_AUDIO_DATA" });
        } catch (err) {
          sendJson(res, 400, {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      if (req.method === "POST" && pathname === "/api/cua/cache/clear") {
        cuaMacroCache.clear();
        sendJson(res, 200, { ok: true, cuaMacroCacheCount: cuaMacroCache.size() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/cua/prewarm") {
        const body = await readJsonBody(req);
        if (activeLiveAbort !== null || Date.now() - lastTakeoverAt < 4000) {
          sendJson(res, 200, { ok: true, skipped: true });
          return;
        }
        const text = typeof body.text === "string" ? body.text : "";
        const prewarm = await speculationGate.prewarm(text, {
          runner: handRouter,
          macroCache: cuaMacroCache,
          jpegWorker: getDefaultJpegWorker(),
        });
        sendJson(res, 200, { ok: true, prewarm });
        return;
      }

      if (req.method === "POST" && pathname === "/api/cua/speculate") {
        const body = await readJsonBody(req);
        if (activeLiveAbort !== null) {
          sendJson(res, 200, { ok: true, started: false, skipped: true, reason: "TASK_IN_FLIGHT" });
          return;
        }
        if (Date.now() - lastTakeoverAt < 4000) {
          sendJson(res, 200, { ok: true, started: false, skipped: true, reason: "TAKEOVER_COOLDOWN" });
          return;
        }
        const effective = resolveEffectiveLlmConfig();
        if (!effective) {
          sendJson(res, 200, { ok: true, started: false, skipped: true, reason: "LLM_UNCONFIGURED" });
          return;
        }
        const prompt = typeof body.prompt === "string" ? body.prompt : "";
        const out = speculationGate.startSpeculation(prompt, {
          runner: handRouter,
          llmConfig: effective,
          macroCache: cuaMacroCache,
          jpegWorker: getDefaultJpegWorker(),
          epoch: livePromptEpoch,
        });
        sendJson(res, out.started ? 202 : 200, { ok: true, ...out });
        return;
      }

      if (req.method === "POST" && pathname === "/api/cua/speculate/cancel") {
        const body = await readJsonBody(req);
        const reason = typeof body.reason === "string" ? body.reason : "client_cancel";
        const cancelled = speculationGate.cancel(reason);
        sendJson(res, 200, { ok: true, cancelled });
        return;
      }

      if (req.method === "POST" && pathname === "/api/duplex/interrupt") {
        const body = await readJsonBody(req);
        const reason = typeof body.reason === "string" ? body.reason : "user_barge_in";
        const { interrupt, flushed } = await flushInterruptPipeline(reason);
        sendJson(res, 200, { ok: true, interrupt, flushed, stats: duplexSlot.getStats() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/audit/client-event") {
        const body = await readJsonBody(req);
        const rawSource = typeof body.source === "string" ? body.source.trim() : "";
        const safeSource = (rawSource && /^ui:[a-z0-9_:-]+$/i.test(rawSource) ? rawSource : "ui:prompt_dropped").slice(0, 64);
        const rawReason = typeof body.reason === "string" ? body.reason.trim() : "";
        const safeReason = (rawReason || "CLIENT_EVENT").slice(0, 64);
        const safeMessage = typeof body.message === "string" ? body.message.trim().slice(0, 200) : "";
        const rawPreview = typeof body.promptPreview === "string" ? body.promptPreview.trim() : "";
        const safePreview = rawPreview
          ? (findSecretOrProtectedViolation(rawPreview) ? "[REDACTED_PROTECTED]" : rawPreview.slice(0, 160))
          : "";
        appendAuditEntry({
          timestamp: new Date().toISOString(),
          source: safeSource,
          command: "session-prompt",
          args: [] as string[],
          tier: "tier0_readonly",
          allowed: false,
          executed: false,
          ok: false,
          ignored: true,
          error: safeReason,
          reason: safeMessage || safeReason,
          fromVoice: body.fromVoice === true,
          ...(safePreview ? { promptPreview: safePreview } : {}),
        });
        sendJson(res, 200, { ok: true });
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
        const execMode =
          body.executionMode === "read-only" || body.executionMode === "worktree-edit"
            ? body.executionMode
            : undefined;
        const outcome = await dispatchManager.preview({
          taskId: typeof body.taskId === "string" ? body.taskId : "",
          ...(typeof body.adapterId === "string" ? { adapterId: body.adapterId } : {}),
          ...(typeof body.note === "string" ? { note: body.note } : {}),
          ...(execMode ? { executionMode: execMode } : {}),
        });
        if (!outcome.ok) {
          const status = outcome.error === "TASK_NOT_FOUND" ? 404 : 400;
          sendJson(res, status, outcome);
          return;
        }
        sendJson(res, 200, outcome);
        return;
      }

      if (req.method === "GET" && pathname === "/api/orchestrator/runs") {
        const taskId = reqUrl.searchParams.get("taskId") ?? undefined;
        sendJson(res, 200, { ok: true, runs: runManager.listRuns(taskId) });
        return;
      }

      const orchRunCancelMatch = pathname.match(/^\/api\/orchestrator\/runs\/([^/]+)\/cancel$/);
      if (req.method === "POST" && orchRunCancelMatch) {
        const taskId = decodeURIComponent(orchRunCancelMatch[1]);
        const cancelled = runManager.cancelTask(taskId);
        sendJson(res, 200, { ok: true, taskId, cancelled });
        return;
      }

      const orchRunCleanupMatch = pathname.match(/^\/api\/orchestrator\/runs\/([^/]+)\/cleanup$/);
      if (req.method === "POST" && orchRunCleanupMatch) {
        const runId = decodeURIComponent(orchRunCleanupMatch[1]);
        const cleaned = await runManager.cleanupRunWorktree(runId);
        sendJson(res, cleaned.ok ? 200 : 400, cleaned);
        return;
      }

      const orchRunGetMatch = pathname.match(/^\/api\/orchestrator\/runs\/([^/]+)$/);
      if (req.method === "GET" && orchRunGetMatch) {
        const runId = decodeURIComponent(orchRunGetMatch[1]);
        const run = runManager.getRun(runId);
        sendJson(res, run ? 200 : 404, run ? { ok: true, run } : { ok: false, error: "RUN_NOT_FOUND" });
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
          const effective = resolveEffectiveLlmConfig();
          if (!effective) {
            const loaded = loadLlmConfig(projectRoot);
            sendJson(res, 400, {
              ok: false,
              error: "LLM_UNCONFIGURED",
              missing: loaded.missing,
              envPath: loaded.envPath,
            });
            return;
          }
          llmConfig = effective;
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

        if (mode === "live") {
          const startedAt = Date.now();
          const fromVoice = body.fromVoice === true;
          const freshWindows = speculationGate.getFreshWindows(5000);
          const freshWindowList = Array.isArray(freshWindows?.data)
            ? freshWindows.data
            : freshWindows?.data &&
                typeof freshWindows.data === "object" &&
                Array.isArray((freshWindows.data as { windows?: unknown }).windows)
              ? (freshWindows.data as { windows: unknown[] }).windows
              : [];
          const activeApps = freshWindowList
            .map((w) => {
              if (!w || typeof w !== "object") return "";
              const rec = w as { title?: unknown; app?: unknown };
              return typeof rec.title === "string" && rec.title.trim()
                ? rec.title.trim()
                : typeof rec.app === "string" && rec.app.trim()
                  ? rec.app.trim()
                  : "";
            })
            .filter(Boolean);
          const spokenIntent = normalizeSpokenIntent(promptText, {
            activeApps,
            ...(activeApps[0] ? { activeWindowTitle: activeApps[0] } : {}),
            aliasStorePath: path.join(projectRoot, "data", "target-aliases.json"),
            autoLearnCorrections: true,
          });
          const effectivePrompt = spokenIntent.normalizedPrompt;
          const rawPreview = findSecretOrProtectedViolation(promptText)
            ? "[REDACTED_PROTECTED]"
            : promptText.slice(0, 160);
          const normPreview = findSecretOrProtectedViolation(effectivePrompt)
            ? "[REDACTED_PROTECTED]"
            : effectivePrompt.slice(0, 160);
          appendAuditEntry({
            timestamp: new Date().toISOString(),
            source: "prompt:received",
            command: "session-prompt",
            args: [] as string[],
            tier: "tier0_readonly",
            allowed: true,
            executed: true,
            ok: true,
            mode,
            fromVoice,
            promptPreview: rawPreview,
            normalizedPreview: normPreview,
          });
          if (spokenIntent.isPureCorrection && spokenIntent.learnedAlias) {
            sendJson(res, 200, {
              ok: true,
              mode,
              fastPath: true,
              learnedAlias: spokenIntent.learnedAlias,
              durationMs: Date.now() - startedAt,
              assistantText: `已记住：以后说「${spokenIntent.learnedAlias.alias}」自动识别为「${spokenIntent.learnedAlias.canonical}」。`,
              toolEvents: [],
            });
            return;
          }
          const normPrompt = effectivePrompt.trim().replace(/\s+/g, " ");
          const fastIntent = parseFastDesktopIntent(effectivePrompt);
          if (fastIntent?.kind === "cancel") {
            const { flushed } = await flushInterruptPipeline("voice_cancel");
            sendJson(res, 200, {
              ok: true,
              mode,
              fastPath: true,
              cancelled: true,
              flushed,
              durationMs: Date.now() - startedAt,
              assistantText: "已停止当前任务。",
              toolEvents: [],
            });
            return;
          }
          if (fromVoice) {
            const sendIgnoredVoice = (errorCode: "TASK_IN_FLIGHT" | "TAKEOVER_COOLDOWN" | "DUPLICATE_VOICE_PROMPT", msg: string) => {
              appendAuditEntry({
                timestamp: new Date().toISOString(),
                source: "prompt:ignored",
                command: "session-prompt",
                args: [] as string[],
                tier: "tier0_readonly",
                allowed: false,
                executed: false,
                ok: false,
                ignored: true,
                error: errorCode,
                reason: msg,
                fromVoice: true,
                promptPreview: rawPreview,
              });
              sendJson(res, 200, {
                ok: false,
                aborted: true,
                ignored: true,
                error: errorCode,
                mode,
                durationMs: Date.now() - startedAt,
                assistantText: msg,
                toolEvents: [],
              });
            };
            if (activeLiveAbort !== null) {
              sendIgnoredVoice("TASK_IN_FLIGHT", "上一条任务执行中，已忽略本次语音。");
              return;
            }
            if (Date.now() - lastTakeoverAt < 4000) {
              sendIgnoredVoice("TAKEOVER_COOLDOWN", "刚手动接管鼠标（4秒冷却），已忽略本次语音。");
              return;
            }
            if (normPrompt === lastVoicePrompt.text && Date.now() - lastVoicePrompt.at < 10_000) {
              sendIgnoredVoice("DUPLICATE_VOICE_PROMPT", "10秒内重复语音指令，已忽略。");
              return;
            }
            lastVoicePrompt = { text: normPrompt, at: Date.now() };
          }

          // Preempt any stale in-flight or queued live prompt immediately so new commands never queue behind stuck runs
          livePromptEpoch += 1;
          const myEpoch = livePromptEpoch;
          if (activeLiveAbort) {
            activeLiveAbort.abort();
            void duplexSlot.interrupt("superseded_by_new_prompt");
          }

          const reqAbort = new AbortController();
          let clientDisconnected = false;
          // Node 24 emits req 'close' once the JSON body finishes reading; listen on res 'close' for real client aborts.
          const onResClose = () => {
            if (!res.writableEnded) {
              clientDisconnected = true;
              reqAbort.abort();
            }
          };
          res.on("close", onResClose);

          let releaseLock!: () => void;
          const prev = warmLiveChain;
          warmLiveChain = new Promise<void>((resolve) => {
            releaseLock = resolve;
          });
          await prev;
          try {
            if (myEpoch !== livePromptEpoch || clientDisconnected || reqAbort.signal.aborted) {
              appendAuditEntry({
                timestamp: new Date().toISOString(),
                source: "prompt:aborted",
                command: "session-prompt",
                args: [] as string[],
                tier: "tier0_readonly",
                allowed: false,
                executed: false,
                ok: false,
                aborted: true,
                error: "ABORTED",
                reason: clientDisconnected ? "client_disconnected" : "superseded_or_aborted",
                fromVoice,
                promptPreview: rawPreview,
              });
              if (!res.writableEnded) {
                sendJson(res, 200, {
                  ok: false,
                  aborted: true,
                  error: "ABORTED",
                  mode,
                  durationMs: Date.now() - startedAt,
                  assistantText: "",
                  toolEvents: [],
                });
              }
              return;
            }

            activeLiveAbort = reqAbort;
            broadcast("ai_task_state", { active: true, mode });
            if (fastIntent) {
              speculationGate.cancel("routed_non_cua");
              duplexSlot.setPhase("thinking", "fast_intent_started");
              duplexSlot.bindAbortHandler(() => reqAbort.abort());
              const fastResult = await executeFastDesktopIntent(fastIntent, {
                gate,
                runner: handRouter,
                signal: reqAbort.signal,
              });
              duplexSlot.setPhase("idle", "fast_intent_finished");
              if (!res.writableEnded) {
                sendJson(res, 200, {
                  ok: fastResult.ok,
                  ...(fastResult.aborted ? { aborted: true, error: "ABORTED" } : {}),
                  mode,
                  fastPath: true,
                  model: "fast-intent",
                  durationMs: Date.now() - startedAt,
                  assistantText: fastResult.assistantText,
                  toolEvents: fastResult.toolEvents,
                });
              }
              return;
            }

            if (shouldRouteToCuaLoop(effectivePrompt, { activeApps, ...(activeApps[0] ? { activeWindowTitle: activeApps[0] } : {}) })) {
              duplexSlot.setPhase("thinking", "cua_started");
              duplexSlot.bindAbortHandler(() => reqAbort.abort());
              const useFastGrid = options.useFastGridEngine ?? true;
              const specPlan = useFastGrid
                ? null
                : await speculationGate.consume(effectivePrompt, {
                    signal: reqAbort.signal,
                    maxAgeMs: 8000,
                  });
              const prewarmedWindows = speculationGate.getFreshWindows(5000);
              const cuaRes = await runCuaDesktopLoop(effectivePrompt, {
                gate,
                runner: handRouter,
                llmConfig,
                signal: reqAbort.signal,
                macroCache: cuaMacroCache,
                useFastGridEngine: useFastGrid,
                aliasStorePath: path.join(projectRoot, "data", "target-aliases.json"),
                anchorStorePath: path.join(projectRoot, "data", "input-anchors.json"),
                ...(specPlan ? { speculativeStep1: specPlan } : {}),
                ...(prewarmedWindows ? { prewarmedWindows } : {}),
                maxSteps: 8,
                maxRunMs: llmPrefs.channel === "custom" ? 75_000 : 35_000,
              });
              duplexSlot.setPhase("idle", "cua_finished");
              const lastStep = cuaRes.steps[cuaRes.steps.length - 1];
              const summaryEntry = {
                timestamp: new Date().toISOString(),
                source: "cua:summary",
                command: "cua-loop",
                args: [] as string[],
                tier: "tier0_readonly",
                allowed: !cuaRes.blocked,
                reason: cuaRes.error || cuaRes.assistantText || (cuaRes.ok ? "ok" : "failed"),
                executed: true,
                ok: cuaRes.ok && !cuaRes.aborted && myEpoch === livePromptEpoch,
                durationMs: Date.now() - startedAt,
                model: cuaRes.model,
                stepCount: cuaRes.steps.length,
                ...(cuaRes.targetVerification ? { targetVerification: cuaRes.targetVerification } : {}),
                ...(cuaRes.error ? { error: cuaRes.error } : {}),
                ...(cuaRes.aborted || myEpoch !== livePromptEpoch ? { aborted: true } : {}),
                ...(cuaRes.blocked ? { blocked: true } : {}),
                ...(cuaRes.circuitBroken ? { circuitBroken: true } : {}),
                ...(cuaRes.replayed ? { replayed: true } : {}),
                ...(cuaRes.speculativeHit ? { speculativeHit: true } : {}),
                ...(cuaRes.captureMode ? { captureMode: cuaRes.captureMode } : {}),
                ...(lastStep
                  ? {
                      lastStep: {
                        step: lastStep.step,
                        action: lastStep.action,
                        ok: lastStep.ok,
                        ...(lastStep.error ? { error: lastStep.error } : {}),
                        ...(lastStep.finishReason ? { finishReason: lastStep.finishReason } : {}),
                        ...(lastStep.reasoningTokens ? { reasoningTokens: lastStep.reasoningTokens } : {}),
                        vlmMs: lastStep.vlmMs,
                        actionMs: lastStep.actionMs,
                      },
                    }
                  : {}),
                usage: cuaRes.usage,
              };
              appendAuditEntry(summaryEntry);
              if (!res.writableEnded) {
                sendJson(res, 200, {
                  ok: cuaRes.ok && !cuaRes.aborted && myEpoch === livePromptEpoch,
                  ...(cuaRes.aborted || myEpoch !== livePromptEpoch
                    ? { aborted: true, error: "ABORTED" }
                    : cuaRes.error
                      ? { error: cuaRes.error }
                      : {}),
                  ...(cuaRes.blocked ? { blocked: true } : {}),
                  ...(cuaRes.replayed ? { replayed: true } : {}),
                  ...(cuaRes.speculativeHit ? { speculativeHit: true } : {}),
                  ...(cuaRes.captureMode ? { captureMode: cuaRes.captureMode } : {}),
                  ...(cuaRes.targetVerification ? { targetVerification: cuaRes.targetVerification } : {}),
                  mode,
                  engine: useFastGrid ? "fast-grid-cua" : "cua-loop",
                  model: cuaRes.model,
                  durationMs: Date.now() - startedAt,
                  usage: cuaRes.usage,
                  steps: cuaRes.steps,
                  assistantText: cuaRes.assistantText,
                  toolEvents: cuaRes.toolEvents,
                });
              }
              return;
            }

            speculationGate.cancel("routed_non_cua");

            const key = `${llmConfig.provider}|${llmConfig.baseUrl ?? ""}|${llmConfig.model}|${gate.isFullDesktopControlEnabled()}`;
            if (!warmLiveHarness || warmLiveHarness.key !== key || warmLiveHarness.turnCount >= 16) {
              await disposeWarmLiveHarness();
              const fresh = await createLingxiHarness({
                gate,
                runner: handRouter,
                projectRoot,
                llmConfig,
                getLlmConfig: () => llmConfig,
                systemPrompt: `${systemPrompt}\n${buildDesktopPolicyPrompt()}`,
                resultTools,
                memorySlot,
                maxToolCalls: 8,
                maxRunMs: 35_000,
              });
              warmLiveHarness = { key, harness: fresh, turnCount: 0 };
            }
            const active = warmLiveHarness.harness;
            warmLiveHarness.turnCount += 1;
            duplexSlot.setPhase("thinking", "prompt_started");
            duplexSlot.bindAbortHandler(() => {
              reqAbort.abort();
              return active.abort();
            });
            const result = await active.prompt(effectivePrompt, { signal: reqAbort.signal });
            duplexSlot.setPhase("idle", "prompt_finished");
            const wasAborted = Boolean(result.aborted || myEpoch !== livePromptEpoch);
            if (wasAborted) {
              await disposeWarmLiveHarness();
            }
            if (!res.writableEnded) {
              sendJson(res, 200, {
                ok: !wasAborted,
                ...(wasAborted ? { aborted: true, error: "ABORTED" } : {}),
                mode,
                model: llmConfig.model,
                warmSession: !wasAborted && warmLiveHarness !== null && warmLiveHarness.turnCount > 1,
                turnIndex: warmLiveHarness?.turnCount ?? 0,
                durationMs: Date.now() - startedAt,
                ...(result.usage ? { usage: result.usage } : {}),
                assistantText: result.assistantText,
                toolEvents: result.toolEvents.map((e) => ({
                  toolName: e.toolName,
                  args: e.args,
                  isError: e.isError,
                })),
              });
            }
          } finally {
            res.off("close", onResClose);
            if (activeLiveAbort === reqAbort) {
              activeLiveAbort = null;
              broadcast("ai_task_state", { active: false });
            }
            duplexSlot.bindAbortHandler(undefined);
            releaseLock();
          }
          return;
        }

        const stubIntent = normalizeSpokenIntent(promptText, {
          aliasStorePath: path.join(projectRoot, "data", "target-aliases.json"),
          autoLearnCorrections: false,
        });
        const promptHarness = await createLingxiHarness({
          gate,
          runner: handRouter,
          projectRoot,
          llmConfig,
          getLlmConfig: () => llmConfig,
          systemPrompt: `${systemPrompt}\n${buildDesktopPolicyPrompt()}`,
          resultTools,
          memorySlot,
        });
        duplexSlot.setPhase("thinking", "prompt_started");
        duplexSlot.bindAbortHandler(() => promptHarness.abort());
        try {
          const startedAt = Date.now();
          const result = await promptHarness.prompt(stubIntent.normalizedPrompt);
          duplexSlot.setPhase("idle", "prompt_finished");
          sendJson(res, 200, {
            ok: true,
            mode,
            model: llmConfig.model,
            durationMs: Date.now() - startedAt,
            ...(result.usage ? { usage: result.usage } : {}),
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
    if (reqUrl.pathname === "/api/asr/ws") {
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        const asrStatus = localAsrEngine.getStatus();
        if (!asrStatus.available) {
          clientWs.send(
            JSON.stringify({
              type: "error",
              code: "LOCAL_ASR_UNAVAILABLE",
              message: `本地 SenseVoice 模型缺失：${asrStatus.missing.join(", ")}`,
            }),
          );
          clientWs.close(1008, "local_asr_unavailable");
          return;
        }
        let vadSession: ReturnType<LocalSenseVoiceEngine["createStreamSession"]>;
        try {
          vadSession = localAsrEngine.createStreamSession((ev) => {
            if (clientWs.readyState === 1) {
              clientWs.send(JSON.stringify(ev));
            }
          });
        } catch (err) {
          clientWs.send(
            JSON.stringify({
              type: "error",
              code: "LOCAL_ASR_INIT_FAILED",
              message: err instanceof Error ? err.message : String(err),
            }),
          );
          clientWs.close(1011, "local_asr_init_failed");
          return;
        }
        clientWs.send(
          JSON.stringify({
            type: "ready",
            engine: asrStatus.engine,
            vad: asrStatus.vad,
          }),
        );
        clientWs.on("message", (data, isBinary) => {
          if (isBinary) {
            const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
            vadSession.appendPcm16(buf);
            return;
          }
          let msg: Record<string, unknown>;
          try {
            msg = JSON.parse(data.toString()) as Record<string, unknown>;
          } catch {
            return;
          }
          const t = String(msg.type ?? "");
          if (t === "commit") {
            vadSession.flush();
          } else if (t === "ping" && clientWs.readyState === 1) {
            clientWs.send(JSON.stringify({ type: "pong", ts: Date.now() }));
          }
        });
        const cleanup = () => vadSession.close();
        clientWs.on("close", cleanup);
        clientWs.on("error", cleanup);
      });
      return;
    }

    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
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
      runManager.dispose();
      speculationGate.cancel("server_shutdown");
      await disposeWarmLiveHarness();
      disposeDefaultJpegWorker();
      disposeDefaultWinNativeWorker();
      await primaryHarness.dispose();
      await (primaryRunner as { dispose?: () => Promise<void> | void }).dispose?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
