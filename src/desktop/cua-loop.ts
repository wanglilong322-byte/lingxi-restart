import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findSecretOrProtectedViolation, type HardPermissionGate } from "../gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner } from "../gate/types.ts";
import type { LlmConfig } from "../harness/llm-config.ts";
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
  reason?: string;
}

export interface CuaLoopUsage {
  input: number;
  output: number;
  total: number;
}

export interface CuaLoopResult {
  ok: boolean;
  aborted?: boolean;
  blocked?: boolean;
  circuitBroken?: boolean;
  model: string;
  assistantText: string;
  steps: CuaStepRecord[];
  usage: CuaLoopUsage;
  toolEvents: Array<{
    toolName: string;
    args: Record<string, unknown>;
    isError: boolean;
  }>;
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
  tmpDir?: string;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const ORCH_OR_MEMORY_RE =
  /(?:codex|antigravity|agy|dsh|看板|派单|派给|交给|分配给|验收|审查|任务列表|查看任务|创建任务|更新任务|记住我|偏好|习惯)/i;

const DESKTOP_CUA_RE =
  /(?:qq|微信|wechat|记事本|notepad|浏览器|edge|chrome|桌面|窗口|屏幕|任务栏|开始菜单|标签页|输入框|聊天框|搜索框|按钮|弹窗|计算器|画图|设置|资源管理器|文件夹|点击|双击|右键|输入|打字|写上|写一句|写一段|发送|粘贴|复制|全选|回车|滚轮|滚动|打开|启动|关闭|关掉|切到|切换|最小化|最大化|看屏|截图|帮我点|帮我输|发消息|发一条)/i;

export function shouldRouteToCuaLoop(prompt: string): boolean {
  const trimmed = String(prompt ?? "").trim();
  if (!trimmed) return false;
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

function readPngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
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

function psQuote(value: string): string {
  return value.replace(/'/g, "''");
}

function compressPngToJpegWindows(
  pngBuf: Buffer,
  tmpDir: string,
  crosshair: { nx: number; ny: number } | null,
  signal?: AbortSignal,
): Promise<{ buf: Buffer; mime: "image/jpeg" | "image/png" }> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ buf: pngBuf, mime: "image/png" });
      return;
    }
    const rand = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const tmpPng = path.join(tmpDir, `_cua_tmp_${rand}.png`);
    const tmpJpg = path.join(tmpDir, `_cua_tmp_${rand}.jpg`);
    const cleanup = () => {
      fs.rmSync(tmpPng, { force: true });
      fs.rmSync(tmpJpg, { force: true });
    };
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      fs.writeFileSync(tmpPng, pngBuf);
    } catch {
      cleanup();
      resolve({ buf: pngBuf, mime: "image/png" });
      return;
    }

    const drawScript = crosshair
      ? `$cx=[int]([Math]::Round(${crosshair.nx.toFixed(6)}*$nw)); $cy=[int]([Math]::Round(${crosshair.ny.toFixed(6)}*$nh)); $pen=New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(240,255,36,36),2); $g.DrawEllipse($pen,$cx-12,$cy-12,24,24); $g.DrawLine($pen,$cx-18,$cy,$cx+18,$cy); $g.DrawLine($pen,$cx,$cy-18,$cx,$cy+18); $pen.Dispose();`
      : "";
    const psCmd =
      `Add-Type -AssemblyName System.Drawing; ` +
      `$img=[System.Drawing.Image]::FromFile('${psQuote(tmpPng)}'); ` +
      `$nw=[Math]::Min(1280,$img.Width); $nh=[int]([Math]::Round($img.Height*$nw/$img.Width)); ` +
      `$bmp=New-Object System.Drawing.Bitmap($nw,$nh); ` +
      `$g=[System.Drawing.Graphics]::FromImage($bmp); ` +
      `$g.InterpolationMode=[System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic; ` +
      `$g.DrawImage($img,0,0,$nw,$nh); ` +
      drawScript +
      `$codec=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders()|Where-Object{$_.MimeType -eq 'image/jpeg'}; ` +
      `$ep=New-Object System.Drawing.Imaging.EncoderParameters(1); ` +
      `$ep.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality,75L); ` +
      `$bmp.Save('${psQuote(tmpJpg)}',$codec,$ep); ` +
      `$g.Dispose(); $bmp.Dispose(); $img.Dispose();`;

    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psCmd],
      { windowsHide: true, timeout: 4000, ...(signal ? { signal } : {}) },
      (err) => {
        try {
          if (err || !fs.existsSync(tmpJpg)) {
            resolve({ buf: pngBuf, mime: "image/png" });
            return;
          }
          const jpgBuf = fs.readFileSync(tmpJpg);
          resolve(jpgBuf.length > 0 ? { buf: jpgBuf, mime: "image/jpeg" } : { buf: pngBuf, mime: "image/png" });
        } catch {
          resolve({ buf: pngBuf, mime: "image/png" });
        } finally {
          cleanup();
        }
      },
    );
  });
}

