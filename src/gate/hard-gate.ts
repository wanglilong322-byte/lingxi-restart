import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  applyApprovedDeliveryFlags,
  normalizeDesktopIntent,
} from "../desktop/action-compiler.ts";
import {
  attachReceipt,
  buildAbortedEnvelope,
} from "../desktop/agent-desktop-client.ts";
import type {
  ActionTier,
  AuditLogEntry,
  DesktopActionRequest,
  DesktopEnvelope,
  DesktopRunner,
  GateDecision,
  GatePolicy,
} from "./types.ts";

export const DEFAULT_AUDIT_LOG_PATH = "F:\\新灵犀-新起跑\\logs\\gate-audit.jsonl";

export const TIER0_COMMANDS: ReadonlySet<string> = new Set([
  "status",
  "version",
  "permissions",
  "list-apps",
  "list-windows",
  "list-displays",
  "list-surfaces",
  "list-notifications",
  "snapshot",
  "find",
  "get",
  "is",
  "wait",
  "skills",
]);

export const TIER1_COMMANDS: ReadonlySet<string> = new Set([
  "click",
  "double-click",
  "triple-click",
  "right-click",
  "type",
  "set-value",
  "clear",
  "focus",
  "select",
  "toggle",
  "check",
  "uncheck",
  "expand",
  "collapse",
  "scroll",
  "scroll-to",
  "hover",
  "press",
  "focus-window",
  "resize-window",
  "move-window",
  "minimize",
  "maximize",
  "restore",
  "screenshot",
  "clipboard-get",
  "launch",
]);

export const TIER2_COMMANDS: ReadonlySet<string> = new Set([
  "close-app",
  "open-system-surface",
  "dismiss-notification",
  "dismiss-all-notifications",
  "notification-action",
  "clipboard-set",
  "clipboard-clear",
  "drag",
  "mouse-move",
  "mouse-click",
  "mouse-wheel",
  "key-down",
  "key-up",
  "mouse-down",
  "mouse-up",
  "batch",
  "sandbox",
  "session",
  "trace",
  "cursor-overlay",
]);

export const COMMAND_ALIASES: Readonly<Record<string, string>> = {
  "launch-app": "launch",
  "open-app": "launch",
  close: "close-app",
  "quit-app": "close-app",
  "close-window": "close-app",
};

export const DANGEROUS_LAUNCH_TARGETS: ReadonlySet<string> = new Set([
  "cmd",
  "powershell",
  "pwsh",
  "wscript",
  "cscript",
  "mshta",
  "regedit",
  "reg",
  "taskkill",
  "shutdown",
  "format",
  "diskpart",
  "bcdedit",
  "sc",
  "net",
  "netsh",
  "runas",
]);

const LAUNCH_FLAGS_WITH_VALUE: ReadonlySet<string> = new Set([
  "--timeout",
  "--arg",
  "--env",
  "--cwd",
  "--session",
  "--agent-id",
  "--screenshot",
  "--trace",
  "--cdp",
  "--wait-for",
  "--wait-for-gone",
  "--wait-timeout",
  "-w",
]);

export const FULL_CONTROL_EXTRA_COMMANDS: ReadonlySet<string> = new Set([
  "close-app",
  "open-system-surface",
  "dismiss-all-notifications",
  "drag",
  "mouse-move",
  "mouse-click",
  "mouse-wheel",
  "key-down",
  "key-up",
  "mouse-down",
  "mouse-up",
  "clipboard-set",
  "clipboard-clear",
  "dismiss-notification",
  "notification-action",
  "batch",
]);

export const DESTRUCTIVE_KEYS: ReadonlySet<string> = new Set([
  "delete",
  "shift+delete",
  "ctrl+alt+delete",
  "win+r",
]);

export const DANGEROUS_KEYS: ReadonlySet<string> = new Set([
  "delete",
  "shift+delete",
  "alt+f4",
  "win+r",
  "ctrl+alt+delete",
  "cmd+q",
]);

