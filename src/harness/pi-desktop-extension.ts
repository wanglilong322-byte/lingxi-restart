import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { findSecretOrProtectedViolation, HardPermissionGate } from "../gate/hard-gate.ts";
import type {
  DesktopEnvelope,
  DesktopRunner,
  GateDecision,
} from "../gate/types.ts";
import type { ResultToolPlugin } from "../slots/tools.ts";
import type { LlmConfig } from "./llm-config.ts";

export const DESKTOP_TOOL_NAMES = [
  "desktop_observe",
  "desktop_act",
] as const;

export type DesktopToolName = (typeof DESKTOP_TOOL_NAMES)[number];

export type RegisteredToolHandler = Map<string, ToolDefinition<any, any, any>>;

export interface DesktopToolDetails {
  blocked: boolean;
  aborted?: boolean;
  decision: GateDecision;
  result?: DesktopEnvelope;
}

export interface RunLoopGuardOptions {
  maxToolCalls?: number;
  maxRepeatedAction?: number;
}

export interface LoopCheckResult {
  tripped: boolean;
  reason?: "MAX_TOOL_CALLS_EXCEEDED" | "REPEATED_LAUNCH_BLOCKED" | "REPEATED_CLICK_BLOCKED";
}

export class RunLoopGuard {
  private readonly maxToolCalls: number;
  private readonly maxRepeatedAction: number;
  private toolCallCount = 0;
  private readonly launchCounts = new Map<string, number>();
  private readonly clickCoords: Array<{ x: number; y: number }> = [];

  constructor(options: RunLoopGuardOptions = {}) {
    this.maxToolCalls = options.maxToolCalls ?? 0;
    this.maxRepeatedAction = options.maxRepeatedAction ?? 2;
  }

  checkAndRecord(action: {
    tool: string;
    command?: string;
    app?: string;
    x?: number;
    y?: number;
  }): LoopCheckResult {
    if (this.maxToolCalls > 0 && this.toolCallCount >= this.maxToolCalls) {
      return { tripped: true, reason: "MAX_TOOL_CALLS_EXCEEDED" };
    }
    const cmd = String(action.command ?? "").trim().toLowerCase();
    if (cmd === "launch" || cmd === "open-app") {
      const appKey = String(action.app ?? "").trim().toLowerCase();
      if (appKey) {
        const prev = this.launchCounts.get(appKey) ?? 0;
        if (prev >= this.maxRepeatedAction) {
          return { tripped: true, reason: "REPEATED_LAUNCH_BLOCKED" };
        }
        this.launchCounts.set(appKey, prev + 1);
      }
    }
    if (
      cmd === "mouse-click" &&
      typeof action.x === "number" &&
      typeof action.y === "number" &&
      Number.isFinite(action.x) &&
      Number.isFinite(action.y)
    ) {
      const nearCount = this.clickCoords.filter(
        (c) => Math.hypot(c.x - action.x!, c.y - action.y!) <= 12,
      ).length;
      if (nearCount >= this.maxRepeatedAction) {
        return { tripped: true, reason: "REPEATED_CLICK_BLOCKED" };
      }
      this.clickCoords.push({ x: action.x, y: action.y });
    }
    this.toolCallCount += 1;
    return { tripped: false };
  }
}

export interface DesktopExtensionOptions {
  gate: HardPermissionGate;
  runner: DesktopRunner;
  getLlmConfig?: () => LlmConfig | null;
  getRunSignal?: () => AbortSignal | undefined;
  getRunGuard?: () => RunLoopGuard | undefined;
  resultTools?: ResultToolPlugin[];
  onToolRegistered?: (name: string, toolDef: ToolDefinition<any, any, any>) => void;
}

function makeCircuitBreakResult(reason: string): AgentToolResult<DesktopToolDetails> {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          ok: false,
          circuitBroken: true,
          error: reason,
          message: "单轮操作已达防死循环上限，请立即停止工具调用并向用户简短说明现状。",
        }),
      },
    ],
    details: {
      blocked: true,
      decision: {
        allowed: false,
        tier: "tier1_standard",
        reason,
        requiresConfirmation: false,
        auditEntry: {
          timestamp: new Date().toISOString(),
          source: "pi:loop_guard",
          command: "circuit-break",
          args: [reason],
          tier: "tier1_standard",
          allowed: false,
          reason,
          executed: false,
        },
      },
    },
  };
}

function mergeAbortSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (a && b) return AbortSignal.any([a, b]);
  return a ?? b;
}

const DesktopObserveParams = Type.Object({
  command: Type.String({ description: "Read-only desktop command (e.g. snapshot, list-windows, status)" }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional command arguments" })),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows (auto-bound to --window-id)" })),
  targetApp: Type.Optional(Type.String({ description: "Optional target app identifier" })),
  targetWindow: Type.Optional(Type.String({ description: "Optional target window title" })),
});

