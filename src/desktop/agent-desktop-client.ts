import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  extractLaunchAppArg,
  launchResolvedWindowsTarget,
  resolveWindowsAppTarget,
} from "./win-app-launch.ts";
import type {
  DesktopActionReceipt,
  DesktopEnvelope,
  DesktopEnvelopeError,
  DesktopRunOptions,
  DesktopRunner,
} from "./contract.ts";

export type {
  DesktopActionReceipt,
  DesktopEnvelope,
  DesktopEnvelopeError,
  DesktopRunOptions,
  DesktopRunner,
};

const NON_DELIVERED_STATES: ReadonlySet<string> = new Set([
  "not_delivered",
  "failed",
  "dropped",
  "cancelled",
  "canceled",
  "rejected",
]);

function extractDisposition(envelope: DesktopEnvelope): unknown {
  if (envelope.data && typeof envelope.data === "object" && "disposition" in envelope.data) {
    return (envelope.data as Record<string, unknown>).disposition;
  }
  if (envelope.error && typeof envelope.error === "object" && "disposition" in envelope.error) {
    return (envelope.error as DesktopEnvelopeError).disposition;
  }
  return undefined;
}

function extractDeliveryState(disposition: unknown): string | undefined {
  if (disposition && typeof disposition === "object" && "delivery" in disposition) {
    const raw = (disposition as Record<string, unknown>).delivery;
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw.trim().toLowerCase();
    }
  }
  return undefined;
}

function extractEnvErrorCode(envelope: DesktopEnvelope): string | undefined {
  if (typeof envelope.errorCode === "string" && envelope.errorCode.length > 0) {
    return envelope.errorCode;
  }
  if (envelope.error && typeof envelope.error === "object" && "code" in envelope.error) {
    const code = (envelope.error as DesktopEnvelopeError).code;
    return typeof code === "string" && code.length > 0 ? code : undefined;
  }
  return undefined;
}

export function buildAbortedEnvelope(command: string, startedAt: number): DesktopEnvelope {
  const durationMs = Math.max(0, Date.now() - startedAt);
  const completedAt = new Date().toISOString();
  return {
    ok: false,
    aborted: true,
    command,
    error: {
      code: "ABORTED",
      message: "Desktop action aborted by stop signal",
    },
    receipt: {
      command,
      delivered: false,
      aborted: true,
      errorCode: "ABORTED",
      durationMs,
      completedAt,
    },
  };
}

export function attachReceipt(
  envelope: DesktopEnvelope,
  command: string,
  startedAt: number,
  aborted = false,
): DesktopEnvelope {
  const durationMs = Math.max(0, Date.now() - startedAt);
  const completedAt = new Date().toISOString();
  const cmdName = envelope.command ?? command;

  if (aborted || envelope.aborted) {
    return {
      ...envelope,
      ok: false,
      aborted: true,
      command: cmdName,
      error: {
        code: "ABORTED",
        message: "Desktop action aborted by stop signal",
      },
      receipt: {
        command: cmdName,
        delivered: false,
        aborted: true,
        errorCode: "ABORTED",
        durationMs,
        completedAt,
      },
    };
  }

  const disposition = extractDisposition(envelope);
  const delivery = extractDeliveryState(disposition);

  // agent-desktop returns delivery="not_delivered" when focus-window targets an already-focused,
  // non-minimized window. Verify the reported focused window state before treating it as delivered.
  if (envelope.ok && cmdName.toLowerCase() === "focus-window" && delivery === "not_delivered") {
    const focusedObj =
      envelope.data && typeof envelope.data === "object" && "focused" in envelope.data
        ? (envelope.data as { focused?: unknown }).focused
        : undefined;
    const isAlreadyFocused =
      Boolean(focusedObj) &&
      typeof focusedObj === "object" &&
      (focusedObj as Record<string, unknown>).is_focused === true &&
      (focusedObj as Record<string, unknown>).minimized === false;
    if (isAlreadyFocused) {
      return {
        ...envelope,
        ok: true,
        command: cmdName,
        receipt: {
          command: cmdName,
          delivered: true,
          delivery: "already_focused",
          durationMs,
          completedAt,
          ...(disposition !== undefined ? { disposition } : {}),
        },
      };
    }
  }

  if (envelope.ok && delivery && NON_DELIVERED_STATES.has(delivery)) {
    const errorObj: DesktopEnvelopeError =
      envelope.error && typeof envelope.error === "object"
        ? { ...envelope.error, code: envelope.error.code ?? "NOT_DELIVERED" }
        : {
            code: "NOT_DELIVERED",
            message: `Action reported non-delivered disposition '${delivery}'`,
            ...(disposition !== undefined ? { disposition } : {}),
          };
    const errorCode = errorObj.code ?? "NOT_DELIVERED";
    const receipt: DesktopActionReceipt = {
      command: cmdName,
      delivered: false,
      delivery,
      errorCode,
      durationMs,
      completedAt,
      ...(disposition !== undefined ? { disposition } : {}),
    };
    return {
      ...envelope,
      ok: false,
      command: cmdName,
      error: errorObj,
      errorCode,
      receipt,
    };
  }

  const errorCode = extractEnvErrorCode(envelope);
  const receipt: DesktopActionReceipt = {
    command: cmdName,
    delivered: Boolean(envelope.ok),
    ...(delivery ? { delivery } : {}),
    ...(errorCode ? { errorCode } : {}),
    durationMs,
    completedAt,
    ...(disposition !== undefined ? { disposition } : {}),
  };

  return {
    ...envelope,
    command: cmdName,
    receipt,
  };
}

