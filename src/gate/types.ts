import type {
  DesktopActionReceipt,
  DesktopEnvelope,
  DesktopEnvelopeError,
  DesktopRunOptions,
  DesktopRunner,
} from "../desktop/contract.ts";

export type {
  DesktopActionReceipt,
  DesktopEnvelope,
  DesktopEnvelopeError,
  DesktopRunOptions,
  DesktopRunner,
};

export type ActionTier = "tier0_readonly" | "tier1_standard" | "tier2_high_risk";

export interface DesktopActionRequest {
  command: string;
  args?: string[];
  targetApp?: string;
  targetWindow?: string;
  targetRef?: string;
  text?: string;
  x?: number;
  y?: number;
  windowId?: string;
  key?: string;
  source?: string;
  confirmReason?: string;
  signal?: AbortSignal;
}

export interface AuditLogEntry {
  timestamp: string;
  source: string;
  command: string;
  args: string[];
  targetApp?: string;
  targetWindow?: string;
  targetRef?: string;
  tier: ActionTier;
  allowed: boolean;
  reason: string;
  confirmed?: boolean;
  executed: boolean;
  ok?: boolean;
  delivered?: boolean;
  aborted?: boolean;
  errorCode?: string;
  durationMs?: number;
}

export interface GateDecision {
  allowed: boolean;
  tier: ActionTier;
  reason: string;
  requiresConfirmation: boolean;
  confirmed?: boolean;
  auditEntry: AuditLogEntry;
}

export interface GatePolicy {
  allowedApps: string[];
  allowedWindows: string[];
  allowedTier1Actions: string[];
  allowHeaded?: boolean;
  allowLaunchByDefault?: boolean;
  fullDesktopControl?: boolean;
  auditLogPath?: string;
  onAudit?: (entry: AuditLogEntry) => void;
  onBeforeExecute?: (
    req: DesktopActionRequest,
    compiled: { command: string; args: string[] },
  ) => void;
  confirmHandler?: (
    req: DesktopActionRequest,
    reason: string,
  ) => Promise<boolean> | boolean;
}
