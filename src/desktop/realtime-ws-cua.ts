import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import { findSecretOrProtectedViolation } from "../gate/hard-gate.ts";
import type { LlmConfig } from "../harness/llm-config.ts";
import type { CuaLoopResult, CuaLoopUsage, CuaStepRecord, CuaTargetVerification } from "./cua-loop.ts";
import {
  chatTitlesMatch,
  DEFAULT_TARGET_ALIASES_PATH,
  extractRequestedSendTarget,
  loadTargetAliases,
  resolveTargetName,
} from "./target-resolver.ts";
import {
  computeRelativeAnchorFromScreenPoint,
  DEFAULT_INPUT_ANCHORS_PATH,
  getRelativeInputAnchor,
  invalidateInputAnchor,
  QQ_BACKUP_ANCHOR_RY,
  saveRelativeInputAnchor,
  type WindowRect,
} from "./chat-input-anchor.ts";
import { normalizeSpokenIntent } from "./spoken-intent.ts";
import { launchResolvedWindowsTarget, resolveWindowsAppTarget } from "./win-app-launch.ts";
import {
  computeGrayDiff,
  getDefaultWinNativeWorker,
  type PersistentWinNativeWorker,
} from "./win-native-worker.ts";

export type RealtimeVerb =
  | "click"
  | "double_click"
  | "right_click"
  | "scroll"
  | "type"
  | "replace_text"
  | "send_chat"
  | "press"
  | "open_app"
  | "focus_window"
  | "open_url"
  | "copy_active_url"
  | "write_file"
  | "wait"
  | "say"
  | "done"
  | "noop";

export interface ParsedRealtimeAction {
  verb: RealtimeVerb;
  args: Record<string, unknown>;
  raw: string;
}

export interface RealtimeWsCuaOptions {
  llmConfig: LlmConfig;
  signal?: AbortSignal;
  maxSteps?: number;
  maxRunMs?: number;
  minCommitGapMs?: number;
  worker?: PersistentWinNativeWorker;
  allowWindowsDpapiFallback?: boolean;
  aliasStorePath?: string;
  anchorStorePath?: string;
  targetCandidatesOverride?: string[];
}

const DEFAULT_DPAPI_PATH = path.join(
  process.env.LOCALAPPDATA ?? "",
  "MiniSkydive",
  "qwen.dpapi",
);

export const REALTIME_SYSTEM_PROMPT = [
  "You are a fast, precise Windows desktop assistant.",
  "Output EXACTLY ONE executable command per turn (no markdown fences, no prose).",
  "The screenshot is resized to 1280x720 with a 0..1000 normalized grid (X: 0=left..1000=right, Y: 0=top..1000=bottom). Faint cyan grid lines mark every 100 units with edge labels on top and left.",
  "If the previous step clicked the screen, a BRIGHT RED CROSSHAIR marks where the click actually landed; use it to verify accuracy and immediately adjust if it missed.",
  "Commands:",
  "  click X Y [left|right]",
  "  double_click X Y",
  "  right_click X Y",
  "  scroll X Y DY          (DY>0 scroll down, DY<0 scroll up)",
  '  type "text"            (UTF-16 Unicode direct typing; never touches clipboard; \\n uses Shift+Enter)',
  '  replace_text "text"    (Ctrl+A, Backspace, then type; use when an input box already has draft text)',
  "  press ctrl+s           (enter, esc, backspace, tab, ctrl+a, ctrl+c, ctrl+v, ctrl+l, alt+f4, shift+enter)",
  '  open_app "Name"        (e.g. "记事本", "Notepad", "Obsidian", "Chrome")',
  '  focus_window "keyword" (bring an existing open/occluded window to foreground by title substring)',
  '  open_url "https://..."',
  "  copy_active_url        (reads the EXACT URL from the active browser address bar without touching user clipboard)",
  '  write_file "C:\\full\\path.md" "markdown content"',
  "  wait 600",
  '  say "brief status"',
  '  done "brief factual result"',
  "Key rules:",
  "1. Whenever you need the exact URL of a browser video or webpage (to share or save a markdown note), ALWAYS call copy_active_url first (focus the browser first if needed) instead of transcribing digits from pixels.",
  "2. In chat apps (QQ, MUSE, etc.), clicking a sidebar contact only selects the chat. ALWAYS click inside the right-side message input box before typing, and check the chat header matches the requested recipient before clicking Send.",
  "3. If an input box already contains old draft text, click it and use replace_text instead of type.",
  "4. If a target window is occluded or in the background, call focus_window \"keyword\" directly.",
  "5. To save notes/webpages as a local file (.md/.txt), call write_file directly with the exact URL returned by copy_active_url (never invent example.com and never click through File Explorer).",
  "6. Never fabricate completion. Only output done after the screenshot or write_file result confirms the goal.",
  "7. Never output say alone when actions are still needed.",
].join("\n");

export const HTTP_PIXEL_SYSTEM_PROMPT = [
  "You are a fast, precise Windows desktop assistant.",
  "Output 1 to 5 sequential executable commands (one per line; NO markdown fences, NO XML tags, NO prose).",
  "The screenshot is 1280x720 PIXELS (X: 0=left..1280=right, Y: 0=top..720=bottom). Faint cyan grid lines mark every 100 PIXELS with exact pixel labels on top (100..1200) and left (100..700).",
  "Output REAL PIXEL coordinates X in [0..1280], Y in [0..720] directly from the cyan rulers (do NOT normalize to 0..1000).",
  "If the previous step clicked the screen, a BRIGHT RED CROSSHAIR with its (x,y) pixel badge marks where the click actually landed; use it to immediately adjust if it missed.",
  "Commands:",
  "  click X Y [left|right]",
  "  double_click X Y",
  "  right_click X Y",
  "  scroll X Y DY          (DY>0 scroll down, DY<0 scroll up)",
  '  type "text"            (UTF-16 Unicode direct typing; never touches clipboard; \\n uses Shift+Enter)',
  '  replace_text "text"    (Ctrl+A, Backspace, then type; use when an input box already has draft text)',
  '  send_chat "message"    (ATOMIC QQ/chat send: re-verifies foreground HWND/process+header, focuses UIA or relative bottom input anchor, pastes, checks non-empty, presses Enter, checks cleared)',
  "  press ctrl+s           (enter, esc, backspace, tab, ctrl+a, ctrl+c, ctrl+v, ctrl+l, alt+f4, shift+enter)",
  '  open_app "Name"        (e.g. "记事本", "Notepad", "Obsidian", "Chrome")',
  '  focus_window "keyword" (bring an existing open/occluded window to foreground by title substring)',
  '  open_url "https://..."',
  "  copy_active_url        (reads the EXACT URL from the active browser address bar without touching user clipboard)",
  '  write_file "C:\\full\\path.md" "markdown content"',
  "  wait 600",
  '  say "brief status"',
  '  done "brief factual result"',
  "Batching & speed rules:",
  "1. Batch deterministic sequential actions in ONE turn! NEVER insert wait after open_app/click/type/press or at the end of a batch — the engine auto-waits for UI settle.",
  '   - open_app "Notepad"\\ntype "hello"\\npress alt+f4   (STOP right here — NEVER call done in the same turn! Turn 2 sees the real Save dialog.)',
  '   - When a dialog closes and you need to send to QQ/chat: click <不保存 X Y>\\nfocus_window "QQ"\\nsend_chat "<translation>"\\ndone "sent"',
  '   - If focus_window "QQ" already restores QQ (including from tray), NEVER call open_app "QQ".',
  '   - For an already-active chat target: send_chat "<message>"\\ndone "sent"',
  '   - write_file "C:\\path\\note.md" "..."\\ndone "saved"',
  "   Stop a batch BEFORE any popup/dialog/window whose button coordinates are not yet visible.",
  "   NEVER guess or reuse example coordinates — ALWAYS read the exact (X, Y) of the target button from the cyan pixel rulers in the CURRENT screenshot.",
  "2. If 'Visible browser tab' in the prompt already gives you the EXACT url, copy it VERBATIM character-for-character and DO NOT call copy_active_url. Only call copy_active_url if no exact URL was provided.",
  "3. When saving a webpage to a markdown file: use the exact URL from 'Visible browser tab' (or call copy_active_url once), then call write_file directly and done IMMEDIATELY (never rewrite the same file).",
  "4. In chat apps (QQ, MUSE, etc.), ALWAYS prefer send_chat \"<message>\" over manually clicking the input box and guessing coordinates! The engine verifies foreground process+header, relative input anchor, non-empty paste, Enter send, and cleared editor atomically. Only click the sidebar if the 'Target:' hint says active chat does NOT match the recipient. Only click the input box manually if feedback explicitly asks you to recalibrate.",
  "5. Once send_chat succeeds or your NEW message visibly appears in the chat, call done IMMEDIATELY (do NOT keep calling wait).",
  "6. If a target window is occluded or in the background, call focus_window \"keyword\" directly.",
  "7. Never fabricate completion. Never output say alone when actions are still needed.",
].join("\n");

export function isReadOnlyOrNoActionPrompt(prompt: string): boolean {
  return /不要点击|不要打开|只用\s*say|不要操作|仅回复|只回复|看看|查看|检查屏幕|截图看看/i.test(prompt);
}

export function isRealtimeWsLlmConfig(llmConfig: LlmConfig): boolean {
  if (llmConfig.api === "qwen-omni-realtime") return true;
  const url = String(llmConfig.baseUrl ?? "").trim().toLowerCase();
  return url.startsWith("wss://") || url.startsWith("ws://");
}

function parseQuotedToken(
  s: string,
  startPos: number,
  unescapeControls: boolean,
): { value: string; nextPos: number } | null {
  let pos = startPos;
  const n = s.length;
  while (pos < n && /\s/.test(s[pos]!)) pos += 1;
  if (pos >= n) return null;
  if (s[pos] !== '"') {
    let end = pos;
    while (end < n && !/\s/.test(s[end]!)) end += 1;
    return { value: s.slice(pos, end), nextPos: end };
  }
  pos += 1;
  let out = "";
  while (pos < n) {
    const ch = s[pos]!;
    if (ch === "\\" && pos + 1 < n) {
      const nxt = s[pos + 1]!;
      if (unescapeControls && nxt === "n") {
        out += "\n";
        pos += 2;
        continue;
      }
      if (unescapeControls && nxt === "t") {
        out += "\t";
        pos += 2;
        continue;
      }
      if (unescapeControls && nxt === "r") {
        out += "\r";
        pos += 2;
        continue;
      }
      if (nxt === '"' || nxt === "\\") {
        out += nxt;
        pos += 2;
        continue;
      }
      out += `\\${nxt}`;
      pos += 2;
      continue;
    }
    if (ch === '"') {
      return { value: out, nextPos: pos + 1 };
    }
    out += ch;
    pos += 1;
  }
  return { value: out, nextPos: n };
}

const BARE_HOTKEY_RE =
  /^(?:(?:ctrl|alt|shift|win|cmd)\+)+[a-z0-9]+$|^(?:enter|return|esc|escape|backspace|tab|space|delete|home|end|pageup|pagedown|f(?:[1-9]|1[0-2]))$/i;

