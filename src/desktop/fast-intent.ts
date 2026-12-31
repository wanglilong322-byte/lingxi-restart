import type { HardPermissionGate } from "../gate/hard-gate.ts";
import type { DesktopRunner } from "../gate/types.ts";
import { APP_NAME_ALIASES } from "./win-app-launch.ts";

export type FastDesktopIntent =
  | { kind: "cancel" }
  | { kind: "launch"; appName: string; aliases: string[] }
  | { kind: "close"; appName: string; aliases: string[] };

export interface FastIntentToolEvent {
  toolName: string;
  args: Record<string, unknown>;
  isError: boolean;
}

export interface FastIntentOutcome {
  ok: boolean;
  aborted?: boolean;
  cancelled?: boolean;
  assistantText: string;
  toolEvents: FastIntentToolEvent[];
}

const CANCEL_RE = /^(?:取消|停止|停下|停一下|别动了|算了|终止任务?)[。！!?.？\s]*$/;
const LAUNCH_RE =
  /^(?:请|帮我|麻烦|给我)?(?:把\s*([^\s，,。！!？?；;]+?)\s*(?:给我)?(?:打开|启动|拉起|切出来|唤起|唤醒)|(?:打开|启动|运行|拉起|切到|切换到|唤起|唤醒)\s*(?:一下)?\s*([^\s，,。！!？?；;]+?))(?:吧|呀|啊|一下)?[。！!?.？\s]*$/;
const CLOSE_RE =
  /^(?:请|帮我|麻烦|给我)?(?:把\s*([^\s，,。！!？?；;]+?)\s*(?:给我)?(?:关闭|关掉|退出|叉掉)|(?:关闭|关掉|退出|叉掉)\s*(?:一下)?\s*([^\s，,。！!？?；;]+?))(?:吧|呀|啊|一下)?[。！!?.？\s]*$/;
const FOLLOW_UP_CLAUSE_RE = /[，,。；;]|(?:然后|并|再|发|输|写|搜|查|点|看|关|删|聊|找|问|说)/;

function resolveKnownApp(rawName: string): { appName: string; aliases: string[] } | null {
  const cleaned = rawName.trim().replace(/\.(exe|lnk)$/i, "");
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  // Direct alias table key lookup
  const direct = APP_NAME_ALIASES[lower];
  if (direct && direct.length > 0) {
    return { appName: direct[0], aliases: [...new Set([cleaned, ...direct])] };
  }

  // Reverse lookup against alias values (exact case-insensitive match)
  for (const [key, list] of Object.entries(APP_NAME_ALIASES)) {
    if (list.some((item) => item.toLowerCase() === lower)) {
      return { appName: list[0] ?? key, aliases: [...new Set([cleaned, key, ...list])] };
    }
  }
  return null;
}

export function parseFastDesktopIntent(prompt: string): FastDesktopIntent | null {
  const trimmed = String(prompt ?? "").trim();
  if (!trimmed) return null;

  if (CANCEL_RE.test(trimmed)) {
    return { kind: "cancel" };
  }

  const launchMatch = LAUNCH_RE.exec(trimmed);
  if (launchMatch) {
    const rawApp = (launchMatch[1] ?? launchMatch[2] ?? "").trim();
    if (rawApp && !FOLLOW_UP_CLAUSE_RE.test(rawApp)) {
      const known = resolveKnownApp(rawApp);
      if (known) {
        return { kind: "launch", appName: known.appName, aliases: known.aliases };
      }
    }
  }

  const closeMatch = CLOSE_RE.exec(trimmed);
  if (closeMatch) {
    const rawApp = (closeMatch[1] ?? closeMatch[2] ?? "").trim();
    if (rawApp && !/[，,。；;]|(?:然后|并|再|发|输|写|搜|查|点|看|删|聊|找|问|说)/.test(rawApp)) {
      const known = resolveKnownApp(rawApp);
      if (known) {
        return { kind: "close", appName: known.appName, aliases: known.aliases };
      }
    }
  }

  return null;
}