export const DEFAULT_AGENT_DESKTOP_PATH =
  "F:\\新灵犀-新起跑\\vendor\\agent-desktop\\agent-desktop.exe";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_BUFFER_BYTES = 10 * 1024 * 1024;

export function parseEnvelope(
  command: string,
  rawStdout: string,
  rawStderr: string,
  exitCode: number | null,
  execError: Error | null,
): DesktopEnvelope {
  const trimmed = rawStdout.trim();
  if (trimmed.length > 0) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && "ok" in parsed) {
        const env = parsed as Record<string, unknown>;
        return {
          ...(typeof env.version === "string" ? { version: env.version } : {}),
          ok: Boolean(env.ok),
          command: typeof env.command === "string" ? env.command : command,
          ...(env.data !== undefined ? { data: env.data } : {}),
          ...(env.error && typeof env.error === "object"
            ? { error: env.error as DesktopEnvelopeError }
            : {}),
          rawStdout,
          rawStderr,
          exitCode,
        };
      }
    } catch {
      // Fall through to CLIENT_PARSE_ERROR
    }
  }

  const detailMessage = execError
    ? `Failed to parse agent-desktop JSON output: ${execError.message}`
    : "Failed to parse agent-desktop JSON output: stdout was not a valid JSON envelope";

  return {
    ok: false,
    command,
    error: {
      code: "CLIENT_PARSE_ERROR",
      message: detailMessage,
    },
    rawStdout,
    rawStderr,
    exitCode,
  };
}

export interface ElementBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CachedRefInfo {
  ref: string;
  bounds?: ElementBounds;
  windowId?: string;
  name?: string;
}

const MAX_REF_CACHE_SIZE = 2000;
const FALLBACK_CLICK_CODES = new Set([
  "AMBIGUOUS_TARGET",
  "ACTION_FAILED",
  "ELEMENT_NOT_ACTIONABLE",
]);

function isValidBounds(raw: unknown): raw is ElementBounds {
  if (!raw || typeof raw !== "object") return false;
  const b = raw as Record<string, unknown>;
  return (
    typeof b.x === "number" &&
    typeof b.y === "number" &&
    typeof b.width === "number" &&
    typeof b.height === "number" &&
    b.width > 0 &&
    b.height > 0 &&
    Number.isFinite(b.x) &&
    Number.isFinite(b.y)
  );
}

