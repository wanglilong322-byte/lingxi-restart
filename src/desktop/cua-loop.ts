import fs from "node:fs";
import path from "node:path";
import { findSecretOrProtectedViolation, type HardPermissionGate } from "../gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner } from "../gate/types.ts";
import type { LlmConfig } from "../harness/llm-config.ts";
import { getDefaultJpegWorker, type PersistentJpegWorker } from "./jpeg-worker.ts";
import {
  mapRelativeToBounds,
  resolveTextTemplate,
  type CuaMacroCache,
  type CuaMacroEntry,
  type CuaMacroStep,
} from "./macro-cache.ts";
import { isRealtimeWsLlmConfig, runFastGridCuaLoop } from "./realtime-ws-cua.ts";
import { normalizeSpokenIntent, type SpokenIntentContext } from "./spoken-intent.ts";
import { DEFAULT_TARGET_ALIASES_PATH } from "./target-resolver.ts";
import { APP_NAME_ALIASES } from "./win-app-launch.ts";

export interface ScreenBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CuaStepRecord {
  step: number;
  action: string;
  x?: number;
  y?: number;
  app?: string;
  key?: string;
  textPreview?: string;
  enter?: boolean;
  ok: boolean;
  error?: string;
  blocked?: boolean;
  aborted?: boolean;
  vlmMs: number;
  actionMs: number;
  captureMs?: number;
  uiWaitMs?: number;
  batchSize?: number;
  reason?: string;
  finishReason?: string;
  reasoningTokens?: number;
}

export interface CuaLoopUsage {
  input: number;
  output: number;
  total: number;
}

export interface SpeculativeStep1Plan {
  promptNormalized: string;
  epoch: number;
  createdAt: number;
  model: string;
  captureMode: "window" | "screen";
  bounds: ScreenBounds;
  imgWidth: number;
  imgHeight: number;
  windowId?: string;
  rawContent: string;
  vlmMs: number;
  usage: CuaLoopUsage;
}

export interface CuaTargetVerification {
  rawTarget: string;
  canonical?: string;
  source?: string;
  status: string;
  activeChatTitle?: string;
  processName?: string;
  hwnd?: number;
  anchorSource?: string;
  inputNonEmpty?: boolean;
  inputCleared?: boolean;
  verified: boolean;
  candidates?: string[];
  reason?: string;
}

export interface CuaLoopResult {
  ok: boolean;
  aborted?: boolean;
  blocked?: boolean;
  circuitBroken?: boolean;
  replayed?: boolean;
  speculativeHit?: boolean;
  captureMode?: "window" | "screen";
  model: string;
  assistantText: string;
  steps: CuaStepRecord[];
  usage: CuaLoopUsage;
  toolEvents: Array<{
    toolName: string;
    args: Record<string, unknown>;
    isError: boolean;
  }>;
  targetVerification?: CuaTargetVerification;
  error?: string;
}

export interface CuaLoopOptions {
  gate: HardPermissionGate;
  runner: DesktopRunner;
  llmConfig: LlmConfig;
  signal?: AbortSignal;
  maxSteps?: number;
  maxRunMs?: number;
  vlmTimeoutMs?: number;
  compressJpeg?: boolean;
  windowCapture?: boolean;
  coordSpace?: "pixel" | "norm1000";
  jpegWorker?: PersistentJpegWorker;
  macroCache?: CuaMacroCache;
  speculativeStep1?: SpeculativeStep1Plan;
  prewarmedWindows?: { data: unknown; at: number };
  allowWindowsDpapiFallback?: boolean;
  useFastGridEngine?: boolean;
  aliasStorePath?: string;
  anchorStorePath?: string;
  targetCandidatesOverride?: string[];
  tmpDir?: string;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const ORCH_OR_MEMORY_RE =
  /(?:codex|antigravity|agy|dsh|看板|派单|派给|交给|分配给|验收|审查|任务列表|查看任务|创建任务|更新任务|记住我|偏好|习惯)/i;

const DESKTOP_CUA_RE =
  /(?:qq|微信|wechat|记事本|notepad|浏览器|edge|chrome|桌面|窗口|屏幕|任务栏|开始菜单|标签页|输入框|聊天框|搜索框|按钮|弹窗|计算器|画图|设置|资源管理器|文件夹|点击|双击|右键|输入|打字|写上|写一句|写一段|发送|粘贴|复制|全选|回车|滚轮|滚动|打开|启动|关闭|关掉|切到|切换|最小化|最大化|看屏|截图|帮我点|帮我输|发消息|发一条|记录到.*知识库|保存.*markdown|存成.*markdown)/i;

export function shouldRouteToCuaLoop(prompt: string, context?: SpokenIntentContext): boolean {
  const intent = normalizeSpokenIntent(prompt, {
    ...context,
    autoLearnCorrections: false,
  });
  const trimmed = intent.normalizedPrompt.trim();
  if (!trimmed || intent.isPureCorrection) return false;
  if (ORCH_OR_MEMORY_RE.test(trimmed)) return false;
  return DESKTOP_CUA_RE.test(trimmed);
}

export function mapNormalizedToScreenCoords(
  normX: number,
  normY: number,
  bounds: ScreenBounds,
): { x: number; y: number } {
  const nx = Math.max(0, Math.min(1000, Number.isFinite(normX) ? normX : 0));
  const ny = Math.max(0, Math.min(1000, Number.isFinite(normY) ? normY : 0));
  const bx = Number.isFinite(bounds?.x) ? Math.max(-1_000_000, Math.min(1_000_000, bounds.x)) : 0;
  const by = Number.isFinite(bounds?.y) ? Math.max(-1_000_000, Math.min(1_000_000, bounds.y)) : 0;
  const bw = Number.isFinite(bounds?.width) && bounds.width > 0
    ? Math.max(1, Math.min(1_000_000, bounds.width))
    : 1;
  const bh = Number.isFinite(bounds?.height) && bounds.height > 0
    ? Math.max(1, Math.min(1_000_000, bounds.height))
    : 1;
  const minX = Math.round(bx);
  const maxX = Math.round(bx + bw - 1);
  const minY = Math.round(by);
  const maxY = Math.round(by + bh - 1);
  const x = Math.round(bx + (nx / 1000) * (bw - 1));
  const y = Math.round(by + (ny / 1000) * (bh - 1));
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

export function mapImagePixelToScreenCoords(
  imgX: number,
  imgY: number,
  imgWidth: number,
  imgHeight: number,
  bounds: ScreenBounds,
): { x: number; y: number } {
  const iw = Number.isFinite(imgWidth) && imgWidth > 1 ? imgWidth : 1;
  const ih = Number.isFinite(imgHeight) && imgHeight > 1 ? imgHeight : 1;
  const px = Number.isFinite(imgX) ? imgX : 0;
  const py = Number.isFinite(imgY) ? imgY : 0;
  const normX = (px / Math.max(1, iw - 1)) * 1000;
  const normY = (py / Math.max(1, ih - 1)) * 1000;
  return mapNormalizedToScreenCoords(normX, normY, bounds);
}

export function computeWindowCaptureBounds(
  winBounds: ScreenBounds,
  imgWidth: number,
  imgHeight: number,
): ScreenBounds {
  const bx = Number.isFinite(winBounds?.x) ? Math.max(-1_000_000, Math.min(1_000_000, winBounds.x)) : 0;
  const by = Number.isFinite(winBounds?.y) ? Math.max(-1_000_000, Math.min(1_000_000, winBounds.y)) : 0;
  const bw = Number.isFinite(winBounds?.width) && winBounds.width > 0
    ? Math.max(1, Math.min(1_000_000, winBounds.width))
    : 1;
  const bh = Number.isFinite(winBounds?.height) && winBounds.height > 0
    ? Math.max(1, Math.min(1_000_000, winBounds.height))
    : 1;
  const iw = Number.isFinite(imgWidth) && imgWidth > 0 ? Math.max(1, Math.round(imgWidth)) : Math.round(bw);
  const ih = Number.isFinite(imgHeight) && imgHeight > 0 ? Math.max(1, Math.round(imgHeight)) : Math.round(bh);

  let originX = Math.round(bx);
  let originY = Math.round(by);
  if (bx < 0 || by < 0) {
    originX = Math.round(bx + (bw - iw) / 2);
    originY = Math.round(by + (bh - ih) / 2);
  } else if (bw >= iw && bw - iw <= 32 && bh >= ih && bh - ih <= 24) {
    originX = Math.round(bx + (bw - iw) / 2);
    originY = Math.round(by);
  }
  return { x: originX, y: originY, width: iw, height: ih };
}

export function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extractAppAliases(appName: string): string[] {
  const cleaned = appName.trim().replace(/\.(exe|lnk)$/i, "");
  const lower = cleaned.toLowerCase();
  const direct = APP_NAME_ALIASES[lower];
  if (direct) return [...new Set([cleaned, ...direct])];
  for (const [k, list] of Object.entries(APP_NAME_ALIASES)) {
    if (list.some((item) => item.toLowerCase() === lower)) {
      return [...new Set([cleaned, k, ...list])];
    }
  }
  return [cleaned];
}

export function extractPngFromEnvelope(env: DesktopEnvelope): Buffer | null {
  if (!env.ok || !env.data || typeof env.data !== "object") return null;
  const data = env.data as Record<string, unknown>;
  const b64 =
    typeof data.data === "string"
      ? data.data
      : typeof data.base64 === "string"
        ? data.base64
        : typeof data.image === "string"
          ? data.image
          : "";
  if (b64) {
    const cleaned = b64.replace(/^data:image\/\w+;base64,/, "");
    return Buffer.from(cleaned, "base64");
  }
  const filePath =
    typeof data.path === "string"
      ? data.path
      : typeof data.file_path === "string"
        ? data.file_path
        : "";
  if (filePath && fs.existsSync(filePath)) {
    return fs.readFileSync(filePath);
  }
  return null;
}

function formatRecentSteps(steps: CuaStepRecord[]): string {
  if (steps.length === 0) return "（尚无历史步骤）";
  return steps
    .slice(-5)
    .map((s) => {
      const coord = s.x !== undefined && s.y !== undefined ? `(${s.x},${s.y})` : "";
      const target = s.app || s.key || (s.textPreview ? `${s.textPreview}${s.enter !== undefined ? ` (enter=${s.enter})` : ""}` : "");
      const status = s.ok ? "ok" : `err:${s.error || "fail"}`;
      return `${s.step}. ${s.action}${coord} ${target} -> ${status}`.trim();
    })
    .join("\n");
}

function isUserAbort(signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted);
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "TimeoutError" ||
    (err.name === "AbortError" && /timeout/i.test(err.message))
  );
}