interface WindowSummary {
  id: string;
  title: string;
  appName: string;
  isFocused: boolean;
  minimized: boolean;
}

function extractWindows(data: unknown): WindowSummary[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { windows?: unknown }).windows)
      ? (data as { windows: unknown[] }).windows
      : [];
  const out: WindowSummary[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const w = item as Record<string, unknown>;
    const id = typeof w.id === "string" ? w.id.trim() : "";
    if (!id) continue;
    const title = typeof w.title === "string" ? w.title.trim() : "";
    const appName =
      typeof w.app_name === "string"
        ? w.app_name.trim()
        : typeof w.app === "string"
          ? w.app.trim()
          : "";
    out.push({
      id,
      title,
      appName,
      isFocused: Boolean(w.is_focused),
      minimized: Boolean(w.minimized),
    });
  }
  return out;
}

function findMatchingWindow(windows: WindowSummary[], aliases: string[]): WindowSummary | undefined {
  const needles = aliases
    .map((a) => a.trim().toLowerCase().replace(/\.exe$/i, ""))
    .filter((a) => a.length > 0);
  // Prefer exact app_name stem or exact title match first
  for (const w of windows) {
    const appStem = w.appName.toLowerCase().replace(/\.exe$/i, "");
    const titleLower = w.title.toLowerCase();
    if (needles.some((n) => appStem === n || titleLower === n)) {
      return w;
    }
  }
  // Substring match fallback for longer tokens
  for (const w of windows) {
    const appStem = w.appName.toLowerCase().replace(/\.exe$/i, "");
    const titleLower = w.title.toLowerCase();
    if (
      needles.some(
        (n) => n.length >= 2 && (appStem.includes(n) || titleLower.includes(n)),
      )
    ) {
      return w;
    }
  }
  return undefined;
}

