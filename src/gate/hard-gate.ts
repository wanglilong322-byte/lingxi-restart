import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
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
]);

export const TIER2_COMMANDS: ReadonlySet<string> = new Set([
  "close-app",
  "launch",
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
  "新灵犀开发\\源码",
  "新灵犀开发/源码",
];

export function findSecretOrProtectedViolation(input: string): string | undefined {
  for (const regex of SECRET_PATTERNS) {
    if (regex.test(input)) {
      return `secret_pattern:${regex.source}`;
    }
  }
  const lowered = input.toLowerCase();
  for (const pattern of PROTECTED_PATH_PATTERNS) {
    if (lowered.includes(pattern.toLowerCase())) {
      return pattern;
    }
  }
  return undefined;
}

export const findHardRedline = findSecretOrProtectedViolation;

function normalizeCommand(command: string): string {
  return command.trim().toLowerCase();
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

  constructor(policy: GatePolicy) {
    this.policy = policy;
    this.auditLogPath = policy.auditLogPath ?? DEFAULT_AUDIT_LOG_PATH;
    this.allowedTier1Actions = new Set(
      policy.allowedTier1Actions.map((cmd) => normalizeCommand(cmd)),
    );
  }

  classify(req: DesktopActionRequest): ClassificationResult {
    const cmd = normalizeCommand(req.command);
    const args = req.args ?? [];
    const combined = [
      req.command,
      ...args,
      req.text ?? "",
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

    const allowHeaded = this.policy.allowHeaded ?? false;
    if (!allowHeaded && args.some((arg) => arg.trim().toLowerCase() === "--headed")) {
      return {
        tier: "tier2_high_risk",
        escalationReason: "Flag '--headed' is disabled by policy (allowHeaded=false)",
      };
    }

    if (cmd === "press") {
      for (const arg of args) {
        const normalizedArg = arg.trim().toLowerCase();
        if (DANGEROUS_KEYS.has(normalizedArg)) {
          return {
            tier: "tier2_high_risk",
            escalationReason: `Dangerous key press '${arg}' escalated to tier2_high_risk`,
          };
        }
      }
    }

    if (TIER0_COMMANDS.has(cmd)) {
      return { tier: "tier0_readonly" };
    }

    if (TIER1_COMMANDS.has(cmd)) {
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
    const cmd = normalizeCommand(req.command);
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
    const decision = await this.evaluate(req);
    if (!decision.allowed) {
      decision.auditEntry.executed = false;
      this.appendAudit(decision.auditEntry);
      return { decision };
    }

    const start = Date.now();
    try {
      const result = await runner.run(req.command, req.args ?? []);
      const durationMs = Date.now() - start;
      decision.auditEntry.executed = true;
      decision.auditEntry.ok = result.ok;
      decision.auditEntry.durationMs = durationMs;
      const errorCode = extractErrorCode(result);
      if (errorCode !== undefined) {
        decision.auditEntry.errorCode = errorCode;
      }
      this.appendAudit(decision.auditEntry);
      return { decision, result };
    } catch (err) {
      const durationMs = Date.now() - start;
      decision.auditEntry.executed = true;
      decision.auditEntry.ok = false;
      decision.auditEntry.durationMs = durationMs;
      decision.auditEntry.errorCode = err instanceof Error ? err.name : "RUNNER_ERROR";
      this.appendAudit(decision.auditEntry);
      throw err;
    }
  }
}