function extractPngFromEnvelope(env: DesktopEnvelope): Buffer | null {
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

function detectMentionedAppAliases(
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

function findMatchingWindowDetailed(
  data: unknown,
  aliases: string[],
): { id: string; title: string; isFocused: boolean; minimized: boolean } | null {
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
      return {
        id,
        title: title || app,
        isFocused: rec.is_focused === true,
        minimized: rec.minimized === true,
      };
    }
  }
  return null;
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

async function callCuaVisionModel(
  llmConfig: LlmConfig,
  imgMime: "image/jpeg" | "image/png",
  base64Img: string,
  vlmPrompt: string,
  signal?: AbortSignal,
  vlmTimeoutMs = 25_000,
): Promise<{ content: string; input: number; output: number; total: number }> {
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
        max_tokens: 512,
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
        generationConfig: { temperature: 0.1, maxOutputTokens: 512 },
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
        max_tokens: 1024,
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
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const content = (data.content ?? [])
      .filter((b) => b && typeof b === "object" && (b.type === "text" || typeof b.text === "string"))
      .map((b) => String(b.text ?? ""))
      .join("");
    const input = Number(data.usage?.input_tokens ?? 0);
    const output = Number(data.usage?.output_tokens ?? 0);
    return { content, input, output, total: input + output };
  }

  if (llmConfig.api === "google-generative-ai") {
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    };
    const content = (data.candidates?.[0]?.content?.parts ?? [])
      .map((p) => String(p?.text ?? ""))
      .join("");
    const input = Number(data.usageMetadata?.promptTokenCount ?? 0);
    const output = Number(data.usageMetadata?.candidatesTokenCount ?? 0);
    const total = Number(data.usageMetadata?.totalTokenCount ?? input + output);
    return { content, input, output, total };
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const content = String(data.choices?.[0]?.message?.content ?? "");
  const input = Number(data.usage?.prompt_tokens ?? 0);
  const output = Number(data.usage?.completion_tokens ?? 0);
  const total = Number(data.usage?.total_tokens ?? input + output);
  return { content, input, output, total };
}

