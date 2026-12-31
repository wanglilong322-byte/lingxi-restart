import type { DesktopActionRequest } from "../gate/types.ts";

export interface CompiledDesktopAction {
  command: string;
  args: string[];
  stdin?: string;
}

export const PHYSICAL_HEADED_COMMANDS: ReadonlySet<string> = new Set([
  "focus-window",
  "mouse-click",
  "mouse-move",
  "mouse-down",
  "mouse-up",
  "mouse-wheel",
  "hover",
  "drag",
  "double-click",
  "triple-click",
  "press",
  "key-down",
  "key-up",
  "clipboard-set",
  "clipboard-clear",
]);

export const WINDOW_TARGETED_COMMANDS: ReadonlySet<string> = new Set([
  "focus-window",
  "snapshot",
  "screenshot",
  "find",
  "wait",
  "resize-window",
  "move-window",
  "minimize",
  "maximize",
  "restore",
]);

export const REF_TARGETED_COMMANDS: ReadonlySet<string> = new Set([
  "click",
  "double-click",
  "triple-click",
  "right-click",
  "focus",
  "clear",
  "type",
  "set-value",
]);

export const COORDINATE_COMMANDS: ReadonlySet<string> = new Set([
  "click",
  "double-click",
  "mouse-click",
  "mouse-move",
  "hover",
  "mouse-wheel",
]);

const FLAGS_WITH_VALUE: ReadonlySet<string> = new Set([
  "--button",
  "--count",
  "--modifiers",
  "--session",
  "--agent-id",
  "--trace",
  "--screenshot",
  "--window-id",
  "--window-xy",
  "--xy",
  "--app",
  "--title",
  "--wait-timeout",
  "--wait-for",
  "--wait-for-gone",
  "-w",
  "--timeout",
  "--timeout-ms",
  "--interval-ms",
  "--arg",
  "--env",
  "--cwd",
  "--cdp",
  "--ref",
  "--image",
  "--file-url",
]);

const NUMERIC_TOKEN_RE = /^-?\d+(?:\.\d+)?$/;
const PAIR_TOKEN_RE = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/;
const WINDOW_ID_RE = /^w-\d+$/i;

function hasFlag(args: string[], flag: string): boolean {
  const lower = flag.toLowerCase();
  const prefix = `${lower}=`;
  return args.some((arg) => {
    const a = String(arg ?? "").trim().toLowerCase();
    return a === lower || a.startsWith(prefix);
  });
}

function hasRefArg(args: string[]): boolean {
  return args.some((arg) => {
    const a = String(arg ?? "").trim();
    return a.startsWith("@") || a.toLowerCase() === "--ref" || a.toLowerCase().startsWith("--ref=");
  });
}

function hasNonFlagArg(args: string[]): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i] ?? "").trim();
    if (!a) continue;
    if (a.startsWith("-")) {
      const eqIdx = a.indexOf("=");
      if (eqIdx === -1 && FLAGS_WITH_VALUE.has(a.toLowerCase())) {
        i += 1;
      }
      continue;
    }
    return true;
  }
  return false;
}

function formatXyArgs(x: number, y: number): string[] {
  const rx = Math.round(x);
  const ry = Math.round(y);
  // agent-desktop mouse-click --help: write negative X with = (--xy=-100,50)
  if (rx < 0) {
    return [`--xy=${rx},${ry}`];
  }
  return ["--xy", `${rx},${ry}`];
}