export function detectMentionedAppAliases(
  prompt: string,
): { appName: string; aliases: string[] } | null {
  const lower = String(prompt ?? "").toLowerCase();
  if (!lower) return null;
  // Skip pre-focus if the user is only asking to close/quit the app without other actions.
  if (/(?:关闭|关掉|退出|叉掉)/.test(prompt) && !/(?:打开|启动|拉起|输入|发送|聊天|找|点)/.test(prompt)) {
    return null;
  }
  for (const [key, list] of Object.entries(APP_NAME_ALIASES)) {
    const candidates = [key, ...list];
    if (candidates.some((item) => item && lower.includes(item.toLowerCase()))) {
      return { appName: list[0] ?? key, aliases: [...new Set([key, ...list])] };
    }
  }
  return null;
}

function extractValidWindowBounds(rec: Record<string, unknown>): ScreenBounds | undefined {
  const b = rec.bounds as Record<string, unknown> | undefined;
  if (!b || typeof b !== "object") return undefined;
  const x = Number(b.x);
  const y = Number(b.y);
  const width = Number(b.width);
  const height = Number(b.height);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return undefined;
  }
  if (x <= -10_000 || y <= -10_000 || width < 240 || height < 180) return undefined;
  return { x, y, width, height };
}

function isLingxiOwnWindow(title: string): boolean {
  return /lingxi-island|LINGXI \/\/ MUSE HUB/i.test(title);
}

export interface MatchedWindowInfo {
  id: string;
  title: string;
  isFocused: boolean;
  minimized: boolean;
  bounds?: ScreenBounds;
}

export function findMatchingWindowDetailed(
  data: unknown,
  aliases: string[],
): MatchedWindowInfo | null {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { windows?: unknown }).windows)
      ? (data as { windows: unknown[] }).windows
      : [];
  const needles = aliases.map((a) => a.toLowerCase()).filter(Boolean);
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id) continue;
    const title = String(rec.title ?? "");
    const app = String(rec.app ?? rec.app_name ?? "").replace(/\.exe$/i, "");
    const hay = `${title} ${app}`.toLowerCase();
    if (needles.some((n) => hay.includes(n))) {
      const bounds = extractValidWindowBounds(rec);
      return {
        id,
        title: title || app,
        isFocused: rec.is_focused === true,
        minimized: rec.minimized === true,
        ...(bounds ? { bounds } : {}),
      };
    }
  }
  return null;
}

export function findActiveTargetWindow(
  data: unknown,
  preferredAliases: string[],
): (MatchedWindowInfo & { bounds: ScreenBounds }) | null {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { windows?: unknown }).windows)
      ? (data as { windows: unknown[] }).windows
      : [];
  if (preferredAliases.length > 0) {
    const matched = findMatchingWindowDetailed(list, preferredAliases);
    if (matched && !matched.minimized && matched.bounds && !isLingxiOwnWindow(matched.title)) {
      return { ...matched, bounds: matched.bounds };
    }
  }
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (rec.is_focused !== true || rec.minimized === true) continue;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const title = String(rec.title ?? "");
    if (!id || isLingxiOwnWindow(title)) continue;
    const bounds = extractValidWindowBounds(rec);
    if (bounds) {
      return {
        id,
        title,
        isFocused: true,
        minimized: false,
        bounds,
      };
    }
  }
  return null;
}