export const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_.-]{16,}/,
  /\bAIza[0-9A-Za-z_-]{20,}/,
  /\bghp_[0-9A-Za-z]{20,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

export const PROTECTED_PATH_PATTERNS: readonly string[] = [
  ".env.local",
  "lingxi-agi",
  "新灵犀开发/源码",
  "新灵犀开发/隔离工作区",
  "新灵犀赛马",
];

const KEY_TOKEN_ALIASES: Readonly<Record<string, string>> = {
  control: "ctrl",
  ctl: "ctrl",
  ctrl: "ctrl",
  option: "alt",
  alt: "alt",
  shift: "shift",
  win: "win",
  windows: "win",
  super: "win",
  meta: "win",
  gui: "win",
  cmd: "cmd",
  command: "cmd",
  del: "delete",
  delete: "delete",
  esc: "escape",
  escape: "escape",
  ret: "return",
  return: "return",
  enter: "return",
};

const MODIFIER_ORDER: readonly string[] = ["ctrl", "alt", "shift", "win", "cmd"];

export function canonicalizeKeyCombo(raw: string): string {
  const parts = String(raw ?? "")
    .trim()
    .toLowerCase()
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  const unique = new Set<string>();
  for (const part of parts) {
    unique.add(KEY_TOKEN_ALIASES[part] ?? part);
  }
  const mods: string[] = [];
  const rest: string[] = [];
  for (const mod of MODIFIER_ORDER) {
    if (unique.has(mod)) mods.push(mod);
  }
  for (const token of unique) {
    if (!MODIFIER_ORDER.includes(token)) rest.push(token);
  }
  rest.sort((a, b) => a.localeCompare(b));
  return [...mods, ...rest].join("+");
}

export function findSecretOrProtectedViolation(input: string): string | undefined {
  for (const regex of SECRET_PATTERNS) {
    if (regex.test(input)) {
      return `secret_pattern:${regex.source}`;
    }
  }
  const normalized = input.replace(/[\\/]+/g, "/").toLowerCase();
  for (const pattern of PROTECTED_PATH_PATTERNS) {
    const normPattern = pattern.replace(/[\\/]+/g, "/").toLowerCase();
    if (normalized.includes(normPattern)) {
      return pattern;
    }
  }
  return undefined;
}

export const findHardRedline = findSecretOrProtectedViolation;

function normalizeCommand(command: string): string {
  return command.trim().toLowerCase();
}

function canonicalizeCommand(command: string): string {
  const norm = normalizeCommand(command);
  return COMMAND_ALIASES[norm] ?? norm;
}

function extractLaunchTargets(req: DesktopActionRequest): string[] {
  const targets: string[] = [];
  if (req.targetApp?.trim()) {
    targets.push(req.targetApp.trim());
  }
  const args = req.args ?? [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] ?? "").trim();
    if (!arg) continue;
    if (arg === "--app" && i + 1 < args.length) {
      const val = String(args[i + 1] ?? "").trim();
      if (val) targets.push(val);
      i += 1;
      continue;
    }
    if (arg.startsWith("--app=")) {
      const val = arg.slice("--app=".length).trim();
      if (val) targets.push(val);
      continue;
    }
    if (LAUNCH_FLAGS_WITH_VALUE.has(arg.toLowerCase())) {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      continue;
    }
    targets.push(arg);
  }
  return targets;
}

function findDangerousLaunchTarget(req: DesktopActionRequest): string | undefined {
  for (const raw of extractLaunchTargets(req)) {
    const base = path.win32.basename(raw).trim().toLowerCase();
    const stem = base.replace(/\.(exe|cmd|bat|com|ps1)$/i, "");
    if (DANGEROUS_LAUNCH_TARGETS.has(stem)) {
      return raw;
    }
  }
  return undefined;
}

function matchesAllowlist(value: string | undefined, allowlist: string[]): boolean {
  if (!value) {
    return false;
  }
  const normalizedValue = value.trim().toLowerCase();
  if (!normalizedValue) {
    return false;
  }
  for (const entry of allowlist) {
    const normalizedEntry = entry.trim().toLowerCase();
    if (!normalizedEntry) {
      continue;
    }
    if (normalizedValue === normalizedEntry || normalizedValue.includes(normalizedEntry)) {
      return true;
    }
  }
  return false;
}