function extractWindowIdFromArgs(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i] ?? "").trim();
    if (a === "--window-id" && i + 1 < args.length) {
      const v = String(args[i + 1] ?? "").trim();
      return v || undefined;
    }
    if (a.startsWith("--window-id=")) {
      const v = a.slice("--window-id=".length).trim();
      return v || undefined;
    }
  }
  return undefined;
}

function findFirstChildBounds(node: Record<string, unknown>): ElementBounds | undefined {
  const children = node.children;
  if (!Array.isArray(children)) return undefined;
  for (const child of children) {
    if (!child || typeof child !== "object") continue;
    const c = child as Record<string, unknown>;
    if (isValidBounds(c.bounds)) return c.bounds;
    const nested = findFirstChildBounds(c);
    if (nested) return nested;
  }
  return undefined;
}

/**
 * Extract element bounds and window context from snapshot/find JSON envelopes
 * so Electron/UIA controls hitting AMBIGUOUS_TARGET can fall back to coordinate clicks.
 */
export function extractRefBoundsFromEnvelope(
  command: string,
  args: string[],
  envelope: DesktopEnvelope,
): CachedRefInfo[] {
  if (!envelope.ok || !envelope.data || typeof envelope.data !== "object") {
    return [];
  }
  const cmd = command.trim().toLowerCase();
  if (cmd !== "snapshot" && cmd !== "find") {
    return [];
  }
  const data = envelope.data as Record<string, unknown>;
  const argWin = extractWindowIdFromArgs(args);
  const dataWin =
    data.window && typeof data.window === "object" && typeof (data.window as Record<string, unknown>).id === "string"
      ? String((data.window as Record<string, unknown>).id)
      : undefined;
  const windowId = argWin ?? dataWin;

  const out: CachedRefInfo[] = [];

  const visitTree = (node: unknown, parentBounds?: ElementBounds): void => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    const ownBounds = isValidBounds(n.bounds) ? n.bounds : undefined;
    const effectiveBounds = ownBounds ?? findFirstChildBounds(n) ?? parentBounds;
    if (typeof n.ref_id === "string" && n.ref_id.startsWith("@")) {
      out.push({
        ref: n.ref_id,
        ...(effectiveBounds ? { bounds: effectiveBounds } : {}),
        ...(windowId ? { windowId } : {}),
        ...(typeof n.name === "string" ? { name: n.name } : {}),
      });
    }
    if (Array.isArray(n.children)) {
      for (const child of n.children) {
        visitTree(child, ownBounds ?? parentBounds);
      }
    }
  };

  if (cmd === "snapshot" && data.tree) {
    visitTree(data.tree);
  }
  if (cmd === "find" && Array.isArray(data.matches)) {
    for (const item of data.matches) {
      if (!item || typeof item !== "object") continue;
      const m = item as Record<string, unknown>;
      if (typeof m.ref_id === "string" && m.ref_id.startsWith("@")) {
        const bounds = isValidBounds(m.bounds) ? m.bounds : undefined;
        out.push({
          ref: m.ref_id,
          ...(bounds ? { bounds } : {}),
          ...(windowId ? { windowId } : {}),
          ...(typeof m.name === "string" ? { name: m.name } : {}),
        });
      }
    }
  }
  return out;
}

function extractRefAndText(args: string[]): { ref?: string; text?: string } {
  let ref: string | undefined;
  let text: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i] ?? "");
    if (!ref && a.trim().startsWith("@")) {
      ref = a.trim();
      continue;
    }
    if (a.startsWith("-")) {
      if (["--timeout-ms", "--interval-ms", "--session", "--agent-id", "--trace", "--screenshot"].includes(a.toLowerCase())) {
        i += 1;
      }
      continue;
    }
    if (ref && text === undefined) {
      text = a;
    }
  }
  return { ref, text };
}

export interface AgentDesktopClientOptions {
  executablePath?: string;
  stateHome?: string;
  enableAiCursorOverlay?: boolean;
  cursorLabel?: string;
  execRawOverride?: (
    command: string,
    args: string[],
    opts: DesktopRunOptions,
    ctx: { sessionId: string | null; stateHome: string },
  ) => Promise<DesktopEnvelope>;
}