export async function resolvePrimaryScreenBounds(
  runner: DesktopRunner,
  runSignal: AbortSignal,
  fallback?: ScreenBounds,
): Promise<ScreenBounds> {
  let bounds: ScreenBounds = fallback ?? { x: 0, y: 0, width: 1920, height: 1080 };
  try {
    const displays = await runner.run("list-displays", [], { signal: runSignal });
    if (!displays.aborted && displays.ok && Array.isArray(displays.data)) {
      const list = displays.data as Array<Record<string, unknown>>;
      const primary = list.find((d) => d.is_primary === true) ?? list[0];
      const b = primary?.bounds as Record<string, unknown> | undefined;
      if (
        b &&
        typeof b.x === "number" &&
        typeof b.y === "number" &&
        typeof b.width === "number" &&
        typeof b.height === "number" &&
        b.width > 0 &&
        b.height > 0
      ) {
        bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
    }
  } catch {
    // Fallback to screenshot PNG dimensions or default
  }
  return bounds;
}

async function tryReplayMacro(
  entry: CuaMacroEntry,
  slotValues: string[],
  opts: {
    gate: HardPermissionGate;
    runner: DesktopRunner;
    runSignal: AbortSignal;
    userSignal?: AbortSignal;
    isDeadlineExceeded: () => boolean;
    steps: CuaStepRecord[];
    toolEvents: CuaLoopResult["toolEvents"];
  },
): Promise<{ status: "ok" | "fallback" | "aborted" | "timeout" | "blocked"; error?: string }> {
  const { gate, runner, runSignal, userSignal, isDeadlineExceeded, steps, toolEvents } = opts;

  const getReplayBounds = async (): Promise<ScreenBounds | null> => {
    if (entry.coordSpace === "screen") {
      return resolvePrimaryScreenBounds(runner, runSignal);
    }
    const listRes = await runner.run("list-windows", [], { signal: runSignal });
    if (isUserAbort(userSignal)) return null;
    if (isDeadlineExceeded()) return null;
    if (!listRes.ok) return null;
    const target = findActiveTargetWindow(listRes.data, entry.appAliases);
    return target?.bounds ?? null;
  };

  if (entry.coordSpace === "window" && entry.appAliases.length > 0 && entry.steps[0]?.action !== "launch") {
    const listRes = await runner.run("list-windows", [], { signal: runSignal });
    if (isUserAbort(userSignal)) return { status: "aborted" };
    if (isDeadlineExceeded()) return { status: "timeout" };
    if (!listRes.ok) return { status: "fallback" };
    const matched = findMatchingWindowDetailed(listRes.data, entry.appAliases);
    if (!matched) return { status: "fallback" };
    if (!matched.isFocused || matched.minimized) {
      const focusOut = await gate.execute(
        {
          source: "cua:replay:focus",
          command: "focus-window",
          windowId: matched.id,
          targetWindow: matched.title,
          targetApp: entry.appAliases[0],
          signal: runSignal,
        },
        runner,
      );
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const fsStatus = formatGateFailure(focusOut.decision, focusOut.result);
      toolEvents.push({
        toolName: "focus-window",
        args: { windowId: matched.id, replay: true },
        isError: !fsStatus.ok,
      });
      if (fsStatus.blocked) return { status: "blocked", error: fsStatus.error };
      if (!fsStatus.ok) return { status: "fallback", error: fsStatus.error };
    }
  }

  for (let i = 0; i < entry.steps.length; i += 1) {
    if (isUserAbort(userSignal)) return { status: "aborted" };
    if (isDeadlineExceeded()) return { status: "timeout" };
    const ms = entry.steps[i];
    const actT0 = Date.now();

    if (ms.action === "launch" && ms.app) {
      const aliases = extractAppAliases(ms.app);
      const listRes = await runner.run("list-windows", [], { signal: runSignal });
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const existing = listRes.ok ? findMatchingWindowDetailed(listRes.data, aliases) : null;
      const execOut = existing
        ? await gate.execute(
            {
              source: "cua:replay:launch",
              command: "focus-window",
              windowId: existing.id,
              targetWindow: existing.title,
              targetApp: ms.app,
              signal: runSignal,
            },
            runner,
          )
        : await gate.execute(
            { source: "cua:replay:launch", command: "launch", targetApp: ms.app, signal: runSignal },
            runner,
          );
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const st = formatGateFailure(execOut.decision, execOut.result);
      toolEvents.push({
        toolName: existing ? "focus-window" : "launch",
        args: existing ? { windowId: existing.id, app: ms.app, replay: true } : { app: ms.app, replay: true },
        isError: !st.ok,
      });
      steps.push({ step: i + 1, action: "launch", app: ms.app, ok: st.ok, error: st.error, blocked: st.blocked, vlmMs: 0, actionMs: Date.now() - actT0, reason: "replay" });
      if (st.blocked) return { status: "blocked", error: st.error };
      if (!st.ok) return { status: "fallback", error: st.error };
      continue;
    }

    if (ms.action === "click" || ms.action === "double_click") {
      if (ms.rx === undefined || ms.ry === undefined) return { status: "fallback" };
      const bounds = await getReplayBounds();
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      if (!bounds) return { status: "fallback" };
      const { x: px, y: py } = mapRelativeToBounds(ms.rx, ms.ry, bounds);
      const cmd = ms.action === "double_click" ? "double-click" : "mouse-click";
      const execOut = await gate.execute(
        { source: `cua:replay:${ms.action}`, command: cmd, x: px, y: py, signal: runSignal },
        runner,
      );
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const st = formatGateFailure(execOut.decision, execOut.result);
      toolEvents.push({ toolName: cmd, args: { x: px, y: py, replay: true }, isError: !st.ok });
      steps.push({ step: i + 1, action: ms.action, x: px, y: py, ok: st.ok, error: st.error, blocked: st.blocked, vlmMs: 0, actionMs: Date.now() - actT0, reason: "replay" });
      if (st.blocked) return { status: "blocked", error: st.error };
      if (!st.ok) return { status: "fallback", error: st.error };
      continue;
    }

    if (ms.action === "type") {
      const resolvedText = resolveTextTemplate(ms.textTemplate ?? "", slotValues);
      const textViolation = findSecretOrProtectedViolation(resolvedText);
      if (textViolation) {
        return { status: "blocked", error: textViolation };
      }
      let px: number | undefined;
      let py: number | undefined;
      if (ms.rx !== undefined && ms.ry !== undefined) {
        const bounds = await getReplayBounds();
        if (isUserAbort(userSignal)) return { status: "aborted" };
        if (isDeadlineExceeded()) return { status: "timeout" };
        if (!bounds) return { status: "fallback" };
        const mapped = mapRelativeToBounds(ms.rx, ms.ry, bounds);
        px = mapped.x;
        py = mapped.y;
        const clickOut = await gate.execute(
          { source: "cua:replay:type", command: "mouse-click", x: px, y: py, signal: runSignal },
          runner,
        );
        if (isUserAbort(userSignal)) return { status: "aborted" };
        if (isDeadlineExceeded()) return { status: "timeout" };
        const cs = formatGateFailure(clickOut.decision, clickOut.result);
        toolEvents.push({ toolName: "mouse-click", args: { x: px, y: py, replay: true }, isError: !cs.ok });
        if (cs.blocked) return { status: "blocked", error: cs.error };
        if (!cs.ok) return { status: "fallback", error: cs.error };
      }

      const clipOut = await gate.execute(
        { source: "cua:replay:type", command: "clipboard-set", text: resolvedText, signal: runSignal },
        runner,
      );
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const cls = formatGateFailure(clipOut.decision, clipOut.result);
      toolEvents.push({ toolName: "clipboard-set", args: { len: resolvedText.length, replay: true }, isError: !cls.ok });
      if (cls.blocked) return { status: "blocked", error: cls.error };
      if (!cls.ok) return { status: "fallback", error: cls.error };

      const pasteOut = await gate.execute(
        { source: "cua:replay:type", command: "press", key: "ctrl+v", signal: runSignal },
        runner,
      );
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const ps = formatGateFailure(pasteOut.decision, pasteOut.result);
      toolEvents.push({ toolName: "press", args: { key: "ctrl+v", replay: true }, isError: !ps.ok });
      if (ps.blocked) return { status: "blocked", error: ps.error };
      if (!ps.ok) return { status: "fallback", error: ps.error };

      if (ms.enter) {
        const enterOut = await gate.execute(
          { source: "cua:replay:type", command: "press", key: "return", signal: runSignal },
          runner,
        );
        if (isUserAbort(userSignal)) return { status: "aborted" };
        if (isDeadlineExceeded()) return { status: "timeout" };
        const es = formatGateFailure(enterOut.decision, enterOut.result);
        toolEvents.push({ toolName: "press", args: { key: "return", replay: true }, isError: !es.ok });
        if (es.blocked) return { status: "blocked", error: es.error };
        if (!es.ok) return { status: "fallback", error: es.error };
      }

      steps.push({
        step: i + 1,
        action: "type",
        ...(px !== undefined && py !== undefined ? { x: px, y: py } : {}),
        textPreview: resolvedText.slice(0, 20),
        enter: Boolean(ms.enter),
        ok: true,
        vlmMs: 0,
        actionMs: Date.now() - actT0,
        reason: "replay",
      });
      continue;
    }

    if (ms.action === "key" && ms.key) {
      const execOut = await gate.execute(
        { source: "cua:replay:key", command: "press", key: ms.key, signal: runSignal },
        runner,
      );
      if (isUserAbort(userSignal)) return { status: "aborted" };
      if (isDeadlineExceeded()) return { status: "timeout" };
      const st = formatGateFailure(execOut.decision, execOut.result);
      toolEvents.push({ toolName: "press", args: { key: ms.key, replay: true }, isError: !st.ok });
      steps.push({ step: i + 1, action: "key", key: ms.key, ok: st.ok, error: st.error, blocked: st.blocked, vlmMs: 0, actionMs: Date.now() - actT0, reason: "replay" });
      if (st.blocked) return { status: "blocked", error: st.error };
      if (!st.ok) return { status: "fallback", error: st.error };
      continue;
    }

    return { status: "fallback" };
  }

  return { status: "ok" };
}

function formatGateFailure(
  decision: { allowed: boolean; reason: string },
  result: DesktopEnvelope | undefined,
): { ok: boolean; blocked?: boolean; aborted?: boolean; error?: string } {
  if (result?.aborted) return { ok: false, aborted: true, error: "ABORTED" };
  if (!decision.allowed) return { ok: false, blocked: true, error: decision.reason };
  if (!result?.ok) {
    const msg = result?.error?.code || result?.error?.message || "ACTION_FAILED";
    return { ok: false, error: msg };
  }
  return { ok: true };
}

function isLocalOrDashScopeUrl(baseUrl: string): boolean {
  if (/dashscope|qwencloud/i.test(baseUrl)) return true;
  try {
    const h = new URL(baseUrl).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

export function buildCuaStepPrompt(
  prompt: string,
  steps: CuaStepRecord[],
  captureMode: "window" | "screen",
  imgWidth = 1000,
  imgHeight = 1000,
  coordSpace: "pixel" | "norm1000" = "pixel",
): string {
  const scopeLabel = captureMode === "window" ? "目标应用窗口" : "全屏";
  const iw = Math.max(1, Math.round(imgWidth));
  const ih = Math.max(1, Math.round(imgHeight));
  const scopeLines =
    coordSpace === "pixel"
      ? [
          `当前画面为${scopeLabel}截图，图像实际尺寸为 ${iw}x${ih} 像素（左上(0,0)到右下(${iw},${ih})）。红十字是上次点击落点。`,
          `画面顶部(x)与左侧(y)标有真实像素刻度，红十字旁标有上次点击像素坐标。请直接输出本图真实像素坐标 x∈[0,${iw}]、y∈[0,${ih}]（严禁缩放成0~1000）。`,
        ]
      : [
          `当前画面为${scopeLabel}截图（坐标仍按本图左上(0,0)到右下(1000,1000)）。红十字是上次点击落点。`,
          "画面顶部(x)与左侧(y)标有 0~1000 坐标刻度线，红十字旁标有上次点击坐标。",
        ];
  const ex = coordSpace === "pixel" ? Math.round(iw * 0.65) : 650;
  const ey = coordSpace === "pixel" ? Math.round(ih * 0.85) : 850;
  return [
    `任务：${prompt}`,
    `已执行：\n${formatRecentSteps(steps)}`,
    ...scopeLines,
    "严格只输出1行JSON（不要markdown），必须先在 locate 中对照顶部x和左侧y刻度读出参照物与目标精确坐标，再输出 action 和坐标：",
    '{"locate":"需打开应用","action":"launch","app":"notepad"}',
    `{"locate":"目标在x=${ex}、参照刻度下方y=${ey}","action":"click","x":${ex},"y":${ey}}`,
    `{"locate":"...","action":"double_click","x":${Math.round(iw * 0.5)},"y":${Math.round(ih * 0.5)}}`,
    `{"locate":"输入框在工具栏刻度下方空白处，x=${ex},y=${ey}","action":"type","text":"...","x":${ex},"y":${ey},"enter":false}`,
    '{"locate":"...","action":"key","key":"ctrl+a"}',
    '{"locate":"...","action":"wait","ms":800}',
    '{"locate":"最新截图已确认达成","action":"done","summary":"..."}',
    ...(steps.length > 0
      ? ["若红十字未点中目标，请先在 locate 对比红十字坐标与目标刻度偏差后再修正，严禁照抄同一失败坐标。"]
      : []),
    "提醒：若目标软件不在画面上，优先用 launch 唤起，不要反复点击桌面或任务栏图标。",
    "发送消息规范：聊天输入框在窗口最底部（发送按钮正上方空白处），不要点到上方历史消息区或顶部搜索栏；首次输入文字请用 enter:false，下一帧截图亲眼确认文字已出现在底部输入框后，再点击发送按钮或按回车。",
    "严禁幻觉报done：只有当前最新截图里亲眼看到目标已真正达成（例如聊天记录最底部已出现刚发出的消息气泡），才允许输出 done！若未看到，请根据红十字落点调整坐标重试。",
  ].join("\n");
}

function isTruncatedFinishReason(reason?: string): boolean {
  if (!reason) return false;
  const norm = reason.trim().toLowerCase();
  return norm === "length" || norm === "max_tokens";
}

export async function callCuaVisionModel(
  llmConfig: LlmConfig,
  imgMime: "image/jpeg" | "image/png",
  base64Img: string,
  vlmPrompt: string,
  signal?: AbortSignal,
  vlmTimeoutMs = 25_000,
): Promise<{
  content: string;
  input: number;
  output: number;
  total: number;
  finishReason?: string;
  reasoningTokens?: number;
}> {
  const base = (llmConfig.baseUrl ?? "").replace(/\/$/, "");
  const model = llmConfig.visionModel || llmConfig.model;
  const apiKey = llmConfig.apiKey || "local-no-key";
  const timeoutSig = AbortSignal.timeout(vlmTimeoutMs);
  const fetchSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;

  let res: Response;
  if (llmConfig.api === "anthropic-messages") {
    const apiBase = /\/v1$/i.test(base) ? base : `${base}/v1`;
    res = await fetch(`${apiBase}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      signal: fetchSig,
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.1,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: imgMime, data: base64Img },
              },
              { type: "text", text: vlmPrompt },
            ],
          },
        ],
      }),
    });
  } else if (llmConfig.api === "google-generative-ai") {
    res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      signal: fetchSig,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: vlmPrompt },
              { inlineData: { mimeType: imgMime, data: base64Img } },
            ],
          },
        ],
        generationConfig: { temperature: 0.1, maxOutputTokens: 4096 },
      }),
    });
  } else {
    const sendNoThink = llmConfig.thinkingLevel === "off" && isLocalOrDashScopeUrl(base);
    const isReasoningGpt = /^(?:gpt-[56]|o[134])/i.test(model);
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: fetchSig,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 4096,
        ...(sendNoThink ? { enable_thinking: false } : {}),
        ...(llmConfig.thinkingLevel === "off" && isReasoningGpt
          ? { reasoning_effort: "low" }
          : {}),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: vlmPrompt },
              {
                type: "image_url",
                image_url: { url: `data:${imgMime};base64,${base64Img}` },
              },
            ],
          },
        ],
      }),
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`VLM_HTTP_${res.status}:${errText.slice(0, 120)}`);
  }

  if (llmConfig.api === "anthropic-messages") {
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      stop_reason?: string | null;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const content = (data.content ?? [])
      .filter((b) => b && typeof b === "object" && (b.type === "text" || typeof b.text === "string"))
      .map((b) => String(b.text ?? ""))
      .join("");
    const finishReason = typeof data.stop_reason === "string" ? data.stop_reason : undefined;
    const input = Number(data.usage?.input_tokens ?? 0);
    const output = Number(data.usage?.output_tokens ?? 0);
    return {
      content,
      input,
      output,
      total: input + output,
      ...(finishReason ? { finishReason } : {}),
    };
  }

  if (llmConfig.api === "google-generative-ai") {
    const data = (await res.json()) as {
      candidates?: Array<{
        finishReason?: string | null;
        content?: { parts?: Array<{ text?: string }> };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };
    const candidate = data.candidates?.[0];
    const content = (candidate?.content?.parts ?? [])
      .map((p) => String(p?.text ?? ""))
      .join("");
    const finishReason = typeof candidate?.finishReason === "string" ? candidate.finishReason : undefined;
    const input = Number(data.usageMetadata?.promptTokenCount ?? 0);
    const output = Number(data.usageMetadata?.candidatesTokenCount ?? 0);
    const total = Number(data.usageMetadata?.totalTokenCount ?? input + output);
    return {
      content,
      input,
      output,
      total,
      ...(finishReason ? { finishReason } : {}),
    };
  }

  const data = (await res.json()) as {
    choices?: Array<{ finish_reason?: string | null; message?: { content?: string | null } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      completion_tokens_details?: { reasoning_tokens?: number };
    };
  };
  const choice = data.choices?.[0];
  const content = String(choice?.message?.content ?? "");
  const finishReason = typeof choice?.finish_reason === "string" ? choice.finish_reason : undefined;
  const rt = Number(data.usage?.completion_tokens_details?.reasoning_tokens ?? 0);
  const reasoningTokens = Number.isFinite(rt) && rt > 0 ? rt : undefined;
  const input = Number(data.usage?.prompt_tokens ?? 0);
  const output = Number(data.usage?.completion_tokens ?? 0);
  const total = Number(data.usage?.total_tokens ?? input + output);
  return {
    content,
    input,
    output,
    total,
    ...(finishReason ? { finishReason } : {}),
    ...(reasoningTokens ? { reasoningTokens } : {}),
  };
}

export async function runCuaDesktopLoop(
  prompt: string,
  options: CuaLoopOptions,
): Promise<CuaLoopResult> {
  if (isRealtimeWsLlmConfig(options.llmConfig) || options.useFastGridEngine) {
    return runFastGridCuaLoop(prompt, {
      llmConfig: options.llmConfig,
      ...(options.signal ? { signal: options.signal } : {}),
      maxSteps: options.maxSteps ?? 14,
      maxRunMs: options.maxRunMs ?? 75_000,
      ...(options.allowWindowsDpapiFallback !== undefined
        ? { allowWindowsDpapiFallback: options.allowWindowsDpapiFallback }
        : {}),
      ...(options.aliasStorePath ? { aliasStorePath: options.aliasStorePath } : {}),
      ...(options.anchorStorePath ? { anchorStorePath: options.anchorStorePath } : {}),
      ...(options.targetCandidatesOverride ? { targetCandidatesOverride: options.targetCandidatesOverride } : {}),
    });
  }
  const prewarmedRaw = options.prewarmedWindows?.data;
  const prewarmedList = Array.isArray(prewarmedRaw)
    ? prewarmedRaw
    : prewarmedRaw &&
        typeof prewarmedRaw === "object" &&
        Array.isArray((prewarmedRaw as { windows?: unknown }).windows)
      ? (prewarmedRaw as { windows: unknown[] }).windows
      : [];
  const prewarmedTitles = prewarmedList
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
  const spokenIntent = normalizeSpokenIntent(prompt, {
    aliasStorePath: options.aliasStorePath ?? DEFAULT_TARGET_ALIASES_PATH,
    ...(prewarmedTitles.length > 0 ? { activeApps: prewarmedTitles, activeWindowTitle: prewarmedTitles[0] } : {}),
    ...(options.targetCandidatesOverride ? { candidates: options.targetCandidatesOverride } : {}),
    autoLearnCorrections: true,
  });
  prompt = spokenIntent.normalizedPrompt;
  const { gate, runner, llmConfig, signal } = options;
  const maxSteps = options.maxSteps ?? 8;
  const maxRunMs = options.maxRunMs ?? 35_000;
  const effectiveMaxRunMs = Number.isFinite(maxRunMs) ? Math.max(0, maxRunMs) : 35_000;
  const model = llmConfig.visionModel || llmConfig.model;
  const tmpDir = options.tmpDir ?? path.join(process.cwd(), "logs");
  const startedAt = Date.now();
  const deadlineAt = startedAt + effectiveMaxRunMs;
  const deadlineController = new AbortController();

  const steps: CuaStepRecord[] = [];
  const toolEvents: CuaLoopResult["toolEvents"] = [];
  const usage: CuaLoopUsage = { input: 0, output: 0, total: 0 };

  let cachedScreenBounds: ScreenBounds | null = null;
  let lastClick: { x: number; y: number } | null = null;
  let lastFrameContextKey: string | null = null;
  const launchCounts = new Map<string, number>();
  const clickCoords: Array<{ x: number; y: number }> = [];
  let consecutiveErrors = 0;
  let hadAnyStepError = false;
  let lastCaptureMode: "window" | "screen" = "screen";
  let lastAppAliases: string[] = [];
  const recordedMacroSteps: CuaMacroStep[] = [];

  const remainingMs = (): number => Math.max(0, deadlineAt - Date.now());
  const isDeadlineExceeded = (): boolean =>
    !signal?.aborted && (deadlineController.signal.aborted || Date.now() >= deadlineAt);

  const abortResult = (): CuaLoopResult => ({
    ok: false,
    aborted: true,
    model,
    assistantText: "已停止当前桌面操作。",
    steps,
    usage,
    toolEvents,
    error: "ABORTED",
  });

  const timeoutResult = (): CuaLoopResult => ({
    ok: false,
    circuitBroken: true,
    model,
    assistantText: `操作已达耗时上限（${Math.round(effectiveMaxRunMs / 1000)}s），已自动停止。`,
    steps,
    usage,
    toolEvents,
    error: "MAX_RUN_MS_EXCEEDED",
  });

  if (signal?.aborted) return abortResult();

  // Hard pre-loop security gate: block protected paths and secret literals BEFORE any screenshot/launch.
  const preViolation = findSecretOrProtectedViolation(prompt);
  if (preViolation) {
    return {
      ok: false,
      blocked: true,
      model,
      assistantText: "操作已被权限闸门拦截（含受保护路径或密钥字面量）。",
      steps,
      usage,
      toolEvents,
      error: preViolation,
    };
  }

  if (!llmConfig.baseUrl) {
    return {
      ok: false,
      model,
      assistantText: "未配置视觉模型接口地址。",
      steps,
      usage,
      toolEvents,
      error: "LLM_BASE_URL_MISSING",
    };
  }

  if (effectiveMaxRunMs <= 0) return timeoutResult();

  const deadlineTimer = setTimeout(() => {
    deadlineController.abort(new Error("MAX_RUN_MS_EXCEEDED"));
  }, effectiveMaxRunMs);
  deadlineTimer.unref?.();
  const runSignal = signal ? AbortSignal.any([signal, deadlineController.signal]) : deadlineController.signal;

  try {
  const mentionedApp = detectMentionedAppAliases(prompt);
  if (mentionedApp) {
    lastAppAliases = mentionedApp.aliases;
  }

  // Stage B fast-path: 0-VLM replay of verified macros (still passes HardPermissionGate on every step).
  if (options.macroCache) {
    const matchedMacro = options.macroCache.lookup(prompt);
    if (matchedMacro) {
      const replayRes = await tryReplayMacro(matchedMacro.entry, matchedMacro.slotValues, {
        gate,
        runner,
        runSignal,
        userSignal: signal,
        isDeadlineExceeded,
        steps,
        toolEvents,
      });
      if (replayRes.status === "aborted") return abortResult();
      if (replayRes.status === "timeout") return timeoutResult();
      if (replayRes.status === "blocked") {
        return {
          ok: false,
          blocked: true,
          model: "cua-macro-cache",
          assistantText: `操作已被权限闸门拦截：${replayRes.error}`,
          steps,
          usage,
          toolEvents,
          error: replayRes.error,
        };
      }
      if (replayRes.status === "ok") {
        options.macroCache.markHit(matchedMacro.entry.templateKey);
        return {
          ok: true,
          replayed: true,
          captureMode: matchedMacro.entry.coordSpace,
          model: "cua-macro-cache",
          assistantText: "已完成操作（极速重放）。",
          steps,
          usage,
          toolEvents,
        };
      }
      // Stale macro: invalidate and fall through seamlessly to visual CUA loop.
      options.macroCache.invalidate(matchedMacro.entry.templateKey);
      steps.length = 0;
      toolEvents.length = 0;
    }
  }

  let freshPrewarmedWinData =
    options.prewarmedWindows && Date.now() - options.prewarmedWindows.at <= 5000
      ? options.prewarmedWindows.data
      : null;
  let usedSpeculativeStep1 = false;

  // Generic pre-loop auto-focus: if the mentioned app is already running in the background or minimized,
  // bring it to the foreground once via HardPermissionGate before screenshot #1 (saves 2-3 VLM steps).
  // Skip when L2 speculativeStep1 is provided (L2 never speculates on minimized/unfocused windows).
  let activeWindowInfo: (MatchedWindowInfo & { bounds: ScreenBounds }) | null = null;
  if (mentionedApp && !options.speculativeStep1) {
    try {
      let winData: unknown = null;
      if (freshPrewarmedWinData !== null) {
        winData = freshPrewarmedWinData;
        freshPrewarmedWinData = null;
      } else {
        const listRes = await runner.run("list-windows", [], { signal: runSignal });
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        if (listRes.aborted) return abortResult();
        if (listRes.ok) winData = listRes.data;
      }
      if (winData !== null) {
        const win = findMatchingWindowDetailed(winData, mentionedApp.aliases);
        if (win && (!win.isFocused || win.minimized)) {
          const focusOut = await gate.execute(
            {
              source: "cua:prefocus",
              command: "focus-window",
              windowId: win.id,
              targetWindow: win.title,
              targetApp: mentionedApp.appName,
              signal: runSignal,
            },
            runner,
          );
          if (isUserAbort(signal)) return abortResult();
          if (isDeadlineExceeded()) return timeoutResult();
          if (focusOut.result?.aborted) return abortResult();
          toolEvents.push({
            toolName: "focus-window",
            args: { windowId: win.id, app: mentionedApp.appName, prefocus: true },
            isError: !(focusOut.decision.allowed && focusOut.result?.ok),
          });
          if (focusOut.decision.allowed && focusOut.result?.ok) {
            const slept = await abortableSleep(Math.min(250, remainingMs()), runSignal);
            if (!slept) {
              if (isUserAbort(signal)) return abortResult();
              return timeoutResult();
            }
            const refreshed = await runner.run("list-windows", [], { signal: runSignal });
            if (isUserAbort(signal)) return abortResult();
            if (isDeadlineExceeded()) return timeoutResult();
            if (refreshed.ok) {
              activeWindowInfo = findActiveTargetWindow(refreshed.data, mentionedApp.aliases);
            }
          }
        } else if (win && !win.minimized && win.bounds) {
          activeWindowInfo = { ...win, bounds: win.bounds };
        }
      }
    } catch {
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      // Non-fatal: continue to normal screenshot loop
    }
  }

  const coordSpace = options.coordSpace ?? "pixel";
  let shouldRefreshActiveWin = false;
  for (let stepIdx = 1; stepIdx <= maxSteps; stepIdx += 1) {
    if (isUserAbort(signal)) return abortResult();
    if (isDeadlineExceeded()) return timeoutResult();

    let cachedBounds: ScreenBounds;
    let stepImgWidth = 1000;
    let stepImgHeight = 1000;
    let rawContent = "";
    let vlmMs = 0;
    let vlmFinishReason: string | undefined;
    let vlmReasoningTokens: number | undefined;

    if (stepIdx === 1 && options.speculativeStep1) {
      const spec = options.speculativeStep1;
      cachedBounds = spec.bounds;
      stepImgWidth = spec.imgWidth || 1000;
      stepImgHeight = spec.imgHeight || 1000;
      lastCaptureMode = spec.captureMode;
      rawContent = spec.rawContent;
      vlmMs = spec.vlmMs;
      if (Number.isFinite(spec.usage.input)) usage.input += spec.usage.input;
      if (Number.isFinite(spec.usage.output)) usage.output += spec.usage.output;
      if (Number.isFinite(spec.usage.total)) usage.total += spec.usage.total;
      usedSpeculativeStep1 = true;
    } else {
      let shotEnv: DesktopEnvelope | null = null;
      let pngBuf: Buffer | null = null;
      let stepBounds: ScreenBounds | null = null;
      let stepCaptureMode: "window" | "screen" = "screen";

      if (options.windowCapture !== false) {
        if (!activeWindowInfo || shouldRefreshActiveWin) {
          shouldRefreshActiveWin = false;
          try {
            if (freshPrewarmedWinData !== null) {
              activeWindowInfo = findActiveTargetWindow(freshPrewarmedWinData, lastAppAliases);
              freshPrewarmedWinData = null;
            } else {
              const listRes = await runner.run("list-windows", [], { signal: runSignal });
              if (isUserAbort(signal)) return abortResult();
              if (isDeadlineExceeded()) return timeoutResult();
              if (listRes.ok) {
                activeWindowInfo = findActiveTargetWindow(listRes.data, lastAppAliases);
              }
            }
          } catch {
            if (isUserAbort(signal)) return abortResult();
            if (isDeadlineExceeded()) return timeoutResult();
          }
        }

        if (activeWindowInfo) {
          const winShot = await runner.run(
            "screenshot",
            ["--window-id", activeWindowInfo.id],
            { signal: runSignal },
          );
          if (isUserAbort(signal)) return abortResult();
          if (isDeadlineExceeded()) return timeoutResult();
          if (winShot.aborted) return abortResult();
          const winPng = extractPngFromEnvelope(winShot);
          const winDims = winPng ? readPngDimensions(winPng) : null;
          if (winPng && winDims && winDims.width >= 200 && winDims.height >= 150) {
            shotEnv = winShot;
            pngBuf = winPng;
            stepBounds = computeWindowCaptureBounds(activeWindowInfo.bounds, winDims.width, winDims.height);
            stepCaptureMode = "window";
          } else {
            // Window closed or replaced (e.g. login dialog -> main window); refresh once before screen fallback.
            const prevWinId = activeWindowInfo.id;
            activeWindowInfo = null;
            shouldRefreshActiveWin = true;
            if (lastAppAliases.length > 0) {
              try {
                const listRes = await runner.run("list-windows", [], { signal: runSignal });
                if (isUserAbort(signal)) return abortResult();
                if (isDeadlineExceeded()) return timeoutResult();
                if (listRes.ok) {
                  const replacement = findActiveTargetWindow(listRes.data, lastAppAliases);
                  if (replacement && replacement.id !== prevWinId) {
                    activeWindowInfo = replacement;
                    shouldRefreshActiveWin = false;
                    const repShot = await runner.run(
                      "screenshot",
                      ["--window-id", replacement.id],
                      { signal: runSignal },
                    );
                    if (isUserAbort(signal)) return abortResult();
                    if (isDeadlineExceeded()) return timeoutResult();
                    if (repShot.aborted) return abortResult();
                    const repPng = extractPngFromEnvelope(repShot);
                    const repDims = repPng ? readPngDimensions(repPng) : null;
                    if (repPng && repDims && repDims.width >= 200 && repDims.height >= 150) {
                      shotEnv = repShot;
                      pngBuf = repPng;
                      stepBounds = computeWindowCaptureBounds(replacement.bounds, repDims.width, repDims.height);
                      stepCaptureMode = "window";
                    }
                  }
                }
              } catch {
                if (isUserAbort(signal)) return abortResult();
                if (isDeadlineExceeded()) return timeoutResult();
              }
            }
          }
        }
      }

      if (!pngBuf) {
        shotEnv = await runner.run("screenshot", [], { signal: runSignal });
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        if (shotEnv.aborted) return abortResult();
        pngBuf = extractPngFromEnvelope(shotEnv);
        if (!pngBuf) {
          return {
            ok: false,
            ...(usedSpeculativeStep1 ? { speculativeHit: true } : {}),
            model,
            assistantText: "截图失败，无法继续看屏操作。",
            steps,
            usage,
            toolEvents,
            error: shotEnv.error?.code ?? "SCREENSHOT_FAILED",
          };
        }
        if (!cachedScreenBounds) {
          const dims = readPngDimensions(pngBuf) ?? { width: 1920, height: 1080 };
          cachedScreenBounds = await resolvePrimaryScreenBounds(
            runner,
            runSignal,
            { x: 0, y: 0, width: dims.width, height: dims.height },
          );
          if (isUserAbort(signal)) return abortResult();
          if (isDeadlineExceeded()) return timeoutResult();
        }
        stepBounds = cachedScreenBounds;
        stepCaptureMode = "screen";
      }

      lastCaptureMode = stepCaptureMode;
      cachedBounds = stepBounds!;
      const frameContextKey = `${stepCaptureMode}|${stepCaptureMode === "window" ? (activeWindowInfo?.id ?? "") : ""}|${cachedBounds.x},${cachedBounds.y},${cachedBounds.width}x${cachedBounds.height}`;
      if (lastFrameContextKey !== null && lastFrameContextKey !== frameContextKey) {
        lastClick = null;
      }
      lastFrameContextKey = frameContextKey;

      const crosshairNorm =
        lastClick && cachedBounds
          ? {
              nx: Math.max(0, Math.min(1, (lastClick.x - cachedBounds.x) / Math.max(1, cachedBounds.width))),
              ny: Math.max(0, Math.min(1, (lastClick.y - cachedBounds.y) / Math.max(1, cachedBounds.height))),
            }
          : null;

      const rawDims = readPngDimensions(pngBuf);
      stepImgWidth = rawDims?.width ?? cachedBounds.width;
      stepImgHeight = rawDims?.height ?? cachedBounds.height;

      let imgBuf = pngBuf;
      let imgMime: "image/jpeg" | "image/png" = "image/png";
      if (process.platform === "win32" && options.compressJpeg !== false && pngBuf.length > 20_000) {
        const worker = options.jpegWorker ?? getDefaultJpegWorker();
        const compressed = await worker.compress(pngBuf, {
          maxWidth: 1280,
          quality: 75,
          crosshair: crosshairNorm,
          grid: true,
          signal: runSignal,
          timeoutMs: Math.max(500, Math.min(4000, remainingMs())),
        });
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        imgBuf = compressed.buf;
        imgMime = compressed.mime;
        if (compressed.width && compressed.height) {
          stepImgWidth = compressed.width;
          stepImgHeight = compressed.height;
        }
      }

      const vlmPrompt = buildCuaStepPrompt(prompt, steps, stepCaptureMode, stepImgWidth, stepImgHeight, coordSpace);

      const vlmT0 = Date.now();
      try {
        const vlmBudgetMs = Math.max(1, Math.min(options.vlmTimeoutMs ?? 25_000, remainingMs()));
        const vlmOut = await callCuaVisionModel(
          llmConfig,
          imgMime,
          imgBuf.toString("base64"),
          vlmPrompt,
          runSignal,
          vlmBudgetMs,
        );
        rawContent = vlmOut.content;
        vlmFinishReason = vlmOut.finishReason;
        vlmReasoningTokens = vlmOut.reasoningTokens;
        if (Number.isFinite(vlmOut.input)) usage.input += vlmOut.input;
        if (Number.isFinite(vlmOut.output)) usage.output += vlmOut.output;
        if (Number.isFinite(vlmOut.total)) usage.total += vlmOut.total;
      } catch (err) {
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        const timedOut = isTimeoutError(err);
        const msg = timedOut ? "VLM_TIMEOUT" : (err instanceof Error ? err.message : String(err));
        steps.push({ step: stepIdx, action: "vlm", ok: false, error: msg, vlmMs: Date.now() - vlmT0, actionMs: 0 });
        consecutiveErrors += 1;
        if (consecutiveErrors >= 2) {
          return {
            ok: false,
            ...(usedSpeculativeStep1 ? { speculativeHit: true } : {}),
            model,
            assistantText: `视觉模型连续出错：${msg}`,
            steps,
            usage,
            toolEvents,
            error: msg,
          };
        }
        continue;
      }
      vlmMs = Date.now() - vlmT0;
    }

    if (isUserAbort(signal)) return abortResult();
    if (isDeadlineExceeded()) return timeoutResult();
    const parsed = parseJsonObject(rawContent);
    const action = typeof parsed?.action === "string" ? parsed.action.trim().toLowerCase() : "";
    const reason =
      typeof parsed?.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim()
        : typeof parsed?.locate === "string" && parsed.locate.trim()
          ? parsed.locate.trim()
          : undefined;
    const vlmMeta = {
      ...(vlmFinishReason ? { finishReason: vlmFinishReason } : {}),
      ...(vlmReasoningTokens ? { reasoningTokens: vlmReasoningTokens } : {}),
    };
    if (!parsed || !action) {
      const truncated = isTruncatedFinishReason(vlmFinishReason);
      const parseErr = truncated ? "VLM_TRUNCATED_LENGTH" : "INVALID_JSON";
      steps.push({ step: stepIdx, action: "parse", ok: false, error: parseErr, vlmMs, actionMs: 0, ...vlmMeta });
      consecutiveErrors += 1;
      if (consecutiveErrors >= 2) {
        return {
          ok: false,
          model,
          assistantText: truncated ? "视觉模型输出被截断，已停止。" : "模型返回格式异常，已停止。",
          steps,
          usage,
          toolEvents,
          error: `${parseErr}:${rawContent.slice(0, 120)}`,
        };
      }
      continue;
    }

    if (action === "done") {
      const summary = typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : reason || "操作已完成。";
      steps.push({ step: stepIdx, action: "done", ok: true, vlmMs, actionMs: 0, reason: summary, ...vlmMeta });
      if (options.macroCache && !hadAnyStepError && recordedMacroSteps.length >= 1 && recordedMacroSteps.length <= 6) {
        const coordSpace = recordedMacroSteps.some((s) => s.coordSpace === "window") ? "window" : "screen";
        options.macroCache.record(prompt, {
          appAliases: lastAppAliases,
          coordSpace,
          steps: recordedMacroSteps,
        });
      }
      return {
        ok: true,
        ...(usedSpeculativeStep1 ? { speculativeHit: true } : {}),
        captureMode: lastCaptureMode,
        model,
        assistantText: summary,
        steps,
        usage,
        toolEvents,
      };
    }

    const actT0 = Date.now();
    if (action === "wait") {
      const ms = Math.max(100, Math.min(2000, Math.round(Number(parsed.ms ?? 600))));
      const slept = await abortableSleep(Math.min(ms, remainingMs()), runSignal);
      if (!slept) {
        if (isUserAbort(signal)) return abortResult();
        return timeoutResult();
      }
      steps.push({ step: stepIdx, action: "wait", ok: true, vlmMs, actionMs: Date.now() - actT0, reason, ...vlmMeta });
      consecutiveErrors = 0;
      continue;
    }

    if (action === "launch") {
      const app = typeof parsed.app === "string" ? parsed.app.trim() : "";
      if (!app) {
        steps.push({ step: stepIdx, action: "launch", ok: false, error: "MISSING_APP", vlmMs, actionMs: 0 });
        consecutiveErrors += 1;
        if (consecutiveErrors >= 2) {
          return { ok: false, model, assistantText: "缺少要打开的应用名称。", steps, usage, toolEvents, error: "MISSING_APP" };
        }
        continue;
      }
      const key = app.toLowerCase();
      const prev = launchCounts.get(key) ?? 0;
      if (prev >= 2) {
        return {
          ok: false,
          circuitBroken: true,
          model,
          assistantText: `应用 ${app} 已重复启动超过上限，已自动熔断。`,
          steps,
          usage,
          toolEvents,
          error: "REPEATED_LAUNCH_BLOCKED",
        };
      }
      launchCounts.set(key, prev + 1);

      const aliases = extractAppAliases(app);
      const listRes = await runner.run("list-windows", [], { signal: runSignal });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (listRes.aborted) return abortResult();
      const existing = listRes.ok ? findMatchingWindowDetailed(listRes.data, aliases) : null;
      const execOut = existing
        ? await gate.execute(
            {
              source: "cua:launch",
              command: "focus-window",
              windowId: existing.id,
              targetWindow: existing.title,
              targetApp: app,
              signal: runSignal,
            },
            runner,
          )
        : await gate.execute(
            { source: "cua:launch", command: "launch", targetApp: app, signal: runSignal },
            runner,
          );
      const status = formatGateFailure(execOut.decision, execOut.result);
      toolEvents.push({
        toolName: existing ? "focus-window" : "launch",
        args: existing ? { windowId: existing.id, app } : { app },
        isError: !status.ok,
      });
      steps.push({ step: stepIdx, action: "launch", app, ok: status.ok, error: status.error, blocked: status.blocked, aborted: status.aborted, vlmMs, actionMs: Date.now() - actT0, reason, ...vlmMeta });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (status.aborted) return abortResult();
      if (status.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      if (status.ok) {
        lastAppAliases = aliases;
        shouldRefreshActiveWin = true;
        lastClick = null;
        recordedMacroSteps.push({ action: "launch", app });
      } else {
        hadAnyStepError = true;
      }
      consecutiveErrors = status.ok ? 0 : consecutiveErrors + 1;
      if (consecutiveErrors >= 2) {
        return { ok: false, model, assistantText: `打开 ${app} 失败：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      continue;
    }

    const mapCoord = (cx: number, cy: number) =>
      coordSpace === "norm1000"
        ? mapNormalizedToScreenCoords(cx, cy, cachedBounds)
        : mapImagePixelToScreenCoords(cx, cy, stepImgWidth, stepImgHeight, cachedBounds);

    if (action === "click" || action === "double_click") {
      const normX = Number(parsed.x);
      const normY = Number(parsed.y);
      if (!Number.isFinite(normX) || !Number.isFinite(normY)) {
        steps.push({ step: stepIdx, action, ok: false, error: "INVALID_COORDS", vlmMs, actionMs: 0 });
        consecutiveErrors += 1;
        if (consecutiveErrors >= 2) {
          return { ok: false, model, assistantText: "视觉定位坐标无效，已停止。", steps, usage, toolEvents, error: "INVALID_COORDS" };
        }
        continue;
      }
      const { x: px, y: py } = mapCoord(normX, normY);
      const nearCount = clickCoords.filter((c) => Math.hypot(c.x - px, c.y - py) <= 12).length;
      if (nearCount >= 2) {
        return {
          ok: false,
          circuitBroken: true,
          model,
          assistantText: "同一位置连续点击已达上限，已自动熔断防止死循环。",
          steps,
          usage,
          toolEvents,
          error: "REPEATED_CLICK_BLOCKED",
        };
      }
      clickCoords.push({ x: px, y: py });
      const cmd = action === "double_click" ? "double-click" : "mouse-click";
      const execOut = await gate.execute(
        { source: `cua:${action}`, command: cmd, x: px, y: py, signal: runSignal },
        runner,
      );
      const status = formatGateFailure(execOut.decision, execOut.result);
      toolEvents.push({ toolName: cmd, args: { x: px, y: py }, isError: !status.ok });
      steps.push({ step: stepIdx, action, x: px, y: py, ok: status.ok, error: status.error, blocked: status.blocked, aborted: status.aborted, vlmMs, actionMs: Date.now() - actT0, reason, ...vlmMeta });
      if (status.ok) {
        lastClick = { x: px, y: py };
        const rx = Math.max(0, Math.min(1, (px - cachedBounds.x) / Math.max(1, cachedBounds.width - 1)));
        const ry = Math.max(0, Math.min(1, (py - cachedBounds.y) / Math.max(1, cachedBounds.height - 1)));
        recordedMacroSteps.push({ action, rx, ry, coordSpace: lastCaptureMode });
      } else {
        hadAnyStepError = true;
      }
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (status.aborted) return abortResult();
      if (status.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      consecutiveErrors = status.ok ? 0 : consecutiveErrors + 1;
      if (consecutiveErrors >= 2) {
        return { ok: false, model, assistantText: `点击失败：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      continue;
    }

    if (action === "type") {
      const text = typeof parsed.text === "string" ? parsed.text : "";
      const hasCoords = parsed.x !== undefined && parsed.y !== undefined && Number.isFinite(Number(parsed.x)) && Number.isFinite(Number(parsed.y));
      const pressEnter = parsed.enter === true;
      let px: number | undefined;
      let py: number | undefined;
      let failedStatus: { ok: boolean; blocked?: boolean; aborted?: boolean; error?: string } | null = null;

      if (hasCoords) {
        const mapped = mapCoord(Number(parsed.x), Number(parsed.y));
        px = mapped.x;
        py = mapped.y;
        const nearCount = clickCoords.filter((c) => Math.hypot(c.x - px!, c.y - py!) <= 12).length;
        if (nearCount >= 2) {
          return {
            ok: false,
            circuitBroken: true,
            model,
            assistantText: "同一位置连续点击已达上限，已自动熔断防止死循环。",
            steps,
            usage,
            toolEvents,
            error: "REPEATED_CLICK_BLOCKED",
          };
        }
        clickCoords.push({ x: px, y: py });
        const clickOut = await gate.execute(
          { source: "cua:type", command: "mouse-click", x: px, y: py, signal: runSignal },
          runner,
        );
        const cs = formatGateFailure(clickOut.decision, clickOut.result);
        toolEvents.push({ toolName: "mouse-click", args: { x: px, y: py }, isError: !cs.ok });
        if (cs.ok) lastClick = { x: px, y: py };
        if (!cs.ok) failedStatus = cs;
      }

      if (!failedStatus) {
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        const clipOut = await gate.execute(
          { source: "cua:type", command: "clipboard-set", text, signal: runSignal },
          runner,
        );
        const cls = formatGateFailure(clipOut.decision, clipOut.result);
        toolEvents.push({ toolName: "clipboard-set", args: { len: text.length }, isError: !cls.ok });
        if (!cls.ok) failedStatus = cls;
      }

      if (!failedStatus) {
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        const pasteOut = await gate.execute(
          { source: "cua:type", command: "press", key: "ctrl+v", signal: runSignal },
          runner,
        );
        const ps = formatGateFailure(pasteOut.decision, pasteOut.result);
        toolEvents.push({ toolName: "press", args: { key: "ctrl+v" }, isError: !ps.ok });
        if (!ps.ok) failedStatus = ps;
      }

      if (!failedStatus && pressEnter) {
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        const enterOut = await gate.execute(
          { source: "cua:type", command: "press", key: "return", signal: runSignal },
          runner,
        );
        const es = formatGateFailure(enterOut.decision, enterOut.result);
        toolEvents.push({ toolName: "press", args: { key: "return" }, isError: !es.ok });
        if (!es.ok) failedStatus = es;
      }

      const finalStatus = failedStatus ?? { ok: true };
      steps.push({
        step: stepIdx,
        action: "type",
        ...(px !== undefined && py !== undefined ? { x: px, y: py } : {}),
        textPreview: text.slice(0, 20),
        enter: pressEnter,
        ok: finalStatus.ok,
        error: finalStatus.error,
        blocked: finalStatus.blocked,
        aborted: finalStatus.aborted,
        vlmMs,
        actionMs: Date.now() - actT0,
        reason,
        ...vlmMeta,
      });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (finalStatus.aborted) return abortResult();
      if (finalStatus.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${finalStatus.error}`, steps, usage, toolEvents, error: finalStatus.error };
      }
      if (finalStatus.ok) {
        const recStep: CuaMacroStep = {
          action: "type",
          textTemplate: text,
          enter: pressEnter,
        };
        if (px !== undefined && py !== undefined) {
          recStep.rx = Math.max(0, Math.min(1, (px - cachedBounds.x) / Math.max(1, cachedBounds.width - 1)));
          recStep.ry = Math.max(0, Math.min(1, (py - cachedBounds.y) / Math.max(1, cachedBounds.height - 1)));
          recStep.coordSpace = lastCaptureMode;
        }
        recordedMacroSteps.push(recStep);
      } else {
        hadAnyStepError = true;
      }
      consecutiveErrors = finalStatus.ok ? 0 : consecutiveErrors + 1;
      if (consecutiveErrors >= 2) {
        return { ok: false, model, assistantText: `输入失败：${finalStatus.error}`, steps, usage, toolEvents, error: finalStatus.error };
      }
      continue;
    }

    if (action === "key") {
      const key = typeof parsed.key === "string" ? parsed.key.trim() : "";
      if (!key) {
        steps.push({ step: stepIdx, action: "key", ok: false, error: "MISSING_KEY", vlmMs, actionMs: 0 });
        consecutiveErrors += 1;
        if (consecutiveErrors >= 2) {
          return { ok: false, model, assistantText: "缺少按键名称。", steps, usage, toolEvents, error: "MISSING_KEY" };
        }
        continue;
      }
      const execOut = await gate.execute(
        { source: "cua:key", command: "press", key, signal: runSignal },
        runner,
      );
      const status = formatGateFailure(execOut.decision, execOut.result);
      toolEvents.push({ toolName: "press", args: { key }, isError: !status.ok });
      steps.push({ step: stepIdx, action: "key", key, ok: status.ok, error: status.error, blocked: status.blocked, aborted: status.aborted, vlmMs, actionMs: Date.now() - actT0, reason, ...vlmMeta });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (status.aborted) return abortResult();
      if (status.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      if (status.ok) {
        recordedMacroSteps.push({ action: "key", key });
      } else {
        hadAnyStepError = true;
      }
      consecutiveErrors = status.ok ? 0 : consecutiveErrors + 1;
      if (consecutiveErrors >= 2) {
        return { ok: false, model, assistantText: `按键 ${key} 失败：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      continue;
    }

    steps.push({ step: stepIdx, action, ok: false, error: `UNKNOWN_ACTION:${action}`, vlmMs, actionMs: 0 });
    consecutiveErrors += 1;
    if (consecutiveErrors >= 2) {
      return { ok: false, model, assistantText: `未知动作：${action}`, steps, usage, toolEvents, error: `UNKNOWN_ACTION:${action}` };
    }
  }

  return {
    ok: false,
    circuitBroken: true,
    model,
    assistantText: `已达最大步数（${maxSteps}步），已自动停止。`,
    steps,
    usage,
    toolEvents,
    error: "MAX_STEPS_EXCEEDED",
  };
  } finally {
    clearTimeout(deadlineTimer);
  }
}
