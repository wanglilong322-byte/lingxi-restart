import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { findSecretOrProtectedViolation, HardPermissionGate } from "../gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner, GateDecision } from "../gate/types.ts";
import type { VisualGroundingSession } from "../desktop/visual-grounding.ts";
import type { ResultToolPlugin } from "../slots/tools.ts";
import type { LlmConfig } from "./llm-config.ts";

export const DESKTOP_TOOL_NAMES = [
  "desktop_observe",
  "desktop_act",
  "desktop_batch",
  "desktop_screen_locate",
  "desktop_type_at",
  "desktop_visual_verify",
] as const;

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
  getLlmConfig?: () => LlmConfig | null;
  visualSession?: VisualGroundingSession;
  resultTools?: ResultToolPlugin[];
  onToolRegistered?: (name: string, toolDef: ToolDefinition<any, any, any>) => void;
}

const DesktopObserveParams = Type.Object({
  command: Type.String({ description: "Read-only desktop command (e.g. snapshot, list-windows, status)" }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional command arguments" })),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows (auto-bound to --window-id)" })),
  targetApp: Type.Optional(Type.String({ description: "Optional target app identifier" })),
  targetWindow: Type.Optional(Type.String({ description: "Optional target window title" })),
});

const DesktopActParams = Type.Object({
  command: Type.String({ description: "Desktop action command (e.g. launch, focus-window, click, mouse-click, type, press, clipboard-set, close-app)" }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional raw CLI arguments (structured fields preferred)" })),
  x: Type.Optional(Type.Number({ description: "Optional screen pixel X coordinate (auto-compiled to mouse-click --xy x,y)" })),
  y: Type.Optional(Type.Number({ description: "Optional screen pixel Y coordinate (auto-compiled to mouse-click --xy x,y)" })),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows (auto-bound to --window-id)" })),
  key: Type.Optional(Type.String({ description: "Optional key combo for press (e.g. ctrl+v, alt+f4, win+d, return)" })),
  targetApp: Type.Optional(Type.String({ description: "Target app identifier for launch/close-app or whitelist check" })),
  targetWindow: Type.Optional(Type.String({ description: "Target window title for whitelist check / auto-focus" })),
  targetRef: Type.Optional(Type.String({ description: "Target element ref/id from snapshot (e.g. @s1:e1)" })),
  text: Type.Optional(Type.String({ description: "Text payload for type/set-value/clipboard-set (auto-bound to --stdin for clipboard-set)" })),
  confirmReason: Type.Optional(Type.String({ description: "Optional reason for Tier 2 confirmation" })),
});

const DesktopScreenLocateParams = Type.Object({
  target: Type.String({
    description:
      "Clear Chinese/English description of the UI element to locate on screenshot (e.g. 'QQ底部聊天消息输入框，不是顶部搜索栏')",
  }),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows" })),
  targetWindow: Type.Optional(Type.String({ description: "Optional window title" })),
});

const DesktopTypeAtParams = Type.Object({
  x: Type.Number({ description: "Screen pixel X coordinate from desktop_screen_locate" }),
  y: Type.Number({ description: "Screen pixel Y coordinate from desktop_screen_locate" }),
  text: Type.String({ description: "UTF-8 text (including Chinese) to paste via clipboard" }),
  targetWindow: Type.Optional(Type.String({ description: "Optional target window title" })),
  windowId: Type.Optional(Type.String({ description: "Optional window ID to focus first" })),
  pressEnter: Type.Optional(
    Type.Boolean({ description: "Whether to press Enter after pasting (default false; verify first!)" }),
  ),
});

const DesktopVisualVerifyParams = Type.Object({
  expectation: Type.String({
    description:
      "What must be visibly true on the screenshot (e.g. '文字『这是一条测试』出现在QQ底部聊天输入框里，而不是顶部搜索栏')",
  }),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows" })),
  targetWindow: Type.Optional(Type.String({ description: "Optional window title" })),
});

const DesktopBatchStepParams = Type.Object({
  command: Type.String({
    description: "Desktop command (launch, wait, list-windows, focus-window, click, mouse-click, type, press, clipboard-set, close-app, etc.)",
  }),
  args: Type.Optional(Type.Array(Type.String(), { description: "Optional raw CLI args (structured fields preferred)" })),
  x: Type.Optional(Type.Number({ description: "Optional screen pixel X coordinate" })),
  y: Type.Optional(Type.Number({ description: "Optional screen pixel Y coordinate" })),
  windowId: Type.Optional(Type.String({ description: "Optional window ID from list-windows" })),
  key: Type.Optional(Type.String({ description: "Optional key combo for press (e.g. ctrl+a, alt+f4, win+d)" })),
  targetApp: Type.Optional(Type.String({ description: "Optional target app identifier" })),
  targetWindow: Type.Optional(Type.String({ description: "Target window title (auto-focused for press --headed)" })),
  targetRef: Type.Optional(Type.String({ description: "Optional UIA @ref" })),
  text: Type.Optional(Type.String({ description: "Optional text payload (type/set-value/clipboard-set)" })),
  waitMs: Type.Optional(Type.Number({ description: "Optional delay after this step (max 2000ms)" })),
});

const DesktopBatchParams = Type.Object({
  steps: Type.Array(DesktopBatchStepParams, {
    description: "Up to 10 sequential desktop steps executed in a single LLM turn through HardPermissionGate",
    minItems: 1,
    maxItems: 10,
  }),
  stopOnError: Type.Optional(Type.Boolean({ description: "Stop on first blocked/failed step (default true)" })),
});

const GUARDED_BUILTIN_TOOLS = new Set(["bash", "powershell", "write", "edit"]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  const { gate, runner, getLlmConfig, visualSession, resultTools, onToolRegistered } = options;

  return (pi: ExtensionAPI): void => {
    const observeTool: ToolDefinition<typeof DesktopObserveParams, DesktopToolDetails> = {
      name: "desktop_observe",
      label: "Desktop Observe",
      description:
        "Read-only Windows desktop observation through HardPermissionGate. Prefer structured windowId over raw flags. Examples: command='list-windows'; command='snapshot' windowId='w-123' targetWindow='Title'.",
      parameters: DesktopObserveParams,
      annotations: { readOnlyHint: true },
      async execute(_toolCallId, params) {
        const { decision, result } = await gate.execute(
          {
            command: params.command,
            args: params.args,
            windowId: params.windowId,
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
        "Gated Windows desktop action through HardPermissionGate. Prefer structured fields (x/y, windowId, key, targetRef, text, targetApp) over raw CLI flags — delivery flags (--headed/--force/--xy/--stdin) are auto-compiled after gate approval. For text input without a UIA @ref, use desktop_type_at(x, y, text).",
      parameters: DesktopActParams,
      async execute(_toolCallId, params) {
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

    const screenLocateTool: ToolDefinition<typeof DesktopScreenLocateParams, DesktopToolDetails> = {
      name: "desktop_screen_locate",
      label: "Desktop Screen Locate",
      description:
        "Visual GUI grounding: captures a screenshot (with red crosshair showing the last click if any) and asks the vision model for exact screen pixel coordinates (x, y). Use for Electron/self-drawn apps like QQ/WeChat where UIA cannot find the input box or buttons.",
      parameters: DesktopScreenLocateParams,
      annotations: { readOnlyHint: true },
      async execute(_toolCallId, params) {
        const decision = await gate.evaluate({
          command: "screenshot",
          args: params.windowId ? ["--window-id", params.windowId] : ["--screen", "0"],
          targetWindow: params.targetWindow,
          source: "pi:desktop_screen_locate",
        });
        if (!decision.allowed) {
          return formatGateResult(decision, undefined);
        }
        const llmCfg = getLlmConfig?.() ?? null;
        if (!llmCfg || !visualSession) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  found: false,
                  error: !llmCfg ? "LLM_UNCONFIGURED" : "VISUAL_SESSION_UNAVAILABLE",
                }),
              },
            ],
            details: { blocked: false, decision },
          };
        }
        try {
          const located = await visualSession.locateTargetOnScreen({
            target: params.target,
            ...(params.windowId ? { windowId: params.windowId } : {}),
            runner,
            llmConfig: llmCfg,
          });
          return {
            content: [{ type: "text", text: JSON.stringify(located) }],
            details: { blocked: false, decision },
          };
        } catch (err) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  found: false,
                  error: err instanceof Error ? err.message : String(err),
                }),
              },
            ],
            details: { blocked: false, decision },
          };
        }
      },
    };

    const typeAtTool: ToolDefinition<typeof DesktopTypeAtParams, DesktopToolDetails> = {
      name: "desktop_type_at",
      label: "Desktop Type At",
      description:
        "Ref-free coordinate click + Chinese UTF-8 clipboard paste (with --headed). Does NOT require a UIA @ref. Use pressEnter=false first, call desktop_visual_verify to confirm text is in the right input box, then send.",
      parameters: DesktopTypeAtParams,
      async execute(_toolCallId, params) {
        const px = Math.round(params.x);
        const py = Math.round(params.y);
        const check = await gate.evaluate({
          command: "type",
          args: ["--headed", `${px},${py}`],
          text: params.text,
          targetWindow: params.targetWindow,
          source: "pi:desktop_type_at",
        });
        if (!check.allowed) {
          return formatGateResult(check, undefined);
        }

        if (params.windowId) {
          await gate.execute(
            {
              command: "focus-window",
              windowId: params.windowId,
              targetWindow: params.targetWindow,
              source: "pi:desktop_type_at",
            },
            runner,
          );
          await sleep(80);
        }

        const clickRes = await gate.execute(
          {
            command: "mouse-click",
            args: ["--headed", "--xy", `${px},${py}`],
            targetWindow: params.targetWindow,
            source: "pi:desktop_type_at",
          },
          runner,
        );
        if (!clickRes.decision.allowed || !clickRes.result?.ok) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  stage: "mouse-click",
                  blocked: !clickRes.decision.allowed,
                  error: clickRes.result?.error?.code ?? clickRes.decision.reason,
                }),
              },
            ],
            details: {
              blocked: !clickRes.decision.allowed,
              decision: clickRes.decision,
              result: clickRes.result,
            },
          };
        }
        visualSession?.recordClick(px, py, params.windowId);
        await sleep(120);

        const clipRes = await gate.execute(
          {
            command: "clipboard-set",
            args: ["--headed", "--stdin"],
            text: params.text,
            targetWindow: params.targetWindow,
            source: "pi:desktop_type_at",
          },
          runner,
        );
        if (!clipRes.decision.allowed || !clipRes.result?.ok) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  stage: "clipboard-set",
                  blocked: !clipRes.decision.allowed,
                  error: clipRes.result?.error?.code ?? clipRes.decision.reason,
                }),
              },
            ],
            details: {
              blocked: !clipRes.decision.allowed,
              decision: clipRes.decision,
              result: clipRes.result,
            },
          };
        }

        const pasteRes = await gate.execute(
          {
            command: "press",
            args: ["--headed", "ctrl+v"],
            targetWindow: params.targetWindow,
            source: "pi:desktop_type_at",
          },
          runner,
        );
        if (!pasteRes.decision.allowed || !pasteRes.result?.ok) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  stage: "paste-ctrl-v",
                  blocked: !pasteRes.decision.allowed,
                  error: pasteRes.result?.error?.code ?? pasteRes.decision.reason,
                }),
              },
            ],
            details: {
              blocked: !pasteRes.decision.allowed,
              decision: pasteRes.decision,
              result: pasteRes.result,
            },
          };
        }

        let enterPressed = false;
        if (params.pressEnter === true) {
          await sleep(100);
          const enterRes = await gate.execute(
            {
              command: "press",
              args: ["--headed", "return"],
              targetWindow: params.targetWindow,
              source: "pi:desktop_type_at",
            },
            runner,
          );
          enterPressed = Boolean(enterRes.decision.allowed && enterRes.result?.ok);
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: true,
                x: px,
                y: py,
                textLength: params.text.length,
                pasted: true,
                enterPressed,
                nextHint:
                  "Call desktop_visual_verify to confirm text landed in the intended box before sending.",
              }),
            },
          ],
          details: { blocked: false, decision: check, result: pasteRes.result },
        };
      },
    };

    const visualVerifyTool: ToolDefinition<typeof DesktopVisualVerifyParams, DesktopToolDetails> = {
      name: "desktop_visual_verify",
      label: "Desktop Visual Verify",
      description:
        "Takes a fresh screenshot (with red crosshair marking last click) and uses the vision model to objectively verify whether an expectation is visibly true on screen.",
      parameters: DesktopVisualVerifyParams,
      annotations: { readOnlyHint: true },
      async execute(_toolCallId, params) {
        const decision = await gate.evaluate({
          command: "screenshot",
          args: params.windowId ? ["--window-id", params.windowId] : ["--screen", "0"],
          targetWindow: params.targetWindow,
          source: "pi:desktop_visual_verify",
        });
        if (!decision.allowed) {
          return formatGateResult(decision, undefined);
        }
        const llmCfg = getLlmConfig?.() ?? null;
        if (!llmCfg || !visualSession) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  verified: false,
                  observed: "",
                  error: !llmCfg ? "LLM_UNCONFIGURED" : "VISUAL_SESSION_UNAVAILABLE",
                }),
              },
            ],
            details: { blocked: false, decision },
          };
        }
        try {
          const checked = await visualSession.verifyScreenWithVision({
            expectation: params.expectation,
            ...(params.windowId ? { windowId: params.windowId } : {}),
            runner,
            llmConfig: llmCfg,
          });
          return {
            content: [{ type: "text", text: JSON.stringify(checked) }],
            details: { blocked: false, decision },
          };
        } catch (err) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  verified: false,
                  observed: "",
                  error: err instanceof Error ? err.message : String(err),
                }),
              },
            ],
            details: { blocked: false, decision },
          };
        }
      },
    };

    pi.registerTool(screenLocateTool);
    onToolRegistered?.(screenLocateTool.name, screenLocateTool);

    pi.registerTool(typeAtTool);
    onToolRegistered?.(typeAtTool.name, typeAtTool);

    pi.registerTool(visualVerifyTool);
    onToolRegistered?.(visualVerifyTool.name, visualVerifyTool);

    const batchTool: ToolDefinition<typeof DesktopBatchParams, { blocked: boolean; results: unknown[] }> = {
      name: "desktop_batch",
      label: "Desktop Batch",
      description:
        "Execute up to 10 sequential desktop commands in ONE turn (huge speedup & token savings). Example: [{command:'launch',args:['记事本']},{command:'wait',waitMs:450},{command:'list-windows'}]. Every step still goes through HardPermissionGate.",
      parameters: DesktopBatchParams,
      async execute(_toolCallId, params) {
        const stopOnError = params.stopOnError !== false;
        const steps = params.steps.slice(0, 10);
        const results: Array<Record<string, unknown>> = [];
        let anyBlocked = false;
        let allOk = true;

        for (let i = 0; i < steps.length; i += 1) {
          const step = steps[i];
          const cmd = String(step.command ?? "").trim().toLowerCase();
          if (cmd === "wait") {
            const ms = Math.max(0, Math.min(2000, Number(step.waitMs ?? step.args?.[0] ?? 250)));
            await sleep(ms);
            results.push({ step: i + 1, command: "wait", ok: true, waitedMs: ms });
            continue;
          }

          const { decision, result } = await gate.execute(
            {
              command: step.command,
              args: step.args,
              x: step.x,
              y: step.y,
              windowId: step.windowId,
              key: step.key,
              targetApp: step.targetApp,
              targetWindow: step.targetWindow,
              targetRef: step.targetRef,
              text: step.text,
              source: "pi:desktop_batch",
            },
            runner,
          );

          if (!decision.allowed) {
            anyBlocked = true;
            allOk = false;
            results.push({
              step: i + 1,
              command: step.command,
              blocked: true,
              reason: decision.reason,
            });
            if (stopOnError) break;
            continue;
          }

          const stepOk = Boolean(result?.ok);
          if (!stepOk) allOk = false;
          results.push({
            step: i + 1,
            command: step.command,
            ok: stepOk,
            ...(result?.data !== undefined ? { data: result.data } : {}),
            ...(result?.error !== undefined ? { error: result.error } : {}),
          });

          if (!stepOk && stopOnError) break;

          if (step.waitMs && step.waitMs > 0) {
            await sleep(Math.max(0, Math.min(2000, Number(step.waitMs))));
          }
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: allOk && !anyBlocked,
                blocked: anyBlocked,
                completedSteps: results.length,
                totalSteps: steps.length,
                results,
              }),
            },
          ],
          details: { blocked: anyBlocked, results },
        };
      },
    };

    pi.registerTool(batchTool);
    onToolRegistered?.(batchTool.name, batchTool);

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