export function parseRealtimeCommands(
  reply: string,
  maxActions = 6,
): {
  actions: ParsedRealtimeAction[];
  says: string[];
} {
  let text = String(reply ?? "").trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```[a-zA-Z0-9_-]*\s*/, "").replace(/\s*```$/, "").trim();
  }
  const wrapperMatch = /<(target|system)>([\s\S]*?)<\/\1>/i.exec(text);
  if (wrapperMatch?.[2]) {
    text = wrapperMatch[2].trim();
  } else {
    const invokeNoGt = /<[^>]*invoke\s+name="([a-zA-Z_][a-zA-Z0-9_]*)"\s+([^<>]+?)<\/[^>]*>/i.exec(text);
    const invokeMatch = invokeNoGt
      ?? /<[^>]*invoke\s+name="([a-zA-Z_][a-zA-Z0-9_]*)"[^>]*>([\s\S]*?)<\/[^>]*invoke[^>]*>/i.exec(text)
      ?? /<[^>]*invoke\s+name="([a-zA-Z_][a-zA-Z0-9_]*)"[^>]*>([\s\S]*?)<\/[^>]*>/i.exec(text);
    if (invokeMatch?.[1]) {
      const verb = invokeMatch[1].toLowerCase();
      const body = invokeMatch[2] ?? "";
      const namedParams: Record<string, string> = {};
      const posParams: string[] = [];
      const paramRe = /<[^>]*parameter(?:\s+[^>]*?name="([^"]+)")?[^>]*>([\s\S]*?)<\/[^>]*parameter[^>]*>/gi;
      let pm: RegExpExecArray | null;
      while ((pm = paramRe.exec(body)) !== null) {
        const val = (pm[2] ?? "").trim();
        if (pm[1]) {
          namedParams[pm[1].toLowerCase()] = val;
        }
        posParams.push(val);
      }
      if (Object.keys(namedParams).length > 0 || posParams.length > 0) {
        if (verb === "write_file") {
          const p = namedParams.path ?? namedParams.file ?? posParams[0] ?? "";
          const c = namedParams.content ?? namedParams.text ?? posParams[1] ?? "";
          if (p) {
            const unescContent = c.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
            return {
              actions: [{
                verb: "write_file",
                args: { path: p, content: unescContent },
                raw: `write_file "${p}" "${unescContent.slice(0, 80)}"`,
              }],
              says: [],
            };
          }
        } else if (verb === "click" || verb === "double_click" || verb === "right_click") {
          const xs = namedParams.x ?? posParams[0] ?? "";
          const ys = namedParams.y ?? posParams[1] ?? "";
          const btn = (namedParams.button ?? posParams[2] ?? (verb === "right_click" ? "right" : "left")).toLowerCase();
          const xn = Number(xs);
          const yn = Number(ys);
          if (Number.isFinite(xn) && Number.isFinite(yn)) {
            return {
              actions: [{ verb: verb as RealtimeVerb, args: { nx: xn, ny: yn, button: btn }, raw: `${verb} ${xn} ${yn}` }],
              says: [],
            };
          }
        } else if (verb === "scroll") {
          const xn = Number(namedParams.x ?? posParams[0] ?? 640);
          const yn = Number(namedParams.y ?? posParams[1] ?? 360);
          const dy = Number(namedParams.dy ?? namedParams.delta ?? posParams[2] ?? 400);
          if (Number.isFinite(xn) && Number.isFinite(yn) && Number.isFinite(dy)) {
            return { actions: [{ verb: "scroll", args: { nx: xn, ny: yn, dy }, raw: `scroll ${xn} ${yn} ${dy}` }], says: [] };
          }
        } else if (verb === "press") {
          const combo = (namedParams.key ?? namedParams.combo ?? posParams[0] ?? "").trim();
          if (combo) return { actions: [{ verb: "press", args: { combo }, raw: `press ${combo}` }], says: [] };
        } else if (verb === "wait") {
          const msRaw = Number(namedParams.ms ?? namedParams.duration ?? posParams[0] ?? 600);
          const ms = Number.isFinite(msRaw) ? Math.max(100, Math.min(5000, Math.round(msRaw))) : 600;
          return { actions: [{ verb: "wait", args: { ms }, raw: `wait ${ms}` }], says: [] };
        } else if (verb === "copy_active_url" || verb === "noop") {
          return { actions: [{ verb: verb as RealtimeVerb, args: {}, raw: verb }], says: [] };
        } else if (
          verb === "type" ||
          verb === "replace_text" ||
          verb === "send_chat" ||
          verb === "open_app" ||
          verb === "focus_window" ||
          verb === "open_url" ||
          verb === "done" ||
          verb === "say"
        ) {
          const val = namedParams.text ?? namedParams.content ?? namedParams.app ?? namedParams.query ?? namedParams.url ?? namedParams.message ?? posParams[0] ?? "";
          if (verb === "say") {
            return { actions: [], says: [val] };
          }
          if (val) {
            return { actions: [{ verb: verb as RealtimeVerb, args: { text: val }, raw: `${verb} "${val.slice(0, 80)}"` }], says: [] };
          }
        }
      }
      const argsClean = body.replace(/<\/?[^>]+>/g, " ").trim();
      text = `${invokeMatch[1]} ${argsClean}`.trim();
    }
  }
  if (!text) return { actions: [], says: [] };

  const actions: ParsedRealtimeAction[] = [];
  const says: string[] = [];
  let pos = 0;
  const n = text.length;

  while (pos < n && actions.length < maxActions) {
    while (pos < n && (/\s/.test(text[pos]!) || text[pos] === "`")) pos += 1;
    if (pos >= n) break;

    const lineEnd = text.indexOf("\n", pos);
    const fullLine = (lineEnd < 0 ? text.slice(pos) : text.slice(pos, lineEnd)).trim();
    if (BARE_HOTKEY_RE.test(fullLine)) {
      actions.push({ verb: "press", args: { combo: fullLine.toLowerCase() }, raw: `press ${fullLine.toLowerCase()}` });
      pos = lineEnd < 0 ? n : lineEnd + 1;
      continue;
    }

    const m = /^([a-zA-Z_][a-zA-Z0-9_]*)/.exec(text.slice(pos));
    if (!m) {
      pos = lineEnd < 0 ? n : lineEnd + 1;
      continue;
    }
    const verb = m[1]!.toLowerCase();
    const cur = pos + verb.length;

    if (verb === "write_file") {
      // Keep Windows backslashes literal in file paths (\raw must NOT become CR!)
      const p1 = parseQuotedToken(text, cur, false);
      if (!p1) break;
      const p2 = parseQuotedToken(text, p1.nextPos, true);
      if (!p2) break;
      actions.push({
        verb: "write_file",
        args: { path: p1.value, content: p2.value },
        raw: text.slice(pos, p2.nextPos).trim(),
      });
      pos = p2.nextPos;
      continue;
    }

    if (
      verb === "type" ||
      verb === "replace_text" ||
      verb === "send_chat" ||
      verb === "open_app" ||
      verb === "focus_window" ||
      verb === "open_url" ||
      verb === "done" ||
      verb === "say"
    ) {
      const tok = parseQuotedToken(text, cur, verb !== "open_url");
      const val = tok ? tok.value : "";
      const end = tok ? tok.nextPos : cur;
      if (verb === "say") {
        says.push(val);
        pos = end;
        continue;
      }
      actions.push({
        verb: verb as RealtimeVerb,
        args: { text: val },
        raw: text.slice(pos, end).trim(),
      });
      pos = end;
      if (verb === "done" || verb === "noop") break;
      continue;
    }

    if (verb === "copy_active_url" || verb === "noop") {
      actions.push({ verb: verb as RealtimeVerb, args: {}, raw: verb });
      pos = cur;
      if (verb === "noop") break;
      continue;
    }

    const nl = text.indexOf("\n", cur);
    const rest = (nl < 0 ? text.slice(cur) : text.slice(cur, nl)).trim();
    const rawLine = `${verb}${rest ? ` ${rest}` : ""}`;
    const parts = rest ? rest.split(/\s+/) : [];

    if (verb === "click" || verb === "double_click" || verb === "right_click") {
      if (parts.length >= 2) {
        const nx = Math.round(Number(parts[0]));
        const ny = Math.round(Number(parts[1]));
        if (Number.isFinite(nx) && Number.isFinite(ny)) {
          const btn =
            parts[2]?.toLowerCase() === "right" || verb === "right_click"
              ? "right"
              : parts[2]?.toLowerCase() === "middle"
                ? "middle"
                : "left";
          actions.push({ verb: verb as RealtimeVerb, args: { nx, ny, button: btn }, raw: rawLine });
        }
      }
    } else if (verb === "scroll" && parts.length >= 3) {
      const nx = Math.round(Number(parts[0]));
      const ny = Math.round(Number(parts[1]));
      const dy = Math.round(Number(parts[2]));
      if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(dy)) {
        actions.push({ verb: "scroll", args: { nx, ny, dy }, raw: rawLine });
      }
    } else if (verb === "press" && parts[0]) {
      actions.push({ verb: "press", args: { combo: parts[0] }, raw: rawLine });
    } else if (verb === "wait") {
      const msRaw = Number(parts[0]);
      const ms = Number.isFinite(msRaw) ? Math.max(100, Math.min(5000, Math.round(msRaw))) : 600;
      actions.push({ verb: "wait", args: { ms }, raw: `wait ${ms}` });
    }

    pos = nl < 0 ? n : nl + 1;
  }

  return { actions, says };
}

export function parseRealtimeCommand(reply: string): {
  action: ParsedRealtimeAction | null;
  says: string[];
} {
  const { actions, says } = parseRealtimeCommands(reply, 1);
  return { action: actions[0] ?? null, says };
}

function sleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(t);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function openExternalUrl(rawUrl: string): Promise<{ ok: boolean; error?: string }> {
  let url = rawUrl.trim();
  if (!url) return Promise.resolve({ ok: false, error: "EMPTY_URL" });
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  return new Promise((resolve) => {
    const child = spawn("cmd.exe", ["/c", "start", "", url], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", (err) => resolve({ ok: false, error: err.message }));
    child.once("spawn", () => {
      child.unref();
      resolve({ ok: true });
    });
  });
}

function extractWsError(ev: Record<string, unknown>): string | null {
  if (ev.type === "error") {
    const errObj = ev.error as Record<string, unknown> | undefined;
    const code = String(errObj?.code ?? "unknown");
    const msg = typeof errObj?.message === "string" ? errObj.message.trim() : "";
    return msg ? `WS_ERROR_${code}: ${msg}` : `WS_ERROR_${code}`;
  }
  if (!ev.type && typeof ev.code === "string" && ev.code.trim()) {
    const code = ev.code.trim();
    const msg = typeof ev.message === "string" ? ev.message.trim() : "";
    return msg ? `WS_ERROR_${code}: ${msg}` : `WS_ERROR_${code}`;
  }
  return null;
}

export async function runRealtimeWsCuaLoop(
  prompt: string,
  options: RealtimeWsCuaOptions,
): Promise<CuaLoopResult> {
  const { llmConfig, signal } = options;
  const maxSteps = Math.max(1, options.maxSteps ?? 16);
  const maxRunMs = Math.max(5_000, options.maxRunMs ?? 75_000);
  const minCommitGapMs = Math.max(0, options.minCommitGapMs ?? 950);
  const worker = options.worker ?? getDefaultWinNativeWorker();
  const model = llmConfig.visionModel || llmConfig.model;
  const steps: CuaStepRecord[] = [];
  const toolEvents: Array<{ toolName: string; args: Record<string, unknown>; isError: boolean }> = [];
  const usage: CuaLoopUsage = { input: 0, output: 0, total: 0 };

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
  const rtAliasPath = options.aliasStorePath ?? DEFAULT_TARGET_ALIASES_PATH;
  const rtIntent = normalizeSpokenIntent(prompt, {
    aliasStorePath: rtAliasPath,
    ...(options.targetCandidatesOverride ? { candidates: options.targetCandidatesOverride } : {}),
    autoLearnCorrections: true,
  });
  prompt = rtIntent.normalizedPrompt;
  const rtPostViolation = findSecretOrProtectedViolation(prompt);
  if (rtPostViolation) {
    return {
      ok: false,
      blocked: true,
      model,
      assistantText: "操作已被权限闸门拦截（含受保护路径或密钥字面量）。",
      steps,
      usage,
      toolEvents,
      error: rtPostViolation,
    };
  }
  if (signal?.aborted) {
    return {
      ok: false,
      aborted: true,
      model,
      assistantText: "已中止操作。",
      steps,
      usage,
      toolEvents,
      error: "ABORTED",
    };
  }

  let apiKey = (llmConfig.apiKey ?? "").trim();
  if (!apiKey && options.allowWindowsDpapiFallback && process.platform === "win32") {
    apiKey = (await worker.unlockDpapiFile(DEFAULT_DPAPI_PATH)).trim();
  }
  if (!apiKey) {
    return {
      ok: false,
      model,
      assistantText: "未配置 Realtime 视觉模型 API Key。",
      steps,
      usage,
      toolEvents,
      error: "API_KEY_MISSING",
    };
  }

  const baseWs = (llmConfig.baseUrl || "wss://dashscope.aliyuncs.com/api-ws/v1/realtime").replace(/\/+$/, "");
  const wsUrl = baseWs.includes("?") ? baseWs : `${baseWs}?model=${encodeURIComponent(model)}`;

  const startedAt = Date.now();
  const isTimedOut = () => Date.now() - startedAt >= maxRunMs;

  let ws: WebSocket | null = null;
  const eventQueue: Array<Record<string, unknown>> = [];
  let waitResolve: ((ev: Record<string, unknown>) => void) | null = null;
  let waitReject: ((err: Error) => void) | null = null;
  let closedErr: Error | null = null;

  const pushEvent = (ev: Record<string, unknown>) => {
    if (waitResolve) {
      const r = waitResolve;
      waitResolve = null;
      waitReject = null;
      r(ev);
    } else {
      eventQueue.push(ev);
    }
  };
  const failAll = (err: Error) => {
    closedErr = err;
    if (waitReject) {
      const rej = waitReject;
      waitResolve = null;
      waitReject = null;
      rej(err);
    }
  };

  const onAbort = () => {
    failAll(new Error("ABORTED"));
    try {
      ws?.close();
    } catch {
      // ignore
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const recv = (timeoutMs = 25_000): Promise<Record<string, unknown>> => {
    if (eventQueue.length > 0) {
      return Promise.resolve(eventQueue.shift()!);
    }
    if (closedErr) return Promise.reject(closedErr);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (waitReject === wrappedReject) {
          waitResolve = null;
          waitReject = null;
          reject(new Error("WS_RECV_TIMEOUT"));
        }
      }, timeoutMs);
      const wrappedResolve = (ev: Record<string, unknown>) => {
        clearTimeout(timer);
        resolve(ev);
      };
      const wrappedReject = (err: Error) => {
        clearTimeout(timer);
        reject(err);
      };
      waitResolve = wrappedResolve;
      waitReject = wrappedReject;
    });
  };

  const sendJson = (payload: Record<string, unknown>) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error("WS_NOT_OPEN");
    }
    ws.send(JSON.stringify(payload));
  };

  try {
    await new Promise<void>((resolve, reject) => {
      const sock = new WebSocket(wsUrl, {
        headers: { Authorization: `Bearer ${apiKey}` },
        handshakeTimeout: 10_000,
      });
      ws = sock;
      sock.once("open", () => resolve());
      sock.once("error", (err) => {
        failAll(err instanceof Error ? err : new Error(String(err)));
        reject(err);
      });
      sock.on("message", (raw) => {
        try {
          const ev = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
          pushEvent(ev);
        } catch {
          // ignore malformed frame
        }
      });
      sock.on("close", () => failAll(new Error("WS_CLOSED")));
    });

    const created = await recv();
    const createdErr = extractWsError(created);
    if (createdErr) {
      throw new Error(createdErr);
    }
    if (created.type !== "session.created") {
      throw new Error(`EXPECTED_SESSION_CREATED_GOT_${String(created.type)}`);
    }

    sendJson({
      type: "session.update",
      session: {
        modalities: ["text"],
        input_audio_format: "pcm",
        turn_detection: null,
        instructions: REALTIME_SYSTEM_PROMPT,
      },
    });
    let updated: Record<string, unknown> | null = null;
    let lastHandshakeType: unknown = undefined;
    for (let i = 0; i < 5; i += 1) {
      const ev = await recv();
      lastHandshakeType = ev.type;
      const hsErr = extractWsError(ev);
      if (hsErr) {
        throw new Error(hsErr);
      }
      if (ev.type === "session.updated") {
        updated = ev;
        break;
      }
    }
    if (!updated) {
      throw new Error(`EXPECTED_SESSION_UPDATED_GOT_${String(lastHandshakeType)}`);
    }

    let lastClickNorm: { nx: number; ny: number } | null = null;
    let lastClickFgTitle = "";
    let sameClickStreak = 0;
    let prevGrayB64: string | undefined;
    let lastImageAt = 0;
    let lastActionDesc = "";
    let feedbackLine = "";
    let noProgressStreak = 0;
    let executedCmdCount = 0;
    let zeroActionDoneRejects = 0;
    const recentCmds: string[] = [];

    for (let stepIdx = 1; stepIdx <= maxSteps; stepIdx += 1) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, model, assistantText: "已中止操作。", steps, usage, toolEvents, error: "ABORTED" };
      }
      if (isTimedOut()) {
        return { ok: false, circuitBroken: true, model, assistantText: "操作已达耗时上限。", steps, usage, toolEvents, error: "MAX_RUN_MS_EXCEEDED" };
      }

      const gap = minCommitGapMs - (Date.now() - lastImageAt);
      if (gap > 0) {
        const okSleep = await sleep(gap, signal);
        if (!okSleep) {
          return { ok: false, aborted: true, model, assistantText: "已中止操作。", steps, usage, toolEvents, error: "ABORTED" };
        }
      }

      const cap = await worker.capture({
        maxWidth: 1280,
        quality: 82,
        maxBytes: 185_000,
        grid: true,
        crosshair: lastClickNorm,
        signal,
      });
      if (!cap.ok || !cap.jpegBase64) {
        return {
          ok: false,
          model,
          assistantText: "截图失败，无法继续看屏操作。",
          steps,
          usage,
          toolEvents,
          error: cap.error ?? "CAPTURE_FAILED",
        };
      }

      const fdiff = computeGrayDiff(prevGrayB64, cap.grayBase64);
      prevGrayB64 = cap.grayBase64;
      const fgTitle = cap.foreground?.title ?? "";

      // DashScope Realtime requires an audio buffer before committing manual image frames.
      sendJson({ type: "input_audio_buffer.append", audio: Buffer.alloc(16000).toString("base64") });
      sendJson({ type: "input_image_buffer.append", image: cap.jpegBase64 });
      lastImageAt = Date.now();
      sendJson({ type: "input_audio_buffer.commit" });

      let promptText =
        stepIdx === 1
          ? `User request: ${prompt}\nActive window: "${fgTitle}"`
          : `User request: ${prompt}\nPrevious action: ${lastActionDesc}\nActive window: "${fgTitle}" (screen_diff=${fdiff.toFixed(4)})`;
      if (feedbackLine) {
        promptText += `\n[Feedback] ${feedbackLine}`;
        feedbackLine = "";
      }

      sendJson({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: promptText }],
        },
      });
      sendJson({ type: "response.create", response: { modalities: ["text"] } });

      const vlmT0 = Date.now();
      let reply = "";
      let stepUsage: Record<string, unknown> = {};
      while (true) {
        const ev = await recv();
        const kind = String(ev.type ?? "");
        const stepErr = extractWsError(ev);
        if (stepErr) {
          throw new Error(stepErr);
        }
        if (kind === "response.text.delta" || kind === "response.output_text.delta") {
          reply += String(ev.delta ?? "");
        } else if (kind === "response.done") {
          const resp = (ev.response ?? {}) as Record<string, unknown>;
          if (resp.usage && typeof resp.usage === "object") {
            stepUsage = resp.usage as Record<string, unknown>;
          }
          break;
        }
      }
      const vlmMs = Date.now() - vlmT0;

      const uIn = Number(stepUsage.input_tokens ?? 0);
      const uOut = Number(stepUsage.output_tokens ?? 0);
      const uTot = Number(stepUsage.total_tokens ?? uIn + uOut);
      if (Number.isFinite(uIn)) usage.input += uIn;
      if (Number.isFinite(uOut)) usage.output += uOut;
      if (Number.isFinite(uTot)) usage.total += uTot;

      const { action, says } = parseRealtimeCommand(reply);
      if (!action) {
        noProgressStreak += 1;
        steps.push({
          step: stepIdx,
          action: says.length > 0 ? "say_only" : "unparsed",
          ok: false,
          error: says.length > 0 ? "SAY_WITHOUT_ACTION" : "UNPARSED_REPLY",
          vlmMs,
          actionMs: 0,
          reason: reply.slice(0, 160),
        });
        if (noProgressStreak >= 4) {
          return {
            ok: false,
            circuitBroken: true,
            model,
            assistantText: "连续未执行有效动作，已自动停止。",
            steps,
            usage,
            toolEvents,
            error: "NO_PROGRESS_CIRCUIT_BREAK",
          };
        }
        lastActionDesc = "say only (no action executed)";
        feedbackLine = says.length > 0
          ? "You only sent text without executing any action. Execute the next concrete action now or call done only if the goal is already complete."
          : "Output exactly one valid command line.";
        continue;
      }

      if (action.verb === "done" || action.verb === "noop") {
        const summary = String(action.args.text ?? "completed").trim() || "completed";
        if (executedCmdCount === 0 && !isReadOnlyOrNoActionPrompt(prompt)) {
          zeroActionDoneRejects += 1;
          noProgressStreak += 1;
          steps.push({
            step: stepIdx,
            action: "done_rejected",
            ok: false,
            error: "ZERO_ACTION_DONE_REJECTED",
            vlmMs,
            actionMs: 0,
            reason: summary,
          });
          if (zeroActionDoneRejects >= 2 || noProgressStreak >= 4) {
            return {
              ok: false,
              circuitBroken: true,
              model,
              assistantText: "未执行任何有效操作即声明完成，任务未实际完成。",
              steps,
              usage,
              toolEvents,
              error: "ZERO_ACTION_INCOMPLETE",
            };
          }
          lastActionDesc = "done rejected (cmd_count=0)";
          feedbackLine =
            "You called done with cmd_count=0 without executing any action, and the task is not complete yet. Execute the required desktop/file action first; only call done after verifying completion.";
          continue;
        }
        steps.push({
          step: stepIdx,
          action: action.verb,
          ok: true,
          vlmMs,
          actionMs: 0,
          reason: summary,
        });
        return {
          ok: true,
          model,
          assistantText: summary,
          steps,
          usage,
          toolEvents,
        };
      }

      const actT0 = Date.now();
      let execOk = true;
      let execErr: string | undefined;
      let blocked = false;
      const v = action.verb;

      if (v === "click" || v === "double_click" || v === "right_click") {
        const nx = Number(action.args.nx);
        const ny = Number(action.args.ny);
        const btn = (action.args.button as "left" | "right" | "middle") ?? "left";
        const r =
          v === "double_click"
            ? await worker.doubleClick(nx, ny, signal)
            : v === "right_click"
              ? await worker.rightClick(nx, ny, signal)
              : await worker.click(nx, ny, btn, signal);
        execOk = r.ok;
        execErr = r.error;
        toolEvents.push({ toolName: v, args: { nx, ny, button: btn }, isError: !execOk });

        // Video-immune same-click streak guard (independent of frame_diff!)
        const sameZone =
          lastClickNorm !== null &&
          Math.abs(nx - lastClickNorm.nx) <= 25 &&
          Math.abs(ny - lastClickNorm.ny) <= 25 &&
          fgTitle === lastClickFgTitle;
        if (sameZone && v === "click") {
          sameClickStreak += 1;
        } else {
          sameClickStreak = 1;
        }
        lastClickNorm = { nx: Math.max(0, Math.min(1000, nx)), ny: Math.max(0, Math.min(1000, ny)) };
        lastClickFgTitle = r.foreground?.title ?? fgTitle;

        if (sameClickStreak >= 2) {
          feedbackLine = `You clicked near (${nx},${ny}) ${sameClickStreak} times and the active window did not change. Stop clicking that icon! If you are trying to share a browser video or webpage, call copy_active_url to copy the exact URL directly, then focus_window on the target app and type it.`;
        }
      } else if (v === "scroll") {
        const nx = Number(action.args.nx);
        const ny = Number(action.args.ny);
        const dy = Number(action.args.dy);
        const r = await worker.scroll(nx, ny, dy, signal);
        execOk = r.ok;
        execErr = r.error;
        toolEvents.push({ toolName: "scroll", args: { nx, ny, dy }, isError: !execOk });
      } else if (v === "type") {
        const txt = String(action.args.text ?? "");
        const r = await worker.type(txt, signal);
        execOk = r.ok;
        execErr = r.error;
        toolEvents.push({ toolName: "type", args: { len: txt.length }, isError: !execOk });
      } else if (v === "replace_text") {
        const txt = String(action.args.text ?? "");
        const r = await worker.replaceText(txt, signal);
        execOk = r.ok;
        execErr = r.error;
        toolEvents.push({ toolName: "replace_text", args: { len: txt.length }, isError: !execOk });
      } else if (v === "press") {
        const combo = String(action.args.combo ?? "");
        const r = await worker.press(combo, signal);
        execOk = r.ok;
        execErr = r.error;
        toolEvents.push({ toolName: "press", args: { key: combo }, isError: !execOk });
      } else if (v === "focus_window") {
        const q = String(action.args.text ?? "");
        const r = await worker.focusWindow(q, signal);
        execOk = r.ok;
        execErr = r.error;
        lastClickNorm = null;
        sameClickStreak = 0;
        lastActionDesc = r.ok ? `focus_window "${q}" -> "${r.title}"` : `focus_window "${q}" failed (${r.error})`;
        toolEvents.push({ toolName: "focus_window", args: { query: q }, isError: !execOk });
      } else if (v === "copy_active_url") {
        const r = await worker.copyActiveUrl(signal);
        execOk = r.ok && Boolean(r.url);
        execErr = r.error;
        sameClickStreak = 0;
        if (execOk && r.url) {
          lastActionDesc = `copy_active_url -> "${r.url}" (title: "${r.title ?? ""}")`;
          feedbackLine = `Exact browser URL copied (100% accurate): ${r.url} (page title: "${r.title ?? ""}"). Use this EXACT URL string verbatim without changing a single character.`;
        } else {
          lastActionDesc = `copy_active_url failed (${r.error ?? "empty"})`;
          feedbackLine = "copy_active_url did not capture a URL. Focus the browser window first, then call copy_active_url again.";
        }
        toolEvents.push({ toolName: "copy_active_url", args: { url: r.url ?? "" }, isError: !execOk });
      } else if (v === "open_app") {
        const appName = String(action.args.text ?? "");
        const resolved = await resolveWindowsAppTarget(appName);
        if (resolved.blocked) {
          execOk = false;
          blocked = true;
          execErr = resolved.reason ?? "BLOCKED_TARGET";
        } else if (!resolved.ok || !resolved.target) {
          execOk = false;
          execErr = resolved.reason ?? "APP_NOT_FOUND";
        } else {
          try {
            await launchResolvedWindowsTarget(resolved.target);
            await sleep(450, signal);
          } catch (err) {
            execOk = false;
            execErr = err instanceof Error ? err.message : String(err);
          }
        }
        lastClickNorm = null;
        sameClickStreak = 0;
        toolEvents.push({ toolName: "open_app", args: { app: appName }, isError: !execOk });
      } else if (v === "open_url") {
        const url = String(action.args.text ?? "");
        const r = await openExternalUrl(url);
        execOk = r.ok;
        execErr = r.error;
        lastClickNorm = null;
        sameClickStreak = 0;
        await sleep(500, signal);
        toolEvents.push({ toolName: "open_url", args: { url }, isError: !execOk });
      } else if (v === "write_file") {
        const targetPath = String(action.args.path ?? "").trim();
        const content = String(action.args.content ?? "");
        const redline = findSecretOrProtectedViolation(targetPath);
        if (redline) {
          execOk = false;
          blocked = true;
          execErr = redline;
        } else if (!targetPath) {
          execOk = false;
          execErr = "EMPTY_PATH";
        } else {
          try {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, content, "utf8");
            const sz = fs.statSync(targetPath).size;
            execOk = sz > 0;
            if (execOk) {
              feedbackLine = `write_file succeeded: ${targetPath} (${sz} bytes verified on disk).`;
            } else {
              execErr = "EMPTY_FILE_WRITTEN";
            }
          } catch (err) {
            execOk = false;
            execErr = err instanceof Error ? err.message : String(err);
          }
        }
        lastClickNorm = null;
        sameClickStreak = 0;
        toolEvents.push({ toolName: "write_file", args: { path: targetPath, len: content.length }, isError: !execOk });
      } else if (v === "wait") {
        const ms = Number(action.args.ms ?? 600);
        await sleep(ms, signal);
        toolEvents.push({ toolName: "wait", args: { ms }, isError: false });
      }

      if (v !== "wait" && execOk) {
        executedCmdCount += 1;
      }

      const actionMs = Date.now() - actT0;
      steps.push({
        step: stepIdx,
        action: v,
        ...(typeof action.args.nx === "number" ? { x: action.args.nx } : {}),
        ...(typeof action.args.ny === "number" ? { y: action.args.ny } : {}),
        ...(v === "open_app" || v === "focus_window" ? { app: String(action.args.text ?? "") } : {}),
        ...(v === "press" ? { key: String(action.args.combo ?? "") } : {}),
        ...(v === "type" || v === "replace_text" ? { textPreview: String(action.args.text ?? "").slice(0, 60) } : {}),
        ok: execOk,
        ...(execErr ? { error: execErr } : {}),
        ...(blocked ? { blocked: true } : {}),
        vlmMs,
        actionMs,
        reason: action.raw.slice(0, 180),
      });

      if (v !== "focus_window" && v !== "copy_active_url") {
        lastActionDesc = action.raw.slice(0, 220);
      }
      if (!execOk && !feedbackLine) {
        feedbackLine = `Previous action failed (${execErr ?? "error"}). Adjust approach.`;
      }

      const sig = action.raw.trim().toLowerCase();
      const isWait = v === "wait";
      const sameAsPrev = recentCmds.length >= 1 && recentCmds[recentCmds.length - 1] === sig;
      const twoStepCycle =
        recentCmds.length >= 3 &&
        recentCmds[recentCmds.length - 1] !== sig &&
        recentCmds[recentCmds.length - 2] === sig &&
        recentCmds[recentCmds.length - 3] === recentCmds[recentCmds.length - 1];
      recentCmds.push(sig);
      if (recentCmds.length > 8) recentCmds.shift();

      const stalled =
        (isWait && sameAsPrev) ||
        sameClickStreak >= 3 ||
        (sameAsPrev && fdiff < 0.004 && v !== "copy_active_url" && v !== "write_file") ||
        twoStepCycle ||
        !execOk;

      if (stalled) {
        noProgressStreak += 1;
        if (noProgressStreak >= 4) {
          return {
            ok: false,
            circuitBroken: true,
            model,
            assistantText: "检测到重复无进展动作，已自动停止。",
            steps,
            usage,
            toolEvents,
            error: "NO_PROGRESS_CIRCUIT_BREAK",
          };
        }
        if (!feedbackLine) {
          if (isWait) {
            feedbackLine = "Do not repeat wait; take the next concrete action or call done if finished.";
          } else if (twoStepCycle) {
            feedbackLine = "You are repeating a 2-step cycle. Stop and pick a different action, use focus_window, or call copy_active_url.";
          } else {
            feedbackLine = "Previous action produced no visual change. Check the red crosshair and adjust coordinates or window focus.";
          }
        }
      } else {
        noProgressStreak = 0;
      }

      await sleep(120, signal);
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
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (signal?.aborted || msg === "ABORTED") {
      return { ok: false, aborted: true, model, assistantText: "已中止操作。", steps, usage, toolEvents, error: "ABORTED" };
    }
    return { ok: false, model, assistantText: `实时控屏连接异常：${msg}`, steps, usage, toolEvents, error: msg };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      ws?.close();
    } catch {
      // ignore
    }
  }
}

