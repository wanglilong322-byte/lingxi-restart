import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { findSecretOrProtectedViolation, HardPermissionGate } from "../gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner, GateDecision } from "../gate/types.ts";
import type { ResultToolPlugin } from "../slots/tools.ts";

export const DESKTOP_TOOL_NAMES = ["desktop_observe", "desktop_act"] as const;

export type DesktopToolName = (typeof DESKTOP_TOOL_NAMES)[number];

export type RegisteredToolHandler = Map<string, ToolDefinition<any, any, any>>;

export interface DesktopToolDetails {
  blocked: boolean;
  decision: GateDecision;
  result?: DesktopEnvelope;
}

export interface DesktopExtensionOptions {
  gate: HardPermissionGate;
  runner: DesktopRunner;
  resultTools?: ResultToolPlugin[];
  onToolRegistered?: (name: string, toolDef: ToolDefinition<any, any, any>) => void;
}

const DesktopObserveParams = Type.Object({
  command: Type.String({ description: "Read-only desktop command (e.g. snapshot, list-windows, status)" }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional command arguments" })),
  targetApp: Type.Optional(Type.String({ description: "Optional target app identifier" })),
  targetWindow: Type.Optional(Type.String({ description: "Optional target window title" })),
});

const DesktopActParams = Type.Object({
  command: Type.String({ description: "Desktop action command (e.g. click, type, press)" }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional command arguments" })),
  targetApp: Type.Optional(Type.String({ description: "Target app identifier for whitelist check" })),
  targetWindow: Type.Optional(Type.String({ description: "Target window title for whitelist check" })),
  targetRef: Type.Optional(Type.String({ description: "Target element ref/id" })),
  text: Type.Optional(Type.String({ description: "Text payload to type or set" })),
  confirmReason: Type.Optional(Type.String({ description: "Optional reason for Tier 2 confirmation" })),
});

const GUARDED_BUILTIN_TOOLS = new Set(["bash", "powershell", "write", "edit"]);

function formatGateResult(
  decision: GateDecision,
  result: DesktopEnvelope | undefined,
): AgentToolResult<DesktopToolDetails> {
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
  const { gate, runner, resultTools, onToolRegistered } = options;

  return (pi: ExtensionAPI): void => {
    const observeTool: ToolDefinition<typeof DesktopObserveParams, DesktopToolDetails> = {
      name: "desktop_observe",
      label: "Desktop Observe",
      description:
        "Read-only Windows desktop observation through HardPermissionGate. Examples: command='list-windows' args=[]; command='snapshot' args=['--window-id','w-123','-i'] targetWindow='Title'; command='snapshot' args=['--window-id','w-123'] targetWindow='Title'.",
      parameters: DesktopObserveParams,
      annotations: { readOnlyHint: true },
      async execute(_toolCallId, params) {
        const { decision, result } = await gate.execute(
          {
            command: params.command,
            args: params.args,
            targetApp: params.targetApp,
            targetWindow: params.targetWindow,
            source: "pi:desktop_observe",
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
        "Gated Windows desktop action through HardPermissionGate. Tier 1 actions (e.g. click) require targetWindow matching policy allowlist. Example: command='click' args=['@snap:e1'] targetWindow='LingxiGateTestTarget' targetRef='@snap:e1'. High-risk actions (e.g. close-app, press Delete) are blocked unless explicitly confirmed.",
      parameters: DesktopActParams,
      async execute(_toolCallId, params) {
        const { decision, result } = await gate.execute(
          {
            command: params.command,
            args: params.args,
            targetApp: params.targetApp,
            targetWindow: params.targetWindow,
            targetRef: params.targetRef,
            text: params.text,
            confirmReason: params.confirmReason,
            source: "pi:desktop_act",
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
