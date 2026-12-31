export interface DesktopRunOptions {
  timeoutMs?: number;
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  signal?: AbortSignal;
  targetWindow?: string;
}

export interface DesktopEnvelopeError {
  code?: string;
  message?: string;
  details?: unknown;
  disposition?: unknown;
}

export interface DesktopActionReceipt {
  command: string;
  delivered: boolean;
  aborted?: boolean;
  delivery?: string;
  errorCode?: string;
  durationMs: number;
  completedAt: string;
  disposition?: unknown;
}

export interface DesktopEnvelope<TData = unknown> {
  version?: string;
  ok: boolean;
  aborted?: boolean;
  command?: string;
  data?: TData;
  error?: DesktopEnvelopeError | string;
  errorCode?: string;
  receipt?: DesktopActionReceipt;
  raw?: string;
  rawStdout?: string;
  rawStderr?: string;
  exitCode?: number | null;
}

export interface DesktopRunner {
  readonly handId?: string;
  readonly capabilities?: readonly string[];
  run(
    command: string,
    args?: string[],
    opts?: DesktopRunOptions,
  ): Promise<DesktopEnvelope>;
}

export interface DesktopHandRouteContext {
  preferFallback?: boolean;
  reason?: string;
}

export interface DesktopHandInfo {
  role: "primary" | "fallback";
  handId: string;
  capabilities: readonly string[];
  available: boolean;
}

/**
 * Unified hand router for DesktopRunner.
 * Primary hand: agent-desktop (Windows UIA headless snapshot/ref).
 * Fallback hand slot is intentionally reserved (no MiniSkydive bundled yet).
 */
export class DesktopHandRouter implements DesktopRunner {
  readonly handId = "hand-router";
  readonly primary: DesktopRunner;
  readonly fallback?: DesktopRunner;

  constructor(options: { primary: DesktopRunner; fallback?: DesktopRunner }) {
    this.primary = options.primary;
    this.fallback = options.fallback;
  }

  selectHand(
    _command: string,
    ctx: DesktopHandRouteContext = {},
  ): { hand: DesktopRunner; role: "primary" | "fallback"; handId: string } {
    if (ctx.preferFallback && this.fallback) {
      return {
        hand: this.fallback,
        role: "fallback",
        handId: this.fallback.handId ?? "fallback",
      };
    }
    return {
      hand: this.primary,
      role: "primary",
      handId: this.primary.handId ?? "primary",
    };
  }

  listHands(): DesktopHandInfo[] {
    const hands: DesktopHandInfo[] = [
      {
        role: "primary",
        handId: this.primary.handId ?? "primary",
        capabilities: this.primary.capabilities ?? [],
        available: true,
      },
      {
        role: "fallback",
        handId: this.fallback?.handId ?? "reserved-unconfigured",
        capabilities: this.fallback?.capabilities ?? [],
        available: Boolean(this.fallback),
      },
    ];
    return hands;
  }

  run(
    command: string,
    args: string[] = [],
    opts: DesktopRunOptions = {},
    ctx: DesktopHandRouteContext = {},
  ): Promise<DesktopEnvelope> {
    return this.selectHand(command, ctx).hand.run(command, args, opts);
  }
}