export async function runCuaDesktopLoop(
  prompt: string,
  options: CuaLoopOptions,
): Promise<CuaLoopResult> {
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

  let cachedBounds: ScreenBounds | null = null;
  let lastClick: { x: number; y: number } | null = null;
  const launchCounts = new Map<string, number>();
  const clickCoords: Array<{ x: number; y: number }> = [];
  let consecutiveErrors = 0;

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
  // Generic pre-loop auto-focus: if the mentioned app is already running in the background or minimized,
  // bring it to the foreground once via HardPermissionGate before screenshot #1 (saves 2-3 VLM steps).
  const mentionedApp = detectMentionedAppAliases(prompt);
  if (mentionedApp) {
    try {
      const listRes = await runner.run("list-windows", [], { signal: runSignal });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (listRes.aborted) return abortResult();
      if (listRes.ok) {
        const win = findMatchingWindowDetailed(listRes.data, mentionedApp.aliases);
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
          }
        }
      }
    } catch {
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      // Non-fatal: continue to normal screenshot loop
    }
  }

  for (let stepIdx = 1; stepIdx <= maxSteps; stepIdx += 1) {
    if (isUserAbort(signal)) return abortResult();
    if (isDeadlineExceeded()) return timeoutResult();

    const shotEnv = await runner.run("screenshot", [], { signal: runSignal });
    if (isUserAbort(signal)) return abortResult();
    if (isDeadlineExceeded()) return timeoutResult();
    if (shotEnv.aborted) return abortResult();
    const pngBuf = extractPngFromEnvelope(shotEnv);
    if (!pngBuf) {
      return {
        ok: false,
        model,
        assistantText: "截图失败，无法继续看屏操作。",
        steps,
        usage,
        toolEvents,
        error: shotEnv.error?.code ?? "SCREENSHOT_FAILED",
      };
    }

    if (!cachedBounds) {
      const dims = readPngDimensions(pngBuf) ?? { width: 1920, height: 1080 };
      let bounds: ScreenBounds = { x: 0, y: 0, width: dims.width, height: dims.height };
      try {
        const displays = await runner.run("list-displays", [], { signal: runSignal });
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        if (displays.aborted) return abortResult();
        if (displays.ok && Array.isArray(displays.data)) {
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
        if (isUserAbort(signal)) return abortResult();
        if (isDeadlineExceeded()) return timeoutResult();
        // Fallback to screenshot PNG dimensions
      }
      cachedBounds = bounds;
    }

    const crosshairNorm =
      lastClick && cachedBounds
        ? {
            nx: Math.max(0, Math.min(1, (lastClick.x - cachedBounds.x) / Math.max(1, cachedBounds.width))),
            ny: Math.max(0, Math.min(1, (lastClick.y - cachedBounds.y) / Math.max(1, cachedBounds.height))),
          }
        : null;

    let imgBuf = pngBuf;
    let imgMime: "image/jpeg" | "image/png" = "image/png";
    if (process.platform === "win32" && options.compressJpeg !== false && pngBuf.length > 20_000) {
      const compressed = await compressPngToJpegWindows(pngBuf, tmpDir, crosshairNorm, runSignal);
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      imgBuf = compressed.buf;
      imgMime = compressed.mime;
    }

    const vlmPrompt = [
      `任务：${prompt}`,
      `已执行：\n${formatRecentSteps(steps)}`,
      "坐标：左上(0,0)到右下(1000,1000)。红十字是上次点击落点。",
      "严格只输出1行JSON（不要markdown），仅限以下动作：",
      '{"action":"launch","app":"notepad","reason":"..."}',
      '{"action":"click","x":500,"y":500,"reason":"..."}',
      '{"action":"double_click","x":500,"y":500,"reason":"..."}',
      '{"action":"type","text":"...","x":500,"y":500,"enter":false,"reason":"..."}',
      '{"action":"key","key":"ctrl+a","reason":"..."}',
      '{"action":"wait","ms":800,"reason":"..."}',
      '{"action":"done","summary":"..."}',
      "提醒：若目标软件不在画面上，优先用 launch 唤起，不要反复点击桌面或任务栏图标。",
      "发送消息规范：聊天输入框在窗口最底部（发送按钮正上方空白处），不要点到上方历史消息区或顶部搜索栏；首次输入文字请用 enter:false，下一帧截图亲眼确认文字已出现在底部输入框后，再点击发送按钮或按回车。",
      "严禁幻觉报done：只有当前最新截图里亲眼看到目标已真正达成（例如聊天记录最底部已出现刚发出的消息气泡），才允许输出 done！若未看到，请根据红十字落点调整坐标重试。",
    ].join("\n");

    const vlmT0 = Date.now();
    let rawContent = "";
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
        return { ok: false, model, assistantText: `视觉模型连续出错：${msg}`, steps, usage, toolEvents, error: msg };
      }
      continue;
    }
    const vlmMs = Date.now() - vlmT0;

    if (isUserAbort(signal)) return abortResult();
    if (isDeadlineExceeded()) return timeoutResult();
    const parsed = parseJsonObject(rawContent);
    const action = typeof parsed?.action === "string" ? parsed.action.trim().toLowerCase() : "";
    const reason = typeof parsed?.reason === "string" ? parsed.reason.trim() : undefined;
    if (!parsed || !action) {
      steps.push({ step: stepIdx, action: "parse", ok: false, error: "INVALID_JSON", vlmMs, actionMs: 0 });
      consecutiveErrors += 1;
      if (consecutiveErrors >= 2) {
        return {
          ok: false,
          model,
          assistantText: "模型返回格式异常，已停止。",
          steps,
          usage,
          toolEvents,
          error: `INVALID_JSON:${rawContent.slice(0, 120)}`,
        };
      }
      continue;
    }

    if (action === "done") {
      const summary = typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : reason || "操作已完成。";
      steps.push({ step: stepIdx, action: "done", ok: true, vlmMs, actionMs: 0, reason: summary });
      return { ok: true, model, assistantText: summary, steps, usage, toolEvents };
    }

    const actT0 = Date.now();
    if (action === "wait") {
      const ms = Math.max(100, Math.min(2000, Math.round(Number(parsed.ms ?? 600))));
      const slept = await abortableSleep(Math.min(ms, remainingMs()), runSignal);
      if (!slept) {
        if (isUserAbort(signal)) return abortResult();
        return timeoutResult();
      }
      steps.push({ step: stepIdx, action: "wait", ok: true, vlmMs, actionMs: Date.now() - actT0, reason });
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
      steps.push({ step: stepIdx, action: "launch", app, ok: status.ok, error: status.error, blocked: status.blocked, aborted: status.aborted, vlmMs, actionMs: Date.now() - actT0, reason });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (status.aborted) return abortResult();
      if (status.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      consecutiveErrors = status.ok ? 0 : consecutiveErrors + 1;
      if (consecutiveErrors >= 2) {
        return { ok: false, model, assistantText: `打开 ${app} 失败：${status.error}`, steps, usage, toolEvents, error: status.error };
      }
      continue;
    }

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
      const { x: px, y: py } = mapNormalizedToScreenCoords(normX, normY, cachedBounds);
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
      steps.push({ step: stepIdx, action, x: px, y: py, ok: status.ok, error: status.error, blocked: status.blocked, aborted: status.aborted, vlmMs, actionMs: Date.now() - actT0, reason });
      if (status.ok) lastClick = { x: px, y: py };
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
        const mapped = mapNormalizedToScreenCoords(Number(parsed.x), Number(parsed.y), cachedBounds);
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
      });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (finalStatus.aborted) return abortResult();
      if (finalStatus.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${finalStatus.error}`, steps, usage, toolEvents, error: finalStatus.error };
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
      steps.push({ step: stepIdx, action: "key", key, ok: status.ok, error: status.error, blocked: status.blocked, aborted: status.aborted, vlmMs, actionMs: Date.now() - actT0, reason });
      if (isUserAbort(signal)) return abortResult();
      if (isDeadlineExceeded()) return timeoutResult();
      if (status.aborted) return abortResult();
      if (status.blocked) {
        return { ok: false, blocked: true, model, assistantText: `操作已被权限闸门拦截：${status.error}`, steps, usage, toolEvents, error: status.error };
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