function extractCoordinateArgs(args: string[]): {
  found: boolean;
  x?: number;
  y?: number;
  remaining: string[];
} {
  const consumed = new Set<number>();
  let x: number | undefined;
  let y: number | undefined;

  // Priority (b): --x <num> / --y <num> (or --x=<num> / --y=<num>)
  for (let i = 0; i < args.length; i += 1) {
    const raw = String(args[i] ?? "").trim();
    const lower = raw.toLowerCase();
    if (lower === "--x" && i + 1 < args.length && NUMERIC_TOKEN_RE.test(String(args[i + 1] ?? "").trim())) {
      x = Number(String(args[i + 1]).trim());
      consumed.add(i);
      consumed.add(i + 1);
      i += 1;
    } else if (lower.startsWith("--x=")) {
      const val = raw.slice(4).trim();
      if (NUMERIC_TOKEN_RE.test(val)) {
        x = Number(val);
        consumed.add(i);
      }
    } else if (lower === "--y" && i + 1 < args.length && NUMERIC_TOKEN_RE.test(String(args[i + 1] ?? "").trim())) {
      y = Number(String(args[i + 1]).trim());
      consumed.add(i);
      consumed.add(i + 1);
      i += 1;
    } else if (lower.startsWith("--y=")) {
      const val = raw.slice(4).trim();
      if (NUMERIC_TOKEN_RE.test(val)) {
        y = Number(val);
        consumed.add(i);
      }
    }
  }

  if (x !== undefined && y !== undefined && Number.isFinite(x) && Number.isFinite(y)) {
    const remaining = args.filter((_, idx) => !consumed.has(idx));
    return { found: true, x, y, remaining };
  }

  // Priority (d): bare coordinate tokens in args (skipping values of value-taking flags)
  const bareNumericIndices: Array<{ index: number; value: number }> = [];
  for (let i = 0; i < args.length; i += 1) {
    if (consumed.has(i)) continue;
    const raw = String(args[i] ?? "").trim();
    if (!raw) continue;
    if (raw.startsWith("-")) {
      const lower = raw.toLowerCase();
      if (lower.includes("=")) {
        continue;
      }
      // Check if it's a negative number rather than a flag
      if (!NUMERIC_TOKEN_RE.test(raw) && !PAIR_TOKEN_RE.test(raw)) {
        if (FLAGS_WITH_VALUE.has(lower)) {
          i += 1;
        }
        continue;
      }
    }
    const pairMatch = raw.match(PAIR_TOKEN_RE);
    if (pairMatch) {
      const px = Number(pairMatch[1]);
      const py = Number(pairMatch[2]);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        consumed.add(i);
        const remaining = args.filter((_, idx) => !consumed.has(idx));
        return { found: true, x: px, y: py, remaining };
      }
    }
    if (NUMERIC_TOKEN_RE.test(raw)) {
      bareNumericIndices.push({ index: i, value: Number(raw) });
    }
  }

  if (bareNumericIndices.length >= 2) {
    const first = bareNumericIndices[0];
    const second = bareNumericIndices[1];
    consumed.add(first.index);
    consumed.add(second.index);
    const remaining = args.filter((_, idx) => !consumed.has(idx));
    return { found: true, x: first.value, y: second.value, remaining };
  }

  return { found: false, remaining: [...args] };
}

/**
 * Pure intent-to-CLI normalizer run BEFORE HardPermissionGate.classify()
 * so structured intent fields (x/y, windowId, key, targetRef, text) can never
 * bypass security classification.
 */