export class AgentDesktopClient implements DesktopRunner {
  readonly handId = "agent-desktop";
  readonly capabilities = ["uia", "headless-ref", "snapshot", "coordinate-fallback", "ai-cursor-overlay"] as const;
  readonly executablePath: string;
  readonly stateHome: string;
  readonly enableAiCursorOverlay: boolean;
  readonly cursorLabel: string;
  private readonly execRawOverride?: AgentDesktopClientOptions["execRawOverride"];
  private readonly refCache = new Map<string, CachedRefInfo>();
  private readonly windowCache = new Map<string, string>(); // normalized title/app -> windowId
  private sessionId: string | null = null;
  private sessionInitPromise: Promise<void> | null = null;

  constructor(optionsOrPath: string | AgentDesktopClientOptions = DEFAULT_AGENT_DESKTOP_PATH) {
    if (typeof optionsOrPath === "string") {
      this.executablePath = optionsOrPath;
      this.stateHome =
        process.env.AGENT_DESKTOP_HOME?.trim() ||
        path.resolve(path.dirname(this.executablePath), "..", "..", "data", "agent-desktop-home");
      this.enableAiCursorOverlay = false;
      this.cursorLabel = "AI";
    } else {
      this.executablePath = optionsOrPath.executablePath ?? DEFAULT_AGENT_DESKTOP_PATH;
      this.stateHome =
        optionsOrPath.stateHome?.trim() ||
        process.env.AGENT_DESKTOP_HOME?.trim() ||
        path.resolve(path.dirname(this.executablePath), "..", "..", "data", "agent-desktop-home");
      this.enableAiCursorOverlay = Boolean(optionsOrPath.enableAiCursorOverlay);
      this.cursorLabel = optionsOrPath.cursorLabel ?? "AI";
      this.execRawOverride = optionsOrPath.execRawOverride;
    }
  }

  private async ensureAiCursorSession(): Promise<void> {
    if (!this.enableAiCursorOverlay || this.sessionId) return;
    if (this.sessionInitPromise) {
      await this.sessionInitPromise;
      return;
    }
    this.sessionInitPromise = (async () => {
      try {
        const started = await this.execRaw("session", ["start", "--name", "lingxi-ai"]);
        const data = started.data as Record<string, unknown> | undefined;
        const sid = typeof data?.session_id === "string" ? data.session_id.trim() : "";
        if (!started.ok || !sid) return;
        this.sessionId = sid;
        await this.execRaw("cursor-overlay", [
          "enable",
          "--session",
          sid,
          "--label",
          this.cursorLabel,
          "--size",
          "0.5",
          "--accent",
          "#38BDF8",
          "--no-ripple",
          "--no-highlight",
          "--travel-ms",
          "30,80",
        ]);
      } catch {
        // non-fatal: continue without overlay if unsupported
      } finally {
        this.sessionInitPromise = null;
      }
    })();
    await this.sessionInitPromise;
  }

  async dispose(): Promise<void> {
    const sid = this.sessionId;
    this.sessionId = null;
    if (!sid) return;
    try {
      await this.execRaw("session", ["end", "--session", sid]);
    } catch {
      // ignore cleanup errors
    }
  }

  private cacheWindows(envelope: DesktopEnvelope): void {
    if (!envelope.ok || !Array.isArray(envelope.data)) return;
    this.windowCache.clear();
    for (const raw of envelope.data as Array<Record<string, unknown>>) {
      const id = typeof raw?.id === "string" ? raw.id.trim() : "";
      if (!id) continue;
      const title = typeof raw?.title === "string" ? raw.title.trim().toLowerCase() : "";
      const app = typeof raw?.app === "string" ? raw.app.trim().toLowerCase() : "";
      if (title) this.windowCache.set(title, id);
      if (app && !this.windowCache.has(app)) this.windowCache.set(app, id);
    }
  }