function extractErrorCode(envelope: DesktopEnvelope): string | undefined {
  if (envelope.errorCode) {
    return envelope.errorCode;
  }
  if (envelope.error && typeof envelope.error === "object" && "code" in envelope.error) {
    const code = envelope.error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export interface ClassificationResult {
  tier: ActionTier;
  escalationReason?: string;
  hardRedline?: string;
}

export class HardPermissionGate {
  private readonly policy: GatePolicy;
  private readonly auditLogPath: string;
  private readonly allowedTier1Actions: Set<string>;
  private fullDesktopControl: boolean;

  constructor(policy: GatePolicy) {
    this.policy = policy;
    this.auditLogPath = policy.auditLogPath ?? DEFAULT_AUDIT_LOG_PATH;
    this.allowedTier1Actions = new Set(
      policy.allowedTier1Actions.map((cmd) => normalizeCommand(cmd)),
    );
    this.fullDesktopControl = Boolean(policy.fullDesktopControl);
  }

  isFullDesktopControlEnabled(): boolean {
    return this.fullDesktopControl;
  }

  setFullDesktopControl(enabled: boolean): void {
    this.fullDesktopControl = Boolean(enabled);
  }

  classify(req: DesktopActionRequest): ClassificationResult {
    const normalized = normalizeDesktopIntent(req, COMMAND_ALIASES);
    const cmd = normalized.command;
    const args = normalized.args;
    const combined = [
      req.command,
      normalized.command,
      ...args,
      req.text ?? "",
      req.key ?? "",
      req.windowId ?? "",
      req.targetWindow ?? "",
      req.targetApp ?? "",
    ].join(" ");

    const hardRedline = findHardRedline(combined);
    if (hardRedline) {
      return {
        tier: "tier2_high_risk",
        hardRedline,
        escalationReason: `Matched hard-boundary redline: ${hardRedline}`,
      };
    }

    const allowHeaded = (this.policy.allowHeaded ?? false) || this.fullDesktopControl;
    if (!allowHeaded && args.some((arg) => arg.trim().toLowerCase() === "--headed")) {
      return {
        tier: "tier2_high_risk",
        escalationReason: "Flag '--headed' is disabled by policy (allowHeaded=false)",
      };
    }

    if (cmd === "press") {
      const blockedKeys = this.fullDesktopControl ? DESTRUCTIVE_KEYS : DANGEROUS_KEYS;
      const candidates: string[] = [];
      for (const arg of args) {
        const trimmed = String(arg ?? "").trim();
        if (trimmed && !trimmed.startsWith("-")) {
          candidates.push(trimmed);
        }
      }
      if (req.key?.trim()) {
        candidates.push(req.key.trim());
      }
      for (const rawKey of candidates) {
        const canonical = canonicalizeKeyCombo(rawKey);
        if (blockedKeys.has(canonical)) {
          return {
            tier: "tier2_high_risk",
            escalationReason: `Dangerous key press '${rawKey}' (canonical '${canonical}') escalated to tier2_high_risk`,
          };
        }
      }
    }

    if (cmd === "launch") {
      const dangerousTarget = findDangerousLaunchTarget({ ...req, command: cmd, args });
      if (dangerousTarget) {
        return {
          tier: "tier2_high_risk",
          escalationReason: `Dangerous launch target '${dangerousTarget}' escalated to tier2_high_risk`,
        };
      }
      if (this.policy.allowLaunchByDefault === false) {
        return {
          tier: "tier2_high_risk",
          escalationReason: "Command 'launch' requires confirmation (allowLaunchByDefault=false)",
        };
      }
      return { tier: "tier1_standard" };
    }

    if (TIER0_COMMANDS.has(cmd)) {
      return { tier: "tier0_readonly" };
    }

    if (TIER1_COMMANDS.has(cmd)) {
      return { tier: "tier1_standard" };
    }

    if (this.fullDesktopControl && FULL_CONTROL_EXTRA_COMMANDS.has(cmd)) {
      return { tier: "tier1_standard" };
    }

    if (TIER2_COMMANDS.has(cmd)) {
      return { tier: "tier2_high_risk" };
    }

    return {
      tier: "tier2_high_risk",
      escalationReason: `Unknown command '${req.command}' fails closed as tier2_high_risk`,
    };
  }

  private buildBaseEntry(
    req: DesktopActionRequest,
    tier: ActionTier,
    allowed: boolean,
    reason: string,
    confirmed?: boolean,
  ): AuditLogEntry {
    const entry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      source: req.source ?? "unknown",
      command: req.command,
      args: [...(req.args ?? [])],
      tier,
      allowed,
      reason,
      executed: false,
    };
    if (req.targetApp !== undefined) entry.targetApp = req.targetApp;
    if (req.targetWindow !== undefined) entry.targetWindow = req.targetWindow;
    if (req.targetRef !== undefined) entry.targetRef = req.targetRef;
    if (confirmed !== undefined) entry.confirmed = confirmed;
    return entry;
  }

  private appendAudit(entry: AuditLogEntry): void {
    const dir = path.dirname(this.auditLogPath);
    mkdirSync(dir, { recursive: true });
    appendFileSync(this.auditLogPath, `${JSON.stringify(entry)}\n`, "utf8");
    this.policy.onAudit?.(entry);
  }

  async evaluate(req: DesktopActionRequest): Promise<GateDecision> {
    const normalized = normalizeDesktopIntent(req, COMMAND_ALIASES);
    const cmd = normalized.command;
    const classification = this.classify(req);

    // Unconditional redline block — even if confirmHandler returns true
    if (classification.hardRedline) {
      const reason = `Hard-boundary redline unconditionally denied (${classification.hardRedline})`;
      const auditEntry = this.buildBaseEntry(req, classification.tier, false, reason, false);
      return {
        allowed: false,
        tier: classification.tier,
        reason,
        requiresConfirmation: false,
        confirmed: false,
        auditEntry,
      };
    }

    if (classification.tier === "tier0_readonly") {
      const reason = `Tier 0 read-only command '${cmd}' allowed by default`;
      const auditEntry = this.buildBaseEntry(req, classification.tier, true, reason);
      return {
        allowed: true,
        tier: classification.tier,
        reason,
        requiresConfirmation: false,
        auditEntry,
      };
    }

    if (classification.tier === "tier1_standard") {
      if (this.fullDesktopControl) {
        const targetLabel = req.targetWindow || req.targetApp || "*";
        const reason = `Full desktop control granted: Tier 1 command '${cmd}' allowed on target '${targetLabel}'`;
        const auditEntry = this.buildBaseEntry(req, classification.tier, true, reason);
        return {
          allowed: true,
          tier: classification.tier,
          reason,
          requiresConfirmation: false,
          auditEntry,
        };
      }

      if (cmd === "launch" && this.policy.allowLaunchByDefault !== false) {
        const reason = "Tier 1 command 'launch' allowed by default for desktop app launch";
        const auditEntry = this.buildBaseEntry(req, classification.tier, true, reason);
        return {
          allowed: true,
          tier: classification.tier,
          reason,
          requiresConfirmation: false,
          auditEntry,
        };
      }

      if (!this.allowedTier1Actions.has(cmd)) {
        const reason = `Tier 1 command '${cmd}' is not in allowedTier1Actions`;
        const auditEntry = this.buildBaseEntry(req, classification.tier, false, reason);
        return {
          allowed: false,
          tier: classification.tier,
          reason,
          requiresConfirmation: false,
          auditEntry,
        };
      }

      const appAllowed = matchesAllowlist(req.targetApp, this.policy.allowedApps);
      const windowAllowed = matchesAllowlist(req.targetWindow, this.policy.allowedWindows);
      if (!appAllowed && !windowAllowed) {
        const reason =
          `Tier 1 command '${cmd}' denied: targetApp='${req.targetApp ?? ""}' and ` +
          `targetWindow='${req.targetWindow ?? ""}' do not match allowlists`;
        const auditEntry = this.buildBaseEntry(req, classification.tier, false, reason);
        return {
          allowed: false,
          tier: classification.tier,
          reason,
          requiresConfirmation: false,
          auditEntry,
        };
      }

      const reason = `Tier 1 command '${cmd}' allowed by whitelist (${appAllowed ? `app:${req.targetApp}` : `window:${req.targetWindow}`})`;
      const auditEntry = this.buildBaseEntry(req, classification.tier, true, reason);
      return {
        allowed: true,
        tier: classification.tier,
        reason,
        requiresConfirmation: false,
        auditEntry,
      };
    }

    // Tier 2: high-risk / escalated / unknown — default DENY unless confirmHandler returns true
    const confirmReason =
      req.confirmReason ??
      classification.escalationReason ??
      `Tier 2 high-risk command '${req.command}' requires explicit confirmation`;

    if (!this.policy.confirmHandler) {
      const reason = `${confirmReason} (denied: no confirmHandler configured)`;
      const auditEntry = this.buildBaseEntry(req, classification.tier, false, reason, false);
      return {
        allowed: false,
        tier: classification.tier,
        reason,
        requiresConfirmation: true,
        confirmed: false,
        auditEntry,
      };
    }

    const confirmed = Boolean(await this.policy.confirmHandler(req, confirmReason));
    const reason = confirmed
      ? `${confirmReason} (allowed: local confirmation granted)`
      : `${confirmReason} (denied: local confirmation rejected)`;
    const auditEntry = this.buildBaseEntry(req, classification.tier, confirmed, reason, confirmed);
    return {
      allowed: confirmed,
      tier: classification.tier,
      reason,
      requiresConfirmation: true,
      confirmed,
      auditEntry,
    };
  }

  async execute(
    req: DesktopActionRequest,
    runner: DesktopRunner,
  ): Promise<{ decision: GateDecision; result?: DesktopEnvelope }> {
    const start = Date.now();
    if (req.signal?.aborted) {
      const classification = this.classify(req);
      const reason = "Aborted by stop signal before execution";
      const auditEntry = this.buildBaseEntry(req, classification.tier, false, reason, false);
      auditEntry.executed = false;
      auditEntry.ok = false;
      auditEntry.delivered = false;
      auditEntry.aborted = true;
      auditEntry.errorCode = "ABORTED";
      this.appendAudit(auditEntry);
      return {
        decision: {
          allowed: false,
          tier: classification.tier,
          reason,
          requiresConfirmation: false,
          auditEntry,
        },
        result: buildAbortedEnvelope(req.command, start),
      };
    }

    const decision = await this.evaluate(req);
    if (req.signal?.aborted) {
      const reason = "Aborted by stop signal after gate evaluation";
      decision.allowed = false;
      decision.reason = reason;
      decision.auditEntry.allowed = false;
      decision.auditEntry.reason = reason;
      decision.auditEntry.executed = false;
      decision.auditEntry.ok = false;
      decision.auditEntry.delivered = false;
      decision.auditEntry.aborted = true;
      decision.auditEntry.errorCode = "ABORTED";
      this.appendAudit(decision.auditEntry);
      return {
        decision,
        result: buildAbortedEnvelope(req.command, start),
      };
    }

    if (!decision.allowed) {
      decision.auditEntry.executed = false;
      this.appendAudit(decision.auditEntry);
      return { decision };
    }

    const normalized = normalizeDesktopIntent(req, COMMAND_ALIASES);
    const compiled = applyApprovedDeliveryFlags(normalized, {
      fullDesktopControl: this.fullDesktopControl,
      confirmed: decision.confirmed,
    });
    decision.auditEntry.command = compiled.command;
    decision.auditEntry.args = [...compiled.args];

    const runOpts: { stdin?: string; targetWindow?: string; signal?: AbortSignal } = {};
    if (compiled.stdin !== undefined) runOpts.stdin = compiled.stdin;
    if (req.targetWindow) runOpts.targetWindow = req.targetWindow;
    if (req.signal) runOpts.signal = req.signal;
    const runStart = Date.now();
    try {
      this.policy.onBeforeExecute?.(req, {
        command: compiled.command,
        args: [...compiled.args],
      });
    } catch {
      // Non-fatal observer hook
    }
    try {
      const rawResult = await runner.run(
        compiled.command,
        compiled.args,
        Object.keys(runOpts).length > 0 ? runOpts : undefined,
      );
      const durationMs = Date.now() - runStart;
      const result = rawResult.receipt
        ? rawResult
        : attachReceipt(
            rawResult,
            compiled.command,
            runStart,
            Boolean(req.signal?.aborted || rawResult.aborted),
          );
      const delivered = Boolean(result.receipt?.delivered ?? (result.ok && !result.aborted));
      decision.auditEntry.executed = true;
      decision.auditEntry.ok = Boolean(result.ok && delivered && !result.aborted);
      decision.auditEntry.delivered = delivered;
      if (result.aborted) {
        decision.auditEntry.aborted = true;
      }
      decision.auditEntry.durationMs = durationMs;
      const errorCode = extractErrorCode(result);
      if (errorCode !== undefined) {
        decision.auditEntry.errorCode = errorCode;
      }
      this.appendAudit(decision.auditEntry);
      return { decision, result };
    } catch (err) {
      const durationMs = Date.now() - runStart;
      const isAbort =
        Boolean(req.signal?.aborted) ||
        (err instanceof Error && (err.name === "AbortError" || (err as { code?: unknown }).code === "ABORT_ERR"));
      if (isAbort) {
        decision.auditEntry.executed = true;
        decision.auditEntry.ok = false;
        decision.auditEntry.delivered = false;
        decision.auditEntry.aborted = true;
        decision.auditEntry.durationMs = durationMs;
        decision.auditEntry.errorCode = "ABORTED";
        this.appendAudit(decision.auditEntry);
        return { decision, result: buildAbortedEnvelope(compiled.command, runStart) };
      }
      decision.auditEntry.executed = true;
      decision.auditEntry.ok = false;
      decision.auditEntry.delivered = false;
      decision.auditEntry.durationMs = durationMs;
      decision.auditEntry.errorCode = err instanceof Error ? err.name : "RUNNER_ERROR";
      this.appendAudit(decision.auditEntry);
      throw err;
    }
  }
}