interface HttpHistoryTurn {
  user: string;
  assistant: string;
}

function isTruncatedGridFinishReason(reason?: string): boolean {
  if (!reason) return false;
  const norm = reason.trim().toLowerCase();
  return norm === "length" || norm === "max_tokens";
}

const unsupportedThinkingModels = new Set<string>();

async function callHttpGridModel(
  llmConfig: LlmConfig,
  history: HttpHistoryTurn[],
  currentUserText: string,
  jpegBase64: string,
  signal?: AbortSignal,
  timeoutMs = 25_000,
  maxTokens = 4096,
): Promise<{
  content: string;
  input: number;
  output: number;
  total: number;
  reasoningTokens?: number;
  finishReason?: string;
}> {
  const base = (llmConfig.baseUrl ?? "").replace(/\/+$/, "");
  const model = llmConfig.visionModel || llmConfig.model;
  const apiKey = llmConfig.apiKey || "local-no-key";
  const timeoutSig = AbortSignal.timeout(Math.max(1000, timeoutMs));
  const fetchSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
  const trimmedHistory = history.slice(-4);

  let res: Response;
  if (llmConfig.api === "anthropic-messages") {
    const apiBase = /\/v1$/i.test(base) ? base : `${base}/v1`;
    const messages: Array<Record<string, unknown>> = [];
    for (const h of trimmedHistory) {
      messages.push({ role: "user", content: [{ type: "text", text: h.user }] });
      messages.push({ role: "assistant", content: [{ type: "text", text: h.assistant }] });
    }
    messages.push({
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpegBase64 } },
        { type: "text", text: currentUserText },
      ],
    });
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
        system: HTTP_PIXEL_SYSTEM_PROMPT,
        max_tokens: maxTokens,
        temperature: 0.1,
        messages,
      }),
    });
  } else if (llmConfig.api === "google-generative-ai") {
    const contents: Array<Record<string, unknown>> = [];
    for (const h of trimmedHistory) {
      contents.push({ role: "user", parts: [{ text: h.user }] });
      contents.push({ role: "model", parts: [{ text: h.assistant }] });
    }
    contents.push({
      role: "user",
      parts: [
        { text: currentUserText },
        { inlineData: { mimeType: "image/jpeg", data: jpegBase64 } },
      ],
    });
    res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      signal: fetchSig,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: HTTP_PIXEL_SYSTEM_PROMPT }] },
        contents,
        generationConfig: { temperature: 0.1, maxOutputTokens: maxTokens },
      }),
    });
  } else {
    const messages: Array<Record<string, unknown>> = [
      { role: "system", content: HTTP_PIXEL_SYSTEM_PROMPT },
    ];
    for (const h of trimmedHistory) {
      messages.push({ role: "user", content: h.user });
      messages.push({ role: "assistant", content: h.assistant });
    }
    messages.push({
      role: "user",
      content: [
        { type: "text", text: currentUserText },
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
      ],
    });
    const modelKey = `${base}::${model}`;
    const sendThinkingOff = llmConfig.thinkingLevel === "off" && !unsupportedThinkingModels.has(modelKey);
    const makeBody = (withThinkingOff: boolean) =>
      JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: maxTokens,
        ...(withThinkingOff ? { thinking: { type: "disabled" } } : {}),
        messages,
      });
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: fetchSig,
      body: makeBody(sendThinkingOff),
    });
    if (!res.ok && res.status === 400 && sendThinkingOff) {
      const errText = await res.text().catch(() => "");
      if (/thinking|unknown|unsupported|unrecognized|extra/i.test(errText)) {
        unsupportedThinkingModels.add(modelKey);
        res = await fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          signal: fetchSig,
          body: makeBody(false),
        });
      } else {
        throw new Error(`HTTP_GRID_400:${errText.slice(0, 140)}`);
      }
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP_GRID_${res.status}:${errText.slice(0, 140)}`);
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
    return { content, input, output, total: input + output, ...(finishReason ? { finishReason } : {}) };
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
    const cand = data.candidates?.[0];
    const content = (cand?.content?.parts ?? []).map((p) => String(p?.text ?? "")).join("");
    const finishReason = typeof cand?.finishReason === "string" ? cand.finishReason : undefined;
    const input = Number(data.usageMetadata?.promptTokenCount ?? 0);
    const output = Number(data.usageMetadata?.candidatesTokenCount ?? 0);
    const total = Number(data.usageMetadata?.totalTokenCount ?? input + output);
    return { content, input, output, total, ...(finishReason ? { finishReason } : {}) };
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
  const input = Number(data.usage?.prompt_tokens ?? 0);
  const output = Number(data.usage?.completion_tokens ?? 0);
  const total = Number(data.usage?.total_tokens ?? input + output);
  const rtRaw = Number(data.usage?.completion_tokens_details?.reasoning_tokens);
  const reasoningTokens = Number.isFinite(rtRaw) && rtRaw >= 0 ? rtRaw : undefined;
  return {
    content,
    input,
    output,
    total,
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(finishReason ? { finishReason } : {}),
  };
}

export async function runFastGridCuaLoop(
  prompt: string,
  options: RealtimeWsCuaOptions,
): Promise<CuaLoopResult> {
  if (isRealtimeWsLlmConfig(options.llmConfig)) {
    return runRealtimeWsCuaLoop(prompt, options);
  }

  const { llmConfig, signal } = options;
  const maxSteps = Math.max(1, options.maxSteps ?? 14);
  const maxRunMs = Math.max(5_000, options.maxRunMs ?? 75_000);
  const worker = options.worker ?? getDefaultWinNativeWorker();
  const model = llmConfig.visionModel || llmConfig.model;
  const steps: CuaStepRecord[] = [];
  const toolEvents: Array<{ toolName: string; args: Record<string, unknown>; isError: boolean }> = [];
  const usage: CuaLoopUsage = { input: 0, output: 0, total: 0 };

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
  const rtAliasPath = options.aliasStorePath ?? DEFAULT_TARGET_ALIASES_PATH;
  const rtIntent = normalizeSpokenIntent(prompt, {
    aliasStorePath: rtAliasPath,
    ...(options.targetCandidatesOverride ? { candidates: options.targetCandidatesOverride } : {}),
    autoLearnCorrections: true,
  });
  prompt = rtIntent.normalizedPrompt;
  const rtPostViolation = findSecretOrProtectedViolation(prompt);
  if (rtPostViolation) {
    return {
      ok: false,
      blocked: true,
      model,
      assistantText: "操作已被权限闸门拦截（含受保护路径或密钥字面量）。",
      steps,
      usage,
      toolEvents,
      error: rtPostViolation,
    };
  }
  if (signal?.aborted) {
    return {
      ok: false,
      aborted: true,
      model,
      assistantText: "已中止操作。",
      steps,
      usage,
      toolEvents,
      error: "ABORTED",
    };
  }

  const startedAt = Date.now();
  const remainingMs = () => Math.max(0, maxRunMs - (Date.now() - startedAt));
  const history: HttpHistoryTurn[] = [];
  const aliasPath = options.aliasStorePath ?? DEFAULT_TARGET_ALIASES_PATH;
  const anchorPath = options.anchorStorePath ?? DEFAULT_INPUT_ANCHORS_PATH;
  const spokenIntent = normalizeSpokenIntent(prompt, {
    aliasStorePath: aliasPath,
    ...(options.targetCandidatesOverride ? { candidates: options.targetCandidatesOverride } : {}),
    autoLearnCorrections: true,
  });
  const effectivePrompt = spokenIntent.normalizedPrompt;
  const postViolation = findSecretOrProtectedViolation(effectivePrompt);
  if (postViolation) {
    return {
      ok: false,
      blocked: true,
      model,
      assistantText: "操作已被权限闸门拦截（含受保护路径或密钥字面量）。",
      steps,
      usage,
      toolEvents,
      error: postViolation,
    };
  }
  prompt = effectivePrompt;
  const isSendMessageTask = /发给|发送到|分享给|发到|发消息/i.test(prompt);
  const isWriteFileTask = /markdown|\.md|知识库|保存.*文件/i.test(prompt);
  const needsBrowserUrlSensor = /网页|链接|视频|抖音|github|标签页|知识库|浏览器/i.test(prompt);
  const requestedSend = isSendMessageTask ? extractRequestedSendTarget(prompt) : null;
  const aliasStore = isSendMessageTask ? loadTargetAliases(aliasPath) : undefined;
  let resolvedCanonical: string | undefined;
  let verifiedTargetHint = "";
  let targetVerification: CuaTargetVerification | undefined = requestedSend
    ? { rawTarget: requestedSend.rawTarget, status: "pending", verified: false }
    : undefined;
  let targetMismatchCount = 0;
  let visibleBrowserHint = "";
  let shouldRefreshBrowserHint = needsBrowserUrlSensor;
  let lastClickPx: { nx: number; ny: number } | null = null;
  let lastClickFgTitle = "";
  let sameClickStreak = 0;
  let prevGrayB64: string | undefined;
  let lastActionDesc = "";
  let feedbackLine = "";
  let noProgressStreak = 0;
  let executedCmdCount = 0;
  let zeroActionDoneRejects = 0;
  let prematureSendDoneRejects = 0;
  let hasTypedInTargetChat = false;
  let hasDispatchedSend = false;
  let lastSentChatText: string | null = null;
  let anchorNeedsVlmCalibration = false;
  let vlmCalibratedAnchor: { rx: number; ry: number } | null = null;
  let lastKnownChatRect: WindowRect | null = null;
  let consecutiveWaits = 0;
  let consecutiveScrolls = 0;
  let consecutiveVlmErrs = 0;
  const recentCmds: string[] = [];

  if (isSendMessageTask && requestedSend) {
    const initCtx =
      typeof worker.getActiveChatContext === "function"
        ? await worker.getActiveChatContext(signal, requestedSend.app, false).catch(() => null)
        : null;
    if (initCtx?.activeChatTitle === "__LOGIN_REQUIRED__") {
      targetVerification = {
        rawTarget: requestedSend.rawTarget,
        status: "login_required",
        activeChatTitle: "__LOGIN_REQUIRED__",
        verified: false,
        reason: "CHAT_APP_LOGIN_REQUIRED",
      };
      return {
        ok: false,
        model,
        assistantText: "目标聊天应用未登录（停在登录选择页），已安全停止且未发送任何消息。",
        steps,
        usage,
        toolEvents,
        targetVerification,
        error: "CHAT_APP_LOGIN_REQUIRED",
      };
    }
    const candidates =
      options.targetCandidatesOverride && options.targetCandidatesOverride.length > 0
        ? options.targetCandidatesOverride
        : Array.isArray(initCtx?.candidates)
          ? initCtx.candidates
          : [];
    if (candidates.length > 0) {
      const rr = resolveTargetName(requestedSend.rawTarget, candidates, { aliases: aliasStore });
      targetVerification = {
        rawTarget: requestedSend.rawTarget,
        ...(rr.canonical ? { canonical: rr.canonical } : {}),
        ...(rr.source ? { source: rr.source } : {}),
        status: rr.status,
        ...(initCtx?.activeChatTitle ? { activeChatTitle: initCtx.activeChatTitle } : {}),
        verified: false,
        candidates: rr.candidates,
        ...(rr.reason ? { reason: rr.reason } : {}),
      };
      if (rr.status === "not_found") {
        return {
          ok: false,
          model,
          assistantText: `未找到匹配目标“${requestedSend.rawTarget}”，已拒绝误发其他会话。`,
          steps,
          usage,
          toolEvents,
          targetVerification,
          error: "TARGET_NOT_FOUND",
        };
      }
      if (rr.status === "ambiguous") {
        return {
          ok: false,
          model,
          assistantText: `目标“${requestedSend.rawTarget}”存在多个候选（${rr.candidates.join(" / ")}），已拒绝误发。`,
          steps,
          usage,
          toolEvents,
          targetVerification,
          error: "TARGET_AMBIGUOUS",
        };
      }
      resolvedCanonical = rr.canonical;
      verifiedTargetHint = `Target: canonical="${rr.canonical}" (${rr.source}); active chat="${initCtx?.activeChatTitle ?? ""}"`;
    } else if (aliasStore) {
      const rr = resolveTargetName(requestedSend.rawTarget, [], { aliases: aliasStore });
      if (rr.status === "resolved" && rr.canonical) {
        resolvedCanonical = rr.canonical;
        targetVerification = {
          rawTarget: requestedSend.rawTarget,
          canonical: rr.canonical,
          ...(rr.source ? { source: rr.source } : {}),
          status: rr.status,
          verified: false,
        };
        verifiedTargetHint = `Target: canonical="${rr.canonical}" (${rr.source})`;
      }
    }
  }

  for (let stepIdx = 1; stepIdx <= maxSteps; stepIdx += 1) {
    if (signal?.aborted) {
      return { ok: false, aborted: true, model, assistantText: "已中止操作。", steps, usage, toolEvents, error: "ABORTED" };
    }
    if (remainingMs() <= 0) {
      return { ok: false, circuitBroken: true, model, assistantText: "操作已达耗时上限。", steps, usage, toolEvents, error: "MAX_RUN_MS_EXCEEDED" };
    }

    const capT0 = Date.now();
    const cap = await worker.capture({
      maxWidth: 1280,
      quality: 68,
      maxBytes: 85_000,
      grid: true,
      gridSpace: "pixel",
      crosshair: lastClickPx,
      signal,
    });
    if (shouldRefreshBrowserHint && typeof worker.getVisibleBrowserUrl === "function") {
      shouldRefreshBrowserHint = false;
      const bInfo = await worker.getVisibleBrowserUrl(signal).catch(() => ({ ok: false as const }));
      if (bInfo.ok && bInfo.url) {
        visibleBrowserHint = `Visible browser tab: url="${bInfo.url}" title="${bInfo.title ?? ""}" (100% exact — copy verbatim, do NOT call copy_active_url)`;
      }
    }
    const captureMs = Date.now() - capT0;
    const capW = Math.max(1, Number(cap.width ?? 1280));
    const capH = Math.max(1, Number(cap.height ?? 720));
    const toNormX = (px: number) => Math.round((Math.max(0, Math.min(capW - 1, px)) / Math.max(1, capW - 1)) * 1000);
    const toNormY = (py: number) => Math.round((Math.max(0, Math.min(capH - 1, py)) / Math.max(1, capH - 1)) * 1000);
    if (!cap.ok || !cap.jpegBase64) {
      return {
        ok: false,
        model,
        assistantText: "截图失败，无法继续看屏操作。",
        steps,
        usage,
        toolEvents,
        error: cap.error ?? "CAPTURE_FAILED",
      };
    }

    const fdiff = computeGrayDiff(prevGrayB64, cap.grayBase64);
    prevGrayB64 = cap.grayBase64;
    const fgTitle = cap.foreground?.title ?? "";

    let promptText =
      stepIdx === 1
        ? `User request: ${prompt}\nActive window: "${fgTitle}"`
        : `User request: ${prompt}\nPrevious action: ${lastActionDesc}\nActive window: "${fgTitle}" (screen_diff=${fdiff.toFixed(4)})`;
    if (visibleBrowserHint) {
      promptText += `\n${visibleBrowserHint}`;
    }
    if (verifiedTargetHint) {
      promptText += `\n${verifiedTargetHint}`;
    }
    if (feedbackLine) {
      promptText += `\n[Feedback] ${feedbackLine}`;
      feedbackLine = "";
    }

    const vlmT0 = Date.now();
    let reply = "";
    let finishReason: string | undefined;
    let reasoningTokens: number | undefined;
    try {
      const budgetMs = Math.max(1000, Math.min(25_000, remainingMs()));
      const out = await callHttpGridModel(
        llmConfig,
        history,
        promptText,
        cap.jpegBase64,
        signal,
        budgetMs,
        isWriteFileTask ? 4096 : 280,
      );
      reply = out.content;
      finishReason = out.finishReason;
      reasoningTokens = out.reasoningTokens;
      if (Number.isFinite(out.input)) usage.input += out.input;
      if (Number.isFinite(out.output)) usage.output += out.output;
      if (Number.isFinite(out.total)) usage.total += out.total;
      consecutiveVlmErrs = 0;
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, model, assistantText: "已中止操作。", steps, usage, toolEvents, error: "ABORTED" };
      }
      if (remainingMs() <= 0) {
        return { ok: false, circuitBroken: true, model, assistantText: "操作已达耗时上限。", steps, usage, toolEvents, error: "MAX_RUN_MS_EXCEEDED" };
      }
      const msg = err instanceof Error ? err.message : String(err);
      steps.push({ step: stepIdx, action: "vlm", ok: false, error: msg, vlmMs: Date.now() - vlmT0, actionMs: 0 });
      consecutiveVlmErrs += 1;
      if (consecutiveVlmErrs >= 2) {
        return { ok: false, model, assistantText: `视觉模型连续出错：${msg}`, steps, usage, toolEvents, error: msg };
      }
      continue;
    }
    const vlmMs = Date.now() - vlmT0;

    if (!reply.trim() && isTruncatedGridFinishReason(finishReason)) {
      steps.push({ step: stepIdx, action: "parse", ok: false, error: "VLM_TRUNCATED_LENGTH", vlmMs, actionMs: 0, finishReason });
      consecutiveVlmErrs += 1;
      if (consecutiveVlmErrs >= 2) {
        return { ok: false, model, assistantText: "视觉模型输出被截断，已停止。", steps, usage, toolEvents, error: "VLM_TRUNCATED_LENGTH" };
      }
      continue;
    }

    history.push({ user: promptText, assistant: reply.slice(0, 600) });

    const { actions: rawActions, says } = parseRealtimeCommands(reply, 6);
    const actions = [...rawActions];
    while (actions.length > 1 && actions[actions.length - 1]!.verb === "wait") {
      actions.pop();
    }
    if (actions.length === 0) {
      const truncated = isTruncatedGridFinishReason(finishReason);
      const errCode = truncated ? "VLM_TRUNCATED_LENGTH" : says.length > 0 ? "SAY_WITHOUT_ACTION" : "UNPARSED_REPLY";
      noProgressStreak += 1;
      steps.push({
        step: stepIdx,
        action: truncated ? "parse" : says.length > 0 ? "say_only" : "unparsed",
        ok: false,
        error: errCode,
        vlmMs,
        actionMs: 0,
        captureMs,
        ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
        ...(finishReason ? { finishReason } : {}),
        reason: reply.slice(0, 160),
      });
      if (noProgressStreak >= 4) {
        return { ok: false, circuitBroken: true, model, assistantText: "连续未执行有效动作，已自动停止。", steps, usage, toolEvents, error: "NO_PROGRESS_CIRCUIT_BREAK" };
      }
      lastActionDesc = "say only (no action executed)";
      feedbackLine = says.length > 0
        ? "You only sent text without executing any action. Execute the next concrete action now or call done only if the goal is already complete."
        : "Output exactly one valid command line (or up to 5 sequential lines).";
      continue;
    }

    const turnVerbs: string[] = [];
    let turnActionMs = 0;
    let turnUiWaitMs = 0;
    let turnOk = true;
    let turnErr: string | undefined;
    let turnBlocked = false;
    let lastExecAction: ParsedRealtimeAction | null = null;
    let wroteFileThisTurn = false;
    let typedInThisTurn = false;
    let pressedEnterInThisTurn = false;

    for (let ai = 0; ai < actions.length; ai += 1) {
      const action = actions[ai]!;
      const v = action.verb;

      if (v === "done" || v === "noop") {
        const summary = String(action.args.text ?? "completed").trim() || "completed";
        if (executedCmdCount === 0 && !isReadOnlyOrNoActionPrompt(prompt)) {
          zeroActionDoneRejects += 1;
          noProgressStreak += 1;
          steps.push({
            step: stepIdx,
            action: "done_rejected",
            ok: false,
            error: "ZERO_ACTION_DONE_REJECTED",
            vlmMs,
            actionMs: turnActionMs,
            captureMs,
            uiWaitMs: turnUiWaitMs,
            batchSize: actions.length,
            ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
            reason: summary,
          });
          if (zeroActionDoneRejects >= 2 || noProgressStreak >= 4) {
            return {
              ok: false,
              circuitBroken: true,
              model,
              assistantText: "未执行任何有效操作即声明完成，任务未实际完成。",
              steps,
              usage,
              toolEvents,
              error: "ZERO_ACTION_INCOMPLETE",
            };
          }
          lastActionDesc = "done rejected (cmd_count=0)";
          feedbackLine =
            "You called done with cmd_count=0 without executing any action, and the task is not complete yet. Execute the required desktop/file action first; only call done after verifying completion.";
          turnOk = false;
          turnErr = "ZERO_ACTION_DONE_REJECTED";
          break;
        }
        if (isSendMessageTask && !hasDispatchedSend) {
          prematureSendDoneRejects += 1;
          noProgressStreak += 1;
          steps.push({
            step: stepIdx,
            action: "done_rejected",
            ok: false,
            error: "PREMATURE_DONE_NO_SEND",
            vlmMs,
            actionMs: turnActionMs,
            captureMs,
            uiWaitMs: turnUiWaitMs,
            batchSize: actions.length,
            ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
            reason: summary,
          });
          if (prematureSendDoneRejects >= 2 || noProgressStreak >= 4) {
            return {
              ok: false,
              circuitBroken: true,
              model,
              assistantText: "尚未在目标会话真实发送消息，已 fail-closed 停止（严禁假通过）。",
              steps,
              usage,
              toolEvents,
              ...(targetVerification ? { targetVerification } : {}),
              error: "PREMATURE_DONE_NO_SEND",
            };
          }
          lastActionDesc = "done rejected (message not actually sent in target chat yet)";
          feedbackLine =
            "You have NOT sent the message in the target chat yet — do NOT confuse old chat history bubbles with a new message! Click the target chat input box, type the message, press Enter (or click Send), then call done.";
          turnOk = false;
          turnErr = "PREMATURE_DONE_NO_SEND";
          break;
        }
        // If send-message batch typed+entered AND targetVerification is already UIA-verified, accept done immediately!
        if (isSendMessageTask && (typedInThisTurn || pressedEnterInThisTurn) && !wroteFileThisTurn) {
          if (!targetVerification?.verified) {
            feedbackLine =
              "Message was just typed/sent in this batch. Check the screenshot: if the NEW message bubble is visible in the target chat, call done NOW.";
            break;
          }
        }
        if (
          isSendMessageTask &&
          requestedSend &&
          typeof worker.getActiveChatContext === "function" &&
          !targetVerification?.verified
        ) {
          return {
            ok: false,
            circuitBroken: true,
            model,
            assistantText: "未能在目标聊天窗口核验发送会话标题，已 fail-closed 停止（严禁误发）。",
            steps,
            usage,
            toolEvents,
            ...(targetVerification ? { targetVerification } : {}),
            error: "TARGET_UNVERIFIED",
          };
        }
        turnVerbs.push(v);
        steps.push({
          step: stepIdx,
          action: turnVerbs.length > 1 ? `batch(${turnVerbs.join(",")})` : v,
          ok: true,
          vlmMs,
          actionMs: turnActionMs,
          captureMs,
          uiWaitMs: turnUiWaitMs,
          batchSize: turnVerbs.length,
          ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
          reason: summary,
        });
        return {
          ok: true,
          model,
          assistantText: summary,
          steps,
          usage,
          toolEvents,
          ...(targetVerification ? { targetVerification } : {}),
        };
      }

      if (ai > 0) {
        const prevVerb = actions[ai - 1]!.verb;
        const interMs =
          prevVerb === "click" && (v === "type" || v === "replace_text")
            ? 60
            : prevVerb === "click" && (v === "click" || v === "double_click")
              ? 150
              : (prevVerb === "type" || prevVerb === "replace_text") && v === "press"
                ? (String(action.args.combo ?? "").toLowerCase() === "alt+f4" ? 120 : 40)
                : 0;
        if (interMs > 0) {
          const wt0 = Date.now();
          await sleep(interMs, signal);
          turnUiWaitMs += Date.now() - wt0;
        }
      }

      const actT0 = Date.now();
      let execOk = true;
      let execErr: string | undefined;
      let blocked = false;

      if (v === "wait") {
        consecutiveWaits += 1;
      } else {
        consecutiveWaits = 0;
      }
      if (v === "scroll") {
        consecutiveScrolls += 1;
      } else {
        consecutiveScrolls = 0;
      }

      if (v === "click" || v === "double_click" || v === "right_click") {
        const px = Number(action.args.nx);
        const py = Number(action.args.ny);
        const nx = toNormX(px);
        const ny = toNormY(py);
        const btn = (action.args.button as "left" | "right" | "middle") ?? "left";
        const isPossibleSendClick =
          isSendMessageTask &&
          hasTypedInTargetChat &&
          v === "click" &&
          btn === "left" &&
          /qq|muse|声潮|wechat|微信|飞书|feishu/i.test(fgTitle);
        if (isPossibleSendClick && requestedSend && typeof worker.getActiveChatContext === "function") {
          const vCtx = await worker.getActiveChatContext(signal, requestedSend.app, true).catch(() => null);
          if (!vCtx?.ok) {
            targetMismatchCount += 1;
            execOk = false;
            execErr = "TARGET_WINDOW_NOT_FOREGROUND";
            if (targetVerification) {
              targetVerification = {
                ...targetVerification,
                ...(vCtx?.windowTitle ? { activeChatTitle: vCtx.windowTitle } : {}),
                verified: false,
                reason: "TARGET_WINDOW_NOT_FOREGROUND",
              };
            }
            if (targetMismatchCount >= 2) {
              return {
                ok: false,
                circuitBroken: true,
                model,
                assistantText: `目标应用“${requestedSend.app ?? requestedSend.rawTarget}”不在前台，已阻止误发。`,
                steps,
                usage,
                toolEvents,
                ...(targetVerification ? { targetVerification } : {}),
                error: "TARGET_WINDOW_NOT_FOREGROUND",
              };
            }
            feedbackLine = `BLOCKED SEND: Requested app "${requestedSend.app ?? requestedSend.rawTarget}" is NOT the foreground window (got "${vCtx?.windowTitle ?? ""}"). Focus "${requestedSend.app ?? requestedSend.rawTarget}" first before sending!`;
            turnOk = false;
            turnErr = execErr;
            break;
          }
          if (vCtx.activeChatTitle === "__LOGIN_REQUIRED__") {
            return {
              ok: false,
              model,
              assistantText: "目标聊天应用未登录，已拒绝发送。",
              steps,
              usage,
              toolEvents,
              ...(targetVerification ? { targetVerification: { ...targetVerification, activeChatTitle: "__LOGIN_REQUIRED__", verified: false } } : {}),
              error: "CHAT_APP_LOGIN_REQUIRED",
            };
          }
          if (!resolvedCanonical) {
            const rr = resolveTargetName(requestedSend.rawTarget, vCtx.candidates ?? [], { aliases: aliasStore });
            targetVerification = {
              rawTarget: requestedSend.rawTarget,
              ...(rr.canonical ? { canonical: rr.canonical } : {}),
              ...(rr.source ? { source: rr.source } : {}),
              status: rr.status,
              ...(vCtx.activeChatTitle ? { activeChatTitle: vCtx.activeChatTitle } : {}),
              verified: false,
              candidates: rr.candidates,
              ...(rr.reason ? { reason: rr.reason } : {}),
            };
            if (rr.status !== "resolved" || !rr.canonical) {
              return {
                ok: false,
                model,
                assistantText: `目标“${requestedSend.rawTarget}”未能唯一解析，已阻止误发。`,
                steps,
                usage,
                toolEvents,
                targetVerification,
                error: rr.status === "ambiguous" ? "TARGET_AMBIGUOUS" : "TARGET_NOT_FOUND",
              };
            }
            resolvedCanonical = rr.canonical;
          }
          if (!vCtx.activeChatTitle || !chatTitlesMatch(vCtx.activeChatTitle, resolvedCanonical)) {
            targetMismatchCount += 1;
            execOk = false;
            execErr = "TARGET_TITLE_MISMATCH";
            if (targetVerification) {
              targetVerification = {
                ...targetVerification,
                ...(vCtx.activeChatTitle ? { activeChatTitle: vCtx.activeChatTitle } : {}),
                verified: false,
                reason: `EXPECTED_${resolvedCanonical}_GOT_${vCtx.activeChatTitle ?? ""}`,
              };
            }
            if (targetMismatchCount >= 2) {
              return {
                ok: false,
                circuitBroken: true,
                model,
                assistantText: `当前会话标题“${vCtx.activeChatTitle ?? ""}”与目标“${resolvedCanonical}”不匹配，已阻止误发。`,
                steps,
                usage,
                toolEvents,
                ...(targetVerification ? { targetVerification } : {}),
                error: "TARGET_TITLE_MISMATCH",
              };
            }
            feedbackLine = `BLOCKED SEND: Active chat header "${vCtx.activeChatTitle ?? ""}" does NOT match target "${resolvedCanonical}". Click "${resolvedCanonical}" first before sending!`;
            turnOk = false;
            turnErr = execErr;
            break;
          }
          if (targetVerification) {
            targetVerification = { ...targetVerification, activeChatTitle: vCtx.activeChatTitle, verified: true };
          }
        }
        const r =
          v === "double_click"
            ? await worker.doubleClick(nx, ny, signal)
            : v === "right_click"
              ? await worker.rightClick(nx, ny, signal)
              : await worker.click(nx, ny, btn, signal);
        execOk = r.ok;
        execErr = r.error;
        if (execOk && isPossibleSendClick) {
          hasDispatchedSend = true;
        }
        if (execOk && v === "click" && anchorNeedsVlmCalibration && lastKnownChatRect) {
          const cal = computeRelativeAnchorFromScreenPoint(
            lastKnownChatRect,
            Math.round((px / Math.max(1, capW)) * (lastKnownChatRect.right - lastKnownChatRect.left)),
            Math.round((py / Math.max(1, capH)) * (lastKnownChatRect.bottom - lastKnownChatRect.top)),
          );
          if (cal) {
            vlmCalibratedAnchor = cal;
          }
        }
        toolEvents.push({ toolName: v, args: { px, py, nx, ny, button: btn }, isError: !execOk });

        const sameZone =
          lastClickPx !== null &&
          Math.abs(px - lastClickPx.nx) <= 28 &&
          Math.abs(py - lastClickPx.ny) <= 28 &&
          fgTitle === lastClickFgTitle;
        const sameBottomBand =
          lastClickPx !== null &&
          py >= capH * 0.72 &&
          Math.abs(py - lastClickPx.ny) <= 28 &&
          fgTitle === lastClickFgTitle;
        sameClickStreak = sameZone && v === "click" ? sameClickStreak + 1 : 1;
        lastClickPx = {
          nx: Math.max(0, Math.min(capW - 1, Math.round(px))),
          ny: Math.max(0, Math.min(capH - 1, Math.round(py))),
        };
        lastClickFgTitle = r.foreground?.title ?? fgTitle;

        if (sameClickStreak >= 2 || (v === "click" && sameBottomBand)) {
          feedbackLine =
            py >= capH * 0.72
              ? `You already clicked the bottom input area at (${Math.round(px)},${Math.round(py)}) — chat input boxes often only show a subtle '|' caret. Stop clicking and call type "..." NOW (include the exact copied URL if sharing a link!), then press enter.`
              : `You clicked near pixel (${Math.round(px)},${Math.round(py)}) ${sameClickStreak} times and the active window did not change. Check the red crosshair badge and adjust coordinates or call focus_window / copy_active_url.`;
        }
      } else if (v === "scroll") {
        const px = Number(action.args.nx);
        const py = Number(action.args.ny);
        const nx = toNormX(px);
        const ny = toNormY(py);
        const dy = Number(action.args.dy);
        const r = await worker.scroll(nx, ny, dy, signal);
        execOk = r.ok;
        execErr = r.error;
        toolEvents.push({ toolName: "scroll", args: { px, py, nx, ny, dy }, isError: !execOk });
        if (consecutiveScrolls >= 2) {
          feedbackLine = "You have already scrolled enough and seen the page content. Call write_file now with the exact URL from copy_active_url instead of scrolling again.";
        }
      } else if (v === "type") {
        const txt = String(action.args.text ?? "");
        const r = await worker.type(txt, signal);
        execOk = r.ok;
        execErr = r.error;
        if (execOk) {
          hasTypedInTargetChat = true;
          typedInThisTurn = true;
        }
        toolEvents.push({ toolName: "type", args: { len: txt.length }, isError: !execOk });
      } else if (v === "replace_text") {
        const txt = String(action.args.text ?? "");
        const r = await worker.replaceText(txt, signal);
        execOk = r.ok;
        execErr = r.error;
        if (execOk) {
          hasTypedInTargetChat = true;
          typedInThisTurn = true;
        }
        toolEvents.push({ toolName: "replace_text", args: { len: txt.length }, isError: !execOk });
      } else if (v === "send_chat") {
        const msg = String(action.args.text ?? "");
        const preferredApp = requestedSend?.app ?? "QQ";
        if (!msg.trim()) {
          execOk = false;
          execErr = "EMPTY_MESSAGE";
        } else if (hasDispatchedSend && targetVerification?.verified && lastSentChatText === msg.trim()) {
          execOk = true;
          feedbackLine = "Message was ALREADY sent atomically in this run — do NOT resend. Call done NOW.";
        } else if (typeof worker.atomicPasteSendChat !== "function") {
          execOk = false;
          execErr = "ATOMIC_SEND_UNSUPPORTED";
        } else {
          const cachedAnchor = getRelativeInputAnchor(preferredApp, anchorPath);
          const initialRx = vlmCalibratedAnchor ? vlmCalibratedAnchor.rx : cachedAnchor.rx;
          const initialRy = vlmCalibratedAnchor ? vlmCalibratedAnchor.ry : cachedAnchor.ry;
          const trySend = async (rx: number, ry: number) =>
            worker.atomicPasteSendChat!({
              preferredApp,
              ...(resolvedCanonical ? { expectedCanonical: resolvedCanonical } : {}),
              text: msg,
              fallbackRx: rx,
              fallbackRy: ry,
              signal,
            });
          let r = await trySend(initialRx, initialRy);
          if (r.windowRect) {
            lastKnownChatRect = r.windowRect;
          }
          // One backup ratio probe for NTQQ bottom editor height variation before asking VLM to recalibrate
          if (!r.ok && r.error === "INPUT_NOT_FOCUSED_OR_EMPTY" && !vlmCalibratedAnchor && Math.abs(initialRy - QQ_BACKUP_ANCHOR_RY) > 0.01) {
            r = await trySend(initialRx, QQ_BACKUP_ANCHOR_RY);
            if (r.windowRect) {
              lastKnownChatRect = r.windowRect;
            }
          }
          execOk = r.ok;
          execErr = r.error;
          toolEvents.push({
            toolName: "send_chat",
            args: {
              len: msg.length,
              anchorSource: r.anchorSource ?? "relative_ratio",
              usedRx: r.usedRx ?? initialRx,
              usedRy: r.usedRy ?? initialRy,
              inputNonEmpty: r.inputNonEmpty === true,
              inputCleared: r.inputCleared === true,
            },
            isError: !execOk,
          });
          if (r.ok) {
            anchorNeedsVlmCalibration = false;
            const saveSource =
              r.anchorSource === "uia" || r.anchorSource === "uia_send_anchor"
                ? "uia"
                : vlmCalibratedAnchor
                  ? "vlm_calibrated"
                  : cachedAnchor.source === "default_ratio"
                    ? "cached_ratio"
                    : cachedAnchor.source;
            vlmCalibratedAnchor = null;
            if (typeof r.usedRx === "number" && typeof r.usedRy === "number") {
              saveRelativeInputAnchor(preferredApp, r.usedRx, r.usedRy, saveSource, anchorPath);
            }
            hasTypedInTargetChat = true;
            typedInThisTurn = true;
            hasDispatchedSend = true;
            lastSentChatText = msg.trim();
            pressedEnterInThisTurn = true;
            if (targetVerification) {
              targetVerification = {
                ...targetVerification,
                ...(r.activeChatTitle ? { activeChatTitle: r.activeChatTitle } : {}),
                ...(r.processName ? { processName: r.processName } : {}),
                ...(typeof r.hwnd === "number" ? { hwnd: r.hwnd } : {}),
                ...(r.anchorSource ? { anchorSource: r.anchorSource } : {}),
                inputNonEmpty: r.inputNonEmpty === true,
                inputCleared: r.inputCleared === true,
                verified: true,
              };
            }
            feedbackLine = "send_chat SUCCEEDED atomically (foreground HWND/process+header verified, paste confirmed non-empty, Enter sent, input cleared). Call done NOW.";
          } else {
            if (targetVerification) {
              targetVerification = {
                ...targetVerification,
                ...(r.activeChatTitle ? { activeChatTitle: r.activeChatTitle } : {}),
                ...(r.processName ? { processName: r.processName } : {}),
                ...(typeof r.hwnd === "number" ? { hwnd: r.hwnd } : {}),
                ...(r.anchorSource ? { anchorSource: r.anchorSource } : {}),
                inputNonEmpty: r.inputNonEmpty === true,
                inputCleared: r.inputCleared === true,
                verified: false,
                ...(r.error ? { reason: r.error } : {}),
              };
            }
            if (r.error === "INPUT_NOT_FOCUSED_OR_EMPTY") {
              invalidateInputAnchor(preferredApp, anchorPath);
              anchorNeedsVlmCalibration = true;
              vlmCalibratedAnchor = null;
              feedbackLine = `send_chat did NOT press Enter because input was not focused/empty after paste. Cached anchor cleared. Click directly inside the visible bottom message editor once, then call send_chat again.`;
            } else if (
              r.error === "TARGET_WINDOW_NOT_FOREGROUND" ||
              r.error === "TARGET_FOCUS_LOST_BEFORE_PASTE" ||
              r.error === "TARGET_FOCUS_LOST_BEFORE_ENTER" ||
              r.error === "TARGET_FOCUS_LOST_AFTER_SEND" ||
              r.error === "TARGET_TITLE_MISMATCH" ||
              r.error === "CHAT_APP_LOGIN_REQUIRED" ||
              r.error === "SEND_INPUT_NOT_CLEARED"
            ) {
              targetMismatchCount += 1;
              if (r.error === "CHAT_APP_LOGIN_REQUIRED") {
                return {
                  ok: false,
                  model,
                  assistantText: "目标聊天应用未登录，已拒绝发送。",
                  steps,
                  usage,
                  toolEvents,
                  ...(targetVerification ? { targetVerification } : {}),
                  error: "CHAT_APP_LOGIN_REQUIRED",
                };
              }
              if (targetMismatchCount >= 2 || r.error === "SEND_INPUT_NOT_CLEARED" || r.error === "TARGET_FOCUS_LOST_AFTER_SEND") {
                return {
                  ok: false,
                  circuitBroken: true,
                  model,
                  assistantText: `原子发送核验未通过（${r.error}），已安全停止（零误发）。`,
                  steps,
                  usage,
                  toolEvents,
                  ...(targetVerification ? { targetVerification } : {}),
                  error: r.error,
                };
              }
              feedbackLine = `BLOCKED send_chat (${r.error}). Focus "${preferredApp}" and ensure active chat header matches "${resolvedCanonical ?? ""}" before calling send_chat again.`;
            }
          }
        }
      } else if (v === "press") {
        const combo = String(action.args.combo ?? "");
        const cl = combo.toLowerCase();
        const needsAtomicFgCheck =
          isSendMessageTask &&
          requestedSend &&
          typeof worker.getActiveChatContext === "function" &&
          ((cl === "enter" && hasTypedInTargetChat) || (cl === "ctrl+v" && /qq|muse|声潮|wechat|微信/i.test(fgTitle)));
        if (needsAtomicFgCheck) {
          const vCtx = await worker.getActiveChatContext(signal, requestedSend!.app, true).catch(() => null);
          const wantQqProc = (requestedSend!.app ?? "").toLowerCase().includes("qq");
          const wrongProc = Boolean(wantQqProc && vCtx?.processName && vCtx.processName.toLowerCase() !== "qq");
          if (!vCtx?.ok || wrongProc) {
            targetMismatchCount += 1;
            execOk = false;
            execErr = "TARGET_WINDOW_NOT_FOREGROUND";
            if (targetVerification) {
              targetVerification = {
                ...targetVerification,
                ...(vCtx?.windowTitle ? { activeChatTitle: vCtx.windowTitle } : {}),
                ...(vCtx?.processName ? { processName: vCtx.processName } : {}),
                ...(typeof vCtx?.hwnd === "number" ? { hwnd: vCtx.hwnd } : {}),
                verified: false,
                reason: wrongProc ? `WRONG_PROCESS_${vCtx?.processName}` : "TARGET_WINDOW_NOT_FOREGROUND",
              };
            }
            if (targetMismatchCount >= 2) {
              return {
                ok: false,
                circuitBroken: true,
                model,
                assistantText: `目标应用“${requestedSend!.app ?? requestedSend!.rawTarget}”不在前台，已阻止误发。`,
                steps,
                usage,
                toolEvents,
                ...(targetVerification ? { targetVerification } : {}),
                error: "TARGET_WINDOW_NOT_FOREGROUND",
              };
            }
            feedbackLine = `BLOCKED ${cl.toUpperCase()}: Requested app "${requestedSend!.app ?? requestedSend!.rawTarget}" is NOT the foreground window (got "${vCtx?.windowTitle ?? ""}", proc="${vCtx?.processName ?? ""}"). Focus "${requestedSend!.app ?? requestedSend!.rawTarget}" first!`;
            turnOk = false;
            turnErr = execErr;
            break;
          }
          if (vCtx.activeChatTitle === "__LOGIN_REQUIRED__") {
            return {
              ok: false,
              model,
              assistantText: "目标聊天应用未登录，已拒绝发送。",
              steps,
              usage,
              toolEvents,
              ...(targetVerification ? { targetVerification: { ...targetVerification, activeChatTitle: "__LOGIN_REQUIRED__", verified: false } } : {}),
              error: "CHAT_APP_LOGIN_REQUIRED",
            };
          }
          if (!resolvedCanonical) {
            const rr = resolveTargetName(requestedSend.rawTarget, vCtx.candidates ?? [], { aliases: aliasStore });
            targetVerification = {
              rawTarget: requestedSend.rawTarget,
              ...(rr.canonical ? { canonical: rr.canonical } : {}),
              ...(rr.source ? { source: rr.source } : {}),
              status: rr.status,
              ...(vCtx.activeChatTitle ? { activeChatTitle: vCtx.activeChatTitle } : {}),
              verified: false,
              candidates: rr.candidates,
              ...(rr.reason ? { reason: rr.reason } : {}),
            };
            if (rr.status !== "resolved" || !rr.canonical) {
              return {
                ok: false,
                model,
                assistantText: `目标“${requestedSend.rawTarget}”未能唯一解析，已阻止误发。`,
                steps,
                usage,
                toolEvents,
                targetVerification,
                error: rr.status === "ambiguous" ? "TARGET_AMBIGUOUS" : "TARGET_NOT_FOUND",
              };
            }
            resolvedCanonical = rr.canonical;
          }
          if (!vCtx.activeChatTitle || !chatTitlesMatch(vCtx.activeChatTitle, resolvedCanonical)) {
            targetMismatchCount += 1;
            execOk = false;
            execErr = "TARGET_TITLE_MISMATCH";
            if (targetVerification) {
              targetVerification = {
                ...targetVerification,
                ...(vCtx.activeChatTitle ? { activeChatTitle: vCtx.activeChatTitle } : {}),
                verified: false,
                reason: `EXPECTED_${resolvedCanonical}_GOT_${vCtx.activeChatTitle ?? ""}`,
              };
            }
            if (targetMismatchCount >= 2) {
              return {
                ok: false,
                circuitBroken: true,
                model,
                assistantText: `当前会话标题“${vCtx.activeChatTitle ?? ""}”与目标“${resolvedCanonical}”不匹配，已阻止误发。`,
                steps,
                usage,
                toolEvents,
                ...(targetVerification ? { targetVerification } : {}),
                error: "TARGET_TITLE_MISMATCH",
              };
            }
            feedbackLine = `BLOCKED SEND: Active chat header "${vCtx.activeChatTitle ?? ""}" does NOT match target "${resolvedCanonical}". Click "${resolvedCanonical}" first before pressing Enter!`;
            turnOk = false;
            turnErr = execErr;
            break;
          }
          if (targetVerification) {
            targetVerification = { ...targetVerification, activeChatTitle: vCtx.activeChatTitle, verified: true };
          }
        }
        const r = await worker.press(combo, signal);
        execOk = r.ok;
        execErr = r.error;
        if (execOk && cl === "alt+f4") {
          hasTypedInTargetChat = false;
          hasDispatchedSend = false;
        }
        if (execOk && cl === "ctrl+v") {
          hasTypedInTargetChat = true;
          typedInThisTurn = true;
        }
        if (execOk && cl === "enter" && isSendMessageTask && hasTypedInTargetChat) {
          hasDispatchedSend = true;
          pressedEnterInThisTurn = true;
          feedbackLine = "You pressed Enter to send the message. Check the screenshot: if your NEW message bubble visibly appears in the target chat, call done IMMEDIATELY (do NOT call wait or re-send the same link).";
        }
        toolEvents.push({ toolName: "press", args: { key: combo }, isError: !execOk });
      } else if (v === "focus_window") {
        const q = String(action.args.text ?? "");
        const r = await worker.focusWindow(q, signal);
        execOk = r.ok;
        execErr = r.error;
        lastClickPx = null;
        sameClickStreak = 0;
        if (execOk && /qq|muse|声潮|wechat|微信/i.test(q)) {
          hasTypedInTargetChat = false;
          hasDispatchedSend = false;
        }
        if (execOk && needsBrowserUrlSensor && /chrome|edge|抖音|douyin|浏览器/i.test(q)) {
          shouldRefreshBrowserHint = true;
        }
        lastActionDesc = r.ok ? `focus_window "${q}" -> "${r.title}"` : `focus_window "${q}" failed (${r.error})`;
        toolEvents.push({ toolName: "focus_window", args: { query: q }, isError: !execOk });
      } else if (v === "copy_active_url") {
        const r = await worker.copyActiveUrl(signal);
        execOk = r.ok && Boolean(r.url);
        execErr = r.error;
        sameClickStreak = 0;
        if (execOk && r.url) {
          lastActionDesc = `copy_active_url -> "${r.url}" (title: "${r.title ?? ""}")`;
          feedbackLine = `Exact browser URL copied (100% accurate): ${r.url} (page title: "${r.title ?? ""}"). Use this EXACT URL string verbatim without changing a single character.`;
        } else {
          lastActionDesc = `copy_active_url failed (${r.error ?? "empty"})`;
          feedbackLine = "copy_active_url did not capture a URL. Focus the browser window first, then call copy_active_url again.";
        }
        toolEvents.push({ toolName: "copy_active_url", args: { url: r.url ?? "" }, isError: !execOk });
      } else if (v === "open_app") {
        const appName = String(action.args.text ?? "");
        const resolved = await resolveWindowsAppTarget(appName);
        if (resolved.blocked) {
          execOk = false;
          blocked = true;
          execErr = resolved.reason ?? "BLOCKED_TARGET";
        } else if (!resolved.ok || !resolved.target) {
          execOk = false;
          execErr = resolved.reason ?? "APP_NOT_FOUND";
        } else {
          try {
            const beforeTitle = fgTitle.toLowerCase();
            const appLower = appName.trim().toLowerCase();
            if (appLower.includes("notepad") || appLower.includes("记事本")) {
              hasTypedInTargetChat = false;
              hasDispatchedSend = false;
            }
            await launchResolvedWindowsTarget(resolved.target);
            const wt0 = Date.now();
            if (typeof worker.getForegroundTitle === "function") {
              const deadline = wt0 + 800;
              while (Date.now() < deadline) {
                const fg = await worker.getForegroundTitle(signal);
                const cur = String(fg.title ?? "").trim().toLowerCase();
                if (
                  cur &&
                  (cur !== beforeTitle ||
                    cur.includes(appLower) ||
                    (appLower.includes("notepad") && cur.includes("记事本")) ||
                    (appLower.includes("记事本") && cur.includes("notepad")))
                ) {
                  break;
                }
                await sleep(40, signal);
              }
              await sleep(280, signal);
            } else {
              await sleep(450, signal);
            }
            turnUiWaitMs += Date.now() - wt0;
          } catch (err) {
            execOk = false;
            execErr = err instanceof Error ? err.message : String(err);
          }
        }
        lastClickPx = null;
        sameClickStreak = 0;
        toolEvents.push({ toolName: "open_app", args: { app: appName }, isError: !execOk });
      } else if (v === "open_url") {
        const url = String(action.args.text ?? "");
        const r = await openExternalUrl(url);
        execOk = r.ok;
        execErr = r.error;
        lastClickPx = null;
        sameClickStreak = 0;
        const wt0 = Date.now();
        await sleep(500, signal);
        turnUiWaitMs += Date.now() - wt0;
        toolEvents.push({ toolName: "open_url", args: { url }, isError: !execOk });
      } else if (v === "write_file") {
        const targetPath = String(action.args.path ?? "").trim();
        const content = String(action.args.content ?? "");
        const redline = findSecretOrProtectedViolation(targetPath);
        if (redline) {
          execOk = false;
          blocked = true;
          execErr = redline;
        } else if (!targetPath) {
          execOk = false;
          execErr = "EMPTY_PATH";
        } else {
          try {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, content, "utf8");
            const sz = fs.statSync(targetPath).size;
            execOk = sz > 0;
            if (execOk) {
              wroteFileThisTurn = true;
              feedbackLine = `write_file succeeded: ${targetPath} (${sz} bytes verified on disk). File is already saved — do NOT call write_file again; call done now if no other steps remain.`;
            } else {
              execErr = "EMPTY_FILE_WRITTEN";
            }
          } catch (err) {
            execOk = false;
            execErr = err instanceof Error ? err.message : String(err);
          }
        }
        lastClickPx = null;
        sameClickStreak = 0;
        toolEvents.push({ toolName: "write_file", args: { path: targetPath, len: content.length }, isError: !execOk });
      } else if (v === "wait") {
        const rawMs = Number(action.args.ms ?? 600);
        const ms = actions.length > 1 ? Math.min(250, Math.max(0, rawMs)) : Math.min(1500, Math.max(100, rawMs));
        const wt0 = Date.now();
        await sleep(ms, signal);
        turnUiWaitMs += Date.now() - wt0;
        if (consecutiveWaits >= 2) {
          feedbackLine = "Stop waiting! If your message has already been sent and received/acknowledged, call done now; otherwise take the next concrete action.";
        }
        toolEvents.push({ toolName: "wait", args: { ms }, isError: false });
      }

      if (v !== "wait" && execOk) {
        executedCmdCount += 1;
      }

      turnActionMs += Date.now() - actT0;
      turnVerbs.push(v);
      lastExecAction = action;
      if (v !== "focus_window" && v !== "copy_active_url") {
        lastActionDesc = action.raw.slice(0, 220);
      }

      if (!execOk || blocked) {
        turnOk = false;
        turnErr = execErr;
        turnBlocked = blocked;
        if (!feedbackLine) {
          feedbackLine = `Action "${v}" failed (${execErr ?? "error"}). Adjust approach.`;
        }
        break;
      }
    }

    if (turnErr === "ZERO_ACTION_DONE_REJECTED" || turnErr === "PREMATURE_DONE_NO_SEND") {
      continue;
    }

    const postWaitT0 = Date.now();
    await sleep(30, signal);
    turnUiWaitMs += Date.now() - postWaitT0;

    const firstA = lastExecAction ?? actions[0]!;
    const actionLabel = turnVerbs.length > 1 ? `batch(${turnVerbs.join(",")})` : (turnVerbs[0] ?? firstA.verb);
    steps.push({
      step: stepIdx,
      action: actionLabel,
      ...(typeof firstA.args.nx === "number" ? { x: firstA.args.nx } : {}),
      ...(typeof firstA.args.ny === "number" ? { y: firstA.args.ny } : {}),
      ...(firstA.verb === "open_app" || firstA.verb === "focus_window" ? { app: String(firstA.args.text ?? "") } : {}),
      ...(firstA.verb === "press" ? { key: String(firstA.args.combo ?? "") } : {}),
      ...(firstA.verb === "type" || firstA.verb === "replace_text" ? { textPreview: String(firstA.args.text ?? "").slice(0, 60) } : {}),
      ok: turnOk,
      ...(turnErr ? { error: turnErr } : {}),
      ...(turnBlocked ? { blocked: true } : {}),
      vlmMs,
      actionMs: turnActionMs,
      captureMs,
      uiWaitMs: turnUiWaitMs,
      batchSize: turnVerbs.length || actions.length,
      ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      reason: actions.map((a) => a.raw).join(" ; ").slice(0, 180),
    });

    const sig = actions.map((a) => a.raw.trim().toLowerCase()).join("|");
    const isWait = turnVerbs.length === 1 && turnVerbs[0] === "wait";
    const sameAsPrev = recentCmds.length >= 1 && recentCmds[recentCmds.length - 1] === sig;
    const twoStepCycle =
      recentCmds.length >= 3 &&
      recentCmds[recentCmds.length - 1] !== sig &&
      recentCmds[recentCmds.length - 2] === sig &&
      recentCmds[recentCmds.length - 3] === recentCmds[recentCmds.length - 1];
    recentCmds.push(sig);
    if (recentCmds.length > 8) recentCmds.shift();

    const stalled =
      (isWait && sameAsPrev) ||
      sameClickStreak >= 3 ||
      (sameAsPrev && fdiff < 0.004 && !turnVerbs.includes("copy_active_url") && !turnVerbs.includes("write_file")) ||
      twoStepCycle ||
      !turnOk;

    if (stalled) {
      noProgressStreak += 1;
      if (noProgressStreak >= 4) {
        return {
          ok: false,
          circuitBroken: true,
          model,
          assistantText: "检测到重复无进展动作，已自动停止。",
          steps,
          usage,
          toolEvents,
          error: "NO_PROGRESS_CIRCUIT_BREAK",
        };
      }
      if (!feedbackLine) {
        if (isWait) {
          feedbackLine = "Do not repeat wait; take the next concrete action or call done if finished.";
        } else if (twoStepCycle) {
          feedbackLine = "You are repeating a 2-step cycle. Stop and pick a different action, use focus_window, or call copy_active_url.";
        } else {
          feedbackLine = "Previous action produced no visual change. Check the red crosshair and adjust coordinates or window focus.";
        }
      }
    } else {
      noProgressStreak = 0;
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
    ...(targetVerification ? { targetVerification } : {}),
    error: "MAX_STEPS_EXCEEDED",
  };
}