  private findCachedWindowId(targetWindow: string): string | undefined {
    const needle = targetWindow.trim().toLowerCase().replace(/^\*+/, "");
    if (!needle) return undefined;
    const exact = this.windowCache.get(needle);
    if (exact) return exact;
    for (const [key, id] of this.windowCache.entries()) {
      if (key.includes(needle) || needle.includes(key)) {
        return id;
      }
    }
    return undefined;
  }

  private async focusTargetWindow(targetWindow: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    let winId = this.findCachedWindowId(targetWindow);
    if (!winId) {
      const listed = await this.execRaw("list-windows", [], signal ? { signal } : {});
      if (signal?.aborted || listed.aborted) return false;
      this.cacheWindows(listed);
      winId = this.findCachedWindowId(targetWindow);
    }
    if (!winId || signal?.aborted) return false;
    const focused = await this.execRaw(
      "focus-window",
      ["--headed", "--window-id", winId],
      signal ? { signal } : {},
    );
    return Boolean(focused.ok && !focused.aborted);
  }

  private cacheRefs(entries: CachedRefInfo[]): void {
    for (const entry of entries) {
      if (this.refCache.size >= MAX_REF_CACHE_SIZE && !this.refCache.has(entry.ref)) {
        const oldest = this.refCache.keys().next().value;
        if (oldest !== undefined) this.refCache.delete(oldest);
      }
      const prev = this.refCache.get(entry.ref);
      this.refCache.set(entry.ref, {
        ref: entry.ref,
        bounds: entry.bounds ?? prev?.bounds,
        windowId: entry.windowId ?? prev?.windowId,
        name: entry.name ?? prev?.name,
      });
    }
  }

  private async execRaw(
    command: string,
    args: string[] = [],
    opts: DesktopRunOptions = {},
  ): Promise<DesktopEnvelope> {
    const startedAt = Date.now();
    if (opts.signal?.aborted) {
      return buildAbortedEnvelope(command, startedAt);
    }

    if (this.execRawOverride) {
      try {
        const rawEnv = await this.execRawOverride(command, args, opts, {
          sessionId: this.sessionId,
          stateHome: this.stateHome,
        });
        return attachReceipt(rawEnv, command, startedAt, Boolean(opts.signal?.aborted || rawEnv.aborted));
      } catch (err) {
        const isAbort =
          Boolean(opts.signal?.aborted) ||
          (err instanceof Error && (err.name === "AbortError" || (err as { code?: unknown }).code === "ABORT_ERR"));
        if (isAbort) {
          return buildAbortedEnvelope(command, startedAt);
        }
        return attachReceipt(
          {
            ok: false,
            command,
            error: {
              code: "EXEC_OVERRIDE_ERROR",
              message: err instanceof Error ? err.message : String(err),
            },
          },
          command,
          startedAt,
          false,
        );
      }
    }
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const cliArgs = [command, ...args];
    if (!existsSync(this.stateHome)) {
      mkdirSync(this.stateHome, { recursive: true });
    }
    const mergedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      AGENT_DESKTOP_HOME: this.stateHome,
      ...(this.sessionId ? { AGENT_DESKTOP_SESSION: this.sessionId } : {}),
      ...(opts.env ?? {}),
    };