export function normalizeDesktopIntent(
  req: DesktopActionRequest,
  aliases: Readonly<Record<string, string>> = {},
): CompiledDesktopAction {
  const rawCmd = String(req.command ?? "").trim().toLowerCase();
  let command = aliases[rawCmd] ?? rawCmd;
  let args = [...(req.args ?? [])];
  let stdin: string | undefined;

  // 2. Coordinate-Intent Normalization
  if (
    COORDINATE_COMMANDS.has(command) &&
    !hasRefArg(args) &&
    !hasFlag(args, "--window-xy") &&
    !req.targetRef?.trim().startsWith("@")
  ) {
    const hasStructCoords =
      typeof req.x === "number" &&
      typeof req.y === "number" &&
      Number.isFinite(req.x) &&
      Number.isFinite(req.y);

    if (hasStructCoords) {
      const wasDoubleClick = command === "double-click";
      if (command === "click" || wasDoubleClick) {
        command = "mouse-click";
      }
      // Strip any conflicting --x/--y/--xy flags before appending structured coords
      const cleaned: string[] = [];
      for (let i = 0; i < args.length; i += 1) {
        const lower = String(args[i] ?? "").trim().toLowerCase();
        if (lower === "--x" || lower === "--y" || lower === "--xy") {
          i += 1;
          continue;
        }
        if (lower.startsWith("--x=") || lower.startsWith("--y=") || lower.startsWith("--xy=")) {
          continue;
        }
        cleaned.push(args[i]);
      }
      args = [...cleaned, ...formatXyArgs(req.x!, req.y!)];
      if (wasDoubleClick && !hasFlag(args, "--count")) {
        args.push("--count", "2");
      }
    } else if (!hasFlag(args, "--xy")) {
      const extracted = extractCoordinateArgs(args);
      if (extracted.found && extracted.x !== undefined && extracted.y !== undefined) {
        const wasDoubleClick = command === "double-click";
        if (command === "click" || wasDoubleClick) {
          command = "mouse-click";
        }
        args = [...extracted.remaining, ...formatXyArgs(extracted.x, extracted.y)];
        if (wasDoubleClick && !hasFlag(args, "--count")) {
          args.push("--count", "2");
        }
      }
    } else if (command === "double-click") {
      command = "mouse-click";
      if (!hasFlag(args, "--count")) {
        args.push("--count", "2");
      }
    }
  }

  // 3. Window-ID Intent Binding
  if (WINDOW_TARGETED_COMMANDS.has(command)) {
    const rewritten: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const token = String(args[i] ?? "").trim();
      const prev = i > 0 ? String(args[i - 1] ?? "").trim().toLowerCase() : "";
      if (prev !== "--window-id" && WINDOW_ID_RE.test(token)) {
        rewritten.push("--window-id", token);
      } else {
        rewritten.push(args[i]);
      }
    }
    args = rewritten;

    const structWindowId = req.windowId?.trim();
    if (structWindowId && !hasFlag(args, "--window-id")) {
      args = ["--window-id", structWindowId, ...args];
    }
  }

  // 4. App / Key / Ref / Text Intent Binding
  if (command === "launch" || command === "close-app") {
    if (!hasNonFlagArg(args) && req.targetApp?.trim()) {
      args.push(req.targetApp.trim());
    }
  } else if (command === "press") {
    if (req.key?.trim() && !hasNonFlagArg(args)) {
      args.push(req.key.trim());
    }
  } else if (REF_TARGETED_COMMANDS.has(command)) {
    const refPresent = args.some((a) => String(a ?? "").trim().startsWith("@"));
    if (!refPresent && req.targetRef?.trim().startsWith("@")) {
      args.unshift(req.targetRef.trim());
    }
    if (
      (command === "type" || command === "set-value") &&
      typeof req.text === "string" &&
      req.text.length > 0 &&
      !args.includes(req.text)
    ) {
      args.push(req.text);
    }
  } else if (command === "clipboard-set") {
    if (typeof req.text === "string" && req.text.length > 0) {
      if (!hasFlag(args, "--stdin")) {
        args.push("--stdin");
      }
      stdin = req.text;
    }
  }

  return {
    command,
    args,
    ...(stdin !== undefined ? { stdin } : {}),
  };
}

/**
 * Single-Policy-Authority delivery flag injection.
 * Runs ONLY AFTER HardPermissionGate.evaluate() returns allowed: true.
 */
export function applyApprovedDeliveryFlags(
  compiled: CompiledDesktopAction,
  opts: { fullDesktopControl: boolean; confirmed?: boolean },
): CompiledDesktopAction {
  const args = [...compiled.args];

  if (opts.fullDesktopControl && PHYSICAL_HEADED_COMMANDS.has(compiled.command)) {
    const explicitHeadlessWindowClick =
      compiled.command === "mouse-click" &&
      hasFlag(args, "--window-id") &&
      hasFlag(args, "--window-xy");
    const explicitHeadlessWindowPress =
      compiled.command === "press" &&
      (hasFlag(args, "--window-id") || hasFlag(args, "--app"));

    if (!explicitHeadlessWindowClick && !explicitHeadlessWindowPress && !hasFlag(args, "--headed")) {
      args.unshift("--headed");
    }
  }

  if (compiled.command === "press") {
    if ((opts.fullDesktopControl || opts.confirmed) && !hasFlag(args, "--force")) {
      const headedIdx = args.findIndex((a) => String(a ?? "").trim().toLowerCase() === "--headed");
      if (headedIdx >= 0) {
        args.splice(headedIdx + 1, 0, "--force");
      } else {
        args.unshift("--force");
      }
    }
  }

  return {
    ...compiled,
    args,
  };
}