const DesktopActParams = Type.Object({
  command: Type.String({ description: "Desktop action command (e.g. launch, focus-window, click, double-click, mouse-click, type, press, clipboard-set, close-app)" }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional raw CLI arguments (structured fields preferred)" })),
  x: Type.Optional(Type.Number({ description: "Optional screen pixel X coordinate" })),
  y: Type.Optional(Type.Number({ description: "Optional screen pixel Y coordinate" })),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows" })),
  key: Type.Optional(Type.String({ description: "Optional key combo for press (e.g. ctrl+v, alt+f4, return)" })),
  targetApp: Type.Optional(Type.String({ description: "Target app identifier for launch/close-app or whitelist check" })),
  targetWindow: Type.Optional(Type.String({ description: "Target window title for whitelist check / auto-focus" })),
  targetRef: Type.Optional(Type.String({ description: "Target element ref/id from snapshot (e.g. @s1:e1)" })),
  text: Type.Optional(Type.String({ description: "Text payload for type/set-value/clipboard-set" })),
  confirmReason: Type.Optional(Type.String({ description: "Optional reason for Tier 2 confirmation" })),
});

const GUARDED_BUILTIN_TOOLS = new Set(["bash", "powershell", "write", "edit"]);

function formatGateResult(
  decision: GateDecision,
  result: DesktopEnvelope | undefined,
): AgentToolResult<DesktopToolDetails> {
  if (result?.aborted) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: false,
            blocked: false,
            aborted: true,
            reason: decision.reason,
            receipt: result.receipt,
          }),
        },
      ],
      details: { blocked: false, aborted: true, decision, result },
    };
  }

  if (!decision.allowed) {
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            blocked: true,
            tier: decision.tier,
            reason: decision.reason,
          }),
        },
      ],
      details: { blocked: true, decision },
    };
  }

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result ?? { ok: false, error: "NO_RESULT" }),
      },
    ],
    details: { blocked: false, decision, result },
  };
}

export function createDesktopExtension(
  options: DesktopExtensionOptions,
): ExtensionFactory {
  const { gate, runner, getRunSignal, getRunGuard, resultTools, onToolRegistered } = options;

  return (pi: ExtensionAPI): void => {
    const observeTool: ToolDefinition<typeof DesktopObserveParams, DesktopToolDetails> = {
      name: "desktop_observe",
      label: "Desktop Observe",
      description:
        "Read-only Windows desktop observation through HardPermissionGate (e.g. list-windows, snapshot, status).",
      parameters: DesktopObserveParams,
      annotations: { readOnlyHint: true },
      async execute(_toolCallId, params, signal) {
        const effSignal = mergeAbortSignals(signal, getRunSignal?.());
        const trip = getRunGuard?.()?.checkAndRecord({
          tool: "desktop_observe",
          command: params.command,
        });
        if (trip?.tripped) {
          return makeCircuitBreakResult(trip.reason!);
        }
        const { decision, result } = await gate.execute(
          {
            command: params.command,
            args: params.args,
            windowId: params.windowId,
            targetApp: params.targetApp,
            targetWindow: params.targetWindow,
            source: "pi:desktop_observe",
            signal: effSignal,
          },
          runner,
        );
        return formatGateResult(decision, result);
      },
    };

    const actTool: ToolDefinition<typeof DesktopActParams, DesktopToolDetails> = {
      name: "desktop_act",
      label: "Desktop Act",
      description:
        "Gated Windows desktop action through HardPermissionGate. Prefer structured fields (x/y, windowId, key, targetRef, text, targetApp).",
      parameters: DesktopActParams,
      async execute(_toolCallId, params, signal) {
        const effSignal = mergeAbortSignals(signal, getRunSignal?.());
        const trip = getRunGuard?.()?.checkAndRecord({
          tool: "desktop_act",
          command: params.command,
          app: params.targetApp ?? params.args?.[0],
          x: params.x,
          y: params.y,
        });
        if (trip?.tripped) {
          return makeCircuitBreakResult(trip.reason!);
        }
        const { decision, result } = await gate.execute(
          {
            command: params.command,
            args: params.args,
            x: params.x,
            y: params.y,
            windowId: params.windowId,
            key: params.key,
            targetApp: params.targetApp,
            targetWindow: params.targetWindow,
            targetRef: params.targetRef,
            text: params.text,
            confirmReason: params.confirmReason,
            source: "pi:desktop_act",
            signal: effSignal,
          },
          runner,
        );
        return formatGateResult(decision, result);
      },
    };

    pi.registerTool(observeTool);
    onToolRegistered?.(observeTool.name, observeTool);

    pi.registerTool(actTool);
    onToolRegistered?.(actTool.name, actTool);

    for (const plugin of resultTools ?? []) {
      const toolDef: ToolDefinition<any, Record<string, unknown>> = {
        name: plugin.name,
        label: plugin.label,
        description: plugin.description,
        parameters: plugin.parameters,
        async execute(_toolCallId, params) {
          const outcome = await plugin.execute(params as Record<string, unknown>);
          return {
            content: [{ type: "text", text: outcome.text }],
            details: outcome.details,
          };
        },
      };
      pi.registerTool(toolDef);
      onToolRegistered?.(toolDef.name, toolDef);
    }

    pi.on("tool_call", async (event) => {
      if (!GUARDED_BUILTIN_TOOLS.has(event.toolName)) {
        return undefined;
      }

      const serialized = JSON.stringify(event.input ?? {});
      const violation = findSecretOrProtectedViolation(serialized);
      if (violation) {
        return {
          block: true,
          reason: `Protected path or secret blocked in tool '${event.toolName}': ${violation}`,
        };
      }

      if (serialized.toLowerCase().includes("agent-desktop")) {
        return {
          block: true,
          reason: `Direct 'agent-desktop' invocation via '${event.toolName}' is forbidden; use desktop_observe/desktop_act`,
        };
      }

      return undefined;
    });
  };
}