    return new Promise<DesktopEnvelope>((resolve) => {
      const child = execFile(
        this.executablePath,
        cliArgs,
        {
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: MAX_BUFFER_BYTES,
          encoding: "utf8",
          ...(opts.cwd ? { cwd: opts.cwd } : {}),
          ...(mergedEnv ? { env: mergedEnv } : {}),
          ...(opts.signal ? { signal: opts.signal } : {}),
        },
        (error, stdout, stderr) => {
          const rawStdout = typeof stdout === "string" ? stdout : String(stdout ?? "");
          const rawStderr = typeof stderr === "string" ? stderr : String(stderr ?? "");
          const isAbort =
            Boolean(opts.signal?.aborted) ||
            (error != null &&
              (error.name === "AbortError" || (error as { code?: unknown }).code === "ABORT_ERR"));
          if (isAbort) {
            resolve({
              ...buildAbortedEnvelope(command, startedAt),
              rawStdout,
              rawStderr,
              exitCode: null,
            });
            return;
          }
          let exitCode: number | null = 0;
          if (error) {
            const code = (error as { code?: unknown }).code;
            exitCode = typeof code === "number" ? code : null;
          }
          resolve(
            attachReceipt(
              parseEnvelope(command, rawStdout, rawStderr, exitCode, error ?? null),
              command,
              startedAt,
              false,
            ),
          );
        },
      );

      if (opts.stdin !== undefined && child.stdin) {
        child.stdin.on("error", () => {});
        child.stdin.write(opts.stdin);
        child.stdin.end();
      }
    });
  }

  private async resolveRefBounds(ref: string, signal?: AbortSignal): Promise<CachedRefInfo | undefined> {
    if (signal?.aborted) return undefined;
    const cached = this.refCache.get(ref);
    if (cached?.bounds) return cached;
    const fetched = await this.execRaw("get", [ref, "--property", "bounds"], signal ? { signal } : {});
    if (signal?.aborted || fetched.aborted) return undefined;
    const data = fetched.data as Record<string, unknown> | undefined;
    const rawBounds = data?.value ?? data?.bounds;
    if (fetched.ok && isValidBounds(rawBounds)) {
      const updated: CachedRefInfo = {
        ref,
        bounds: rawBounds,
        windowId: cached?.windowId,
        name: cached?.name,
      };
      this.cacheRefs([updated]);
      return updated;
    }
    return cached;
  }

  async run(
    command: string,
    args: string[] = [],
    opts: DesktopRunOptions = {},
  ): Promise<DesktopEnvelope> {
    const startedAt = Date.now();
    if (opts.signal?.aborted) {
      return buildAbortedEnvelope(command, startedAt);
    }

    const cmdLower = command.trim().toLowerCase();

    // Fast pre-spawn structural guards: give actionable errors without spawning agent-desktop.exe
    if (cmdLower === "type") {
      const hasRef = args.some((a) => {
        const t = String(a ?? "").trim();
        return t.startsWith("@") || t.toLowerCase() === "--ref" || t.toLowerCase().startsWith("--ref=");
      });
      if (!hasRef) {
        return attachReceipt(
          {
            ok: false,
            command: "type",
            error: {
              code: "INVALID_ARGS",
              message:
                "type requires a snapshot @ref (e.g. @s1:e1). For coordinate/visual typing without @ref, call desktop_type_at(x, y, text) instead.",
            },
            exitCode: 2,
          },
          "type",
          startedAt,
          false,
        );
      }
    }
    if (cmdLower === "clipboard-set") {
      const hasStdin = typeof opts.stdin === "string" && opts.stdin.length > 0;
      const hasMediaFlag = args.some((a) => {
        const lower = String(a ?? "").trim().toLowerCase();
        return (
          lower === "--image" ||
          lower.startsWith("--image=") ||
          lower === "--file-url" ||
          lower.startsWith("--file-url=")
        );
      });
      const CLIP_VALUE_FLAGS = new Set([
        "--session",
        "--agent-id",
        "--trace",
        "--screenshot",
        "--wait-for",
        "--wait-for-gone",
        "--wait-timeout",
        "-w",
      ]);
      let hasPositional = false;
      for (let i = 0; i < args.length; i += 1) {
        const a = String(args[i] ?? "").trim();
        if (!a) continue;
        if (a.startsWith("-")) {
          if (!a.includes("=") && CLIP_VALUE_FLAGS.has(a.toLowerCase())) {
            i += 1;
          }
          continue;
        }
        hasPositional = true;
        break;
      }
      if (!hasStdin && !hasMediaFlag && !hasPositional) {
        return attachReceipt(
          {
            ok: false,
            command: "clipboard-set",
            error: {
              code: "INVALID_ARGS",
              message:
                "clipboard-set requires 'text' (passed via text field or positional arg) or '--image'/'--file-url'.",
            },
            exitCode: 2,
          },
          "clipboard-set",
          startedAt,
          false,
        );
      }
    }

    if (
      this.enableAiCursorOverlay &&
      cmdLower !== "session" &&
      cmdLower !== "cursor-overlay" &&
      ["click", "double-click", "right-click", "mouse-click", "mouse-move", "drag", "type", "press"].includes(cmdLower)
    ) {
      await this.ensureAiCursorSession();
      if (opts.signal?.aborted) {
        return buildAbortedEnvelope(command, startedAt);
      }
    }

    // Auto-focus target window before physical press/hotkey so keys never hit the wrong window
    if (
      process.platform === "win32" &&
      cmdLower === "press" &&
      args.some((a) => a.trim().toLowerCase() === "--headed") &&
      !args.some((a) => a.trim().toLowerCase().startsWith("--window-id")) &&
      opts.targetWindow
    ) {
      await this.focusTargetWindow(opts.targetWindow, opts.signal);
      if (opts.signal?.aborted) {
        return buildAbortedEnvelope(command, startedAt);
      }
    }

    const primaryEnvelope = await this.execRaw(command, args, opts);
    if (primaryEnvelope.aborted || opts.signal?.aborted) {
      return buildAbortedEnvelope(command, startedAt);
    }

    if (cmdLower === "list-windows") {
      this.cacheWindows(primaryEnvelope);
      return primaryEnvelope;
    }

    if (cmdLower === "snapshot" || cmdLower === "find") {
      this.cacheRefs(extractRefBoundsFromEnvelope(command, args, primaryEnvelope));
      return primaryEnvelope;
    }

    if (
      process.platform === "win32" &&
      cmdLower === "launch" &&
      !primaryEnvelope.ok &&
      (primaryEnvelope.error?.code === "APP_NOT_FOUND" ||
        primaryEnvelope.error?.code === "ACTION_FAILED")
    ) {
      if (opts.signal?.aborted) {
        return buildAbortedEnvelope(command, startedAt);
      }
      const appName = extractLaunchAppArg(args);
      if (appName) {
        const resolved = await resolveWindowsAppTarget(appName);
        if (opts.signal?.aborted) {
          return buildAbortedEnvelope(command, startedAt);
        }
        if (resolved.blocked) {
          return attachReceipt(
            {
              ok: false,
              command,
              error: {
                code: "LAUNCH_BLOCKED",
                message: resolved.reason ?? "Launch blocked by safety policy",
              },
            },
            command,
            startedAt,
            false,
          );
        }
        if (resolved.ok && resolved.target) {
          try {
            await launchResolvedWindowsTarget(resolved.target);
            return attachReceipt(
              {
                ok: true,
                command,
                data: {
                  app: appName,
                  resolvedPath: resolved.target.path,
                  source: resolved.target.source,
                  launchedVia: "windows-fallback",
                  hint: "Application launch/activation triggered; call list-windows once to inspect its window.",
                },
              },
              command,
              startedAt,
              Boolean(opts.signal?.aborted),
            );
          } catch (err) {
            return attachReceipt(
              {
                ok: false,
                command,
                error: {
                  code: "LAUNCH_FALLBACK_FAILED",
                  message: err instanceof Error ? err.message : String(err),
                },
              },
              command,
              startedAt,
              Boolean(opts.signal?.aborted),
            );
          }
        }
      }
    }

    // Coordinate click fallback for Electron/UIA controls (e.g. QQNT AMBIGUOUS_TARGET)
    if (
      process.platform === "win32" &&
      cmdLower === "click" &&
      !primaryEnvelope.ok &&
      primaryEnvelope.error?.code &&
      FALLBACK_CLICK_CODES.has(primaryEnvelope.error.code)
    ) {
      if (opts.signal?.aborted) {
        return buildAbortedEnvelope(command, startedAt);
      }
      const { ref } = extractRefAndText(args);
      if (ref) {
        const info = await this.resolveRefBounds(ref, opts.signal);
        if (opts.signal?.aborted) {
          return buildAbortedEnvelope(command, startedAt);
        }
        if (info?.bounds) {
          const cx = Math.round(info.bounds.x + info.bounds.width / 2);
          const cy = Math.round(info.bounds.y + info.bounds.height / 2);
          if (info.windowId) {
            const focused = await this.execRaw(
              "focus-window",
              ["--headed", "--window-id", info.windowId],
              opts.signal ? { signal: opts.signal } : {},
            );
            if (opts.signal?.aborted || focused.aborted) {
              return buildAbortedEnvelope(command, startedAt);
            }
            if (!focused.ok) {
              return primaryEnvelope;
            }
          }
          const clicked = await this.execRaw(
            "mouse-click",
            ["--headed", "--xy", `${cx},${cy}`],
            opts.signal ? { signal: opts.signal } : {},
          );
          if (opts.signal?.aborted || clicked.aborted) {
            return buildAbortedEnvelope(command, startedAt);
          }
          if (clicked.ok) {
            return attachReceipt(
              {
                ok: true,
                command,
                data: {
                  ref,
                  fallback: "coordinate-mouse-click",
                  x: cx,
                  y: cy,
                  ...(info.windowId ? { windowId: info.windowId } : {}),
                  originalError: primaryEnvelope.error.code,
                },
              },
              command,
              startedAt,
              false,
            );
          }
        }
      }
    }

    // Coordinate focus + clipboard paste fallback for Chinese/Electron text inputs
    if (
      process.platform === "win32" &&
      cmdLower === "type" &&
      !primaryEnvelope.ok &&
      primaryEnvelope.error?.code &&
      FALLBACK_CLICK_CODES.has(primaryEnvelope.error.code)
    ) {
      if (opts.signal?.aborted) {
        return buildAbortedEnvelope(command, startedAt);
      }
      const { ref, text } = extractRefAndText(args);
      if (ref && text) {
        const info = await this.resolveRefBounds(ref, opts.signal);
        if (opts.signal?.aborted) {
          return buildAbortedEnvelope(command, startedAt);
        }
        if (info?.bounds) {
          const cx = Math.round(info.bounds.x + info.bounds.width / 2);
          const cy = Math.round(info.bounds.y + info.bounds.height / 2);
          if (info.windowId) {
            const focused = await this.execRaw(
              "focus-window",
              ["--headed", "--window-id", info.windowId],
              opts.signal ? { signal: opts.signal } : {},
            );
            if (opts.signal?.aborted || focused.aborted) {
              return buildAbortedEnvelope(command, startedAt);
            }
            if (!focused.ok) {
              return primaryEnvelope;
            }
          }
          const clicked = await this.execRaw(
            "mouse-click",
            ["--headed", "--xy", `${cx},${cy}`],
            opts.signal ? { signal: opts.signal } : {},
          );
          if (opts.signal?.aborted || clicked.aborted) {
            return buildAbortedEnvelope(command, startedAt);
          }
          if (clicked.ok) {
            const copied = await this.execRaw(
              "clipboard-set",
              ["--headed", "--stdin"],
              { stdin: text, ...(opts.signal ? { signal: opts.signal } : {}) },
            );
            if (opts.signal?.aborted || copied.aborted) {
              return buildAbortedEnvelope(command, startedAt);
            }
            if (copied.ok) {
              const pasted = await this.execRaw(
                "press",
                ["--headed", "ctrl+v"],
                opts.signal ? { signal: opts.signal } : {},
              );
              if (opts.signal?.aborted || pasted.aborted) {
                return buildAbortedEnvelope(command, startedAt);
              }
              if (pasted.ok) {
                return attachReceipt(
                  {
                    ok: true,
                    command,
                    data: {
                      ref,
                      fallback: "coordinate-clipboard-paste",
                      x: cx,
                      y: cy,
                      textLength: text.length,
                      ...(info.windowId ? { windowId: info.windowId } : {}),
                      originalError: primaryEnvelope.error.code,
                    },
                  },
                  command,
                  startedAt,
                  false,
                );
              }
            }
          }
        }
      }
    }

    return primaryEnvelope;
  }
}