export async function executeFastDesktopIntent(
  intent: Exclude<FastDesktopIntent, { kind: "cancel" }>,
  deps: {
    gate: HardPermissionGate;
    runner: DesktopRunner;
    signal?: AbortSignal;
  },
): Promise<FastIntentOutcome> {
  const { gate, runner, signal } = deps;
  const toolEvents: FastIntentToolEvent[] = [];

  if (signal?.aborted) {
    return {
      ok: false,
      aborted: true,
      assistantText: "已停止当前任务。",
      toolEvents,
    };
  }

  if (intent.kind === "close") {
    const res = await gate.execute(
      {
        command: "close-app",
        args: [intent.appName],
        targetApp: intent.appName,
        source: "fast-intent",
        signal,
      },
      runner,
    );
    toolEvents.push({
      toolName: "desktop_act",
      args: { command: "close-app", targetApp: intent.appName },
      isError: Boolean(!res.decision.allowed || !res.result?.ok || res.result?.aborted),
    });
    if (signal?.aborted || res.result?.aborted) {
      return { ok: false, aborted: true, assistantText: "已停止当前任务。", toolEvents };
    }
    if (!res.decision.allowed) {
      return { ok: false, assistantText: `关闭 ${intent.appName} 已被权限闸门拦截。`, toolEvents };
    }
    return {
      ok: Boolean(res.result?.ok),
      assistantText: res.result?.ok
        ? `已关闭 ${intent.appName}。`
        : `关闭 ${intent.appName} 未成功。`,
      toolEvents,
    };
  }

  // Fast launch / focus path
  const list1 = await gate.execute(
    {
      command: "list-windows",
      source: "fast-intent",
      signal,
    },
    runner,
  );
  toolEvents.push({
    toolName: "desktop_observe",
    args: { command: "list-windows" },
    isError: Boolean(!list1.decision.allowed || !list1.result?.ok || list1.result?.aborted),
  });
  if (signal?.aborted || list1.result?.aborted) {
    return { ok: false, aborted: true, assistantText: "已停止当前任务。", toolEvents };
  }

  const existing = list1.result?.ok
    ? findMatchingWindow(extractWindows(list1.result.data), intent.aliases)
    : undefined;
  if (existing) {
    if (existing.isFocused && !existing.minimized) {
      return {
        ok: true,
        assistantText: `已在当前界面打开 ${intent.appName}。`,
        toolEvents,
      };
    }
    const focusRes = await gate.execute(
      {
        command: "focus-window",
        windowId: existing.id,
        targetWindow: existing.title || intent.appName,
        targetApp: intent.appName,
        source: "fast-intent",
        signal,
      },
      runner,
    );
    toolEvents.push({
      toolName: "desktop_act",
      args: { command: "focus-window", windowId: existing.id, targetApp: intent.appName },
      isError: Boolean(!focusRes.decision.allowed || !focusRes.result?.ok || focusRes.result?.aborted),
    });
    if (signal?.aborted || focusRes.result?.aborted) {
      return { ok: false, aborted: true, assistantText: "已停止当前任务。", toolEvents };
    }
    if (!focusRes.decision.allowed) {
      return { ok: false, assistantText: `切换 ${intent.appName} 已被权限闸门拦截。`, toolEvents };
    }
    const visibleFallback =
      !focusRes.result?.ok &&
      focusRes.result?.errorCode === "NOT_DELIVERED" &&
      !existing.minimized;
    return {
      ok: Boolean(focusRes.result?.ok) || visibleFallback,
      assistantText:
        focusRes.result?.ok || visibleFallback
          ? `已切换到 ${intent.appName}。`
          : `未能切换到 ${intent.appName}。`,
      toolEvents,
    };
  }

  const launchRes = await gate.execute(
    {
      command: "launch",
      args: [intent.appName],
      targetApp: intent.appName,
      source: "fast-intent",
      signal,
    },
    runner,
  );
  toolEvents.push({
    toolName: "desktop_act",
    args: { command: "launch", targetApp: intent.appName },
    isError: Boolean(!launchRes.decision.allowed || !launchRes.result?.ok || launchRes.result?.aborted),
  });
  if (signal?.aborted || launchRes.result?.aborted) {
    return { ok: false, aborted: true, assistantText: "已停止当前任务。", toolEvents };
  }
  if (!launchRes.decision.allowed) {
    return { ok: false, assistantText: `打开 ${intent.appName} 已被权限闸门拦截。`, toolEvents };
  }
  if (!launchRes.result?.ok) {
    const errMsg = launchRes.result?.error?.message || "未找到或启动失败";
    return { ok: false, assistantText: `未能打开 ${intent.appName}：${errMsg}`, toolEvents };
  }

  // Wait briefly for window appearance & focus it once (best-effort)
  await gate.execute(
    {
      command: "wait",
      args: ["--window", intent.appName, "--timeout", "4000"],
      source: "fast-intent",
      signal,
    },
    runner,
  );
  if (signal?.aborted) {
    return { ok: false, aborted: true, assistantText: "已停止当前任务。", toolEvents };
  }

  const list2 = await gate.execute(
    {
      command: "list-windows",
      source: "fast-intent",
      signal,
    },
    runner,
  );
  if (signal?.aborted || list2.result?.aborted) {
    return { ok: false, aborted: true, assistantText: "已停止当前任务。", toolEvents };
  }

  const opened = list2.result?.ok
    ? findMatchingWindow(extractWindows(list2.result.data), intent.aliases)
    : undefined;
  if (opened) {
    await gate.execute(
      {
        command: "focus-window",
        windowId: opened.id,
        targetWindow: opened.title || intent.appName,
        targetApp: intent.appName,
        source: "fast-intent",
        signal,
      },
      runner,
    );
  }

  return {
    ok: true,
    assistantText: `已打开 ${intent.appName}。`,
    toolEvents,
  };
}
