import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionFactory,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { findSecretOrProtectedViolation, HardPermissionGate } from "../gate/hard-gate.ts";
import type {
  DesktopActionReceipt,
  DesktopEnvelope,
  DesktopRunner,
  GateDecision,
} from "../gate/types.ts";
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
  visualSession?: VisualGroundingSession;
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

const CONDITION_WAIT_FLAG_PREFIXES = [
  "--window",
  "--event",
  "--element",
  "--text",
  "--menu",
  "--notification",
  "--surface",
  "--app",
  "--predicate",
  "--timeout",
] as const;

function abortableSleep(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  if (ms <= 0) {
    return Promise.resolve(true);
  }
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

function isDelivered(res: { decision: GateDecision; result?: DesktopEnvelope }): boolean {
  return Boolean(
    res.decision.allowed &&
      res.result?.ok &&
      !res.result?.aborted &&
      (res.result.receipt ? res.result.receipt.delivered : true),
  );
}

function isConditionWaitStep(step: {
  windowId?: string;
  targetRef?: string;
  args?: string[];
}): boolean {
  if (step.windowId || step.targetRef) return true;
  if (!step.args || step.args.length === 0) return false;
  return step.args.some((arg) => {
    const lower = String(arg ?? "").trim().toLowerCase();
    return CONDITION_WAIT_FLAG_PREFIXES.some((prefix) => lower.startsWith(prefix));
  });
}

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
  const { gate, runner, getLlmConfig, getRunSignal, getRunGuard, visualSession, resultTools, onToolRegistered } = options;

  return (pi: ExtensionAPI): void => {
    const observeTool: ToolDefinition<typeof DesktopObserveParams, DesktopToolDetails> = {
      name: "desktop_observe",
      label: "Desktop Observe",
      description:
        "Read-only Windows desktop observation through HardPermissionGate. Prefer structured windowId over raw flags. Examples: command='list-windows'; command='snapshot' windowId='w-123' targetWindow='Title'.",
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
        "Gated Windows desktop action through HardPermissionGate. Prefer structured fields (x/y, windowId, key, targetRef, text, targetApp) over raw CLI flags — delivery flags (--headed/--force/--xy/--stdin) are auto-compiled after gate approval. For text input without a UIA @ref, use desktop_type_at(x, y, text).",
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

    const screenLocateTool: ToolDefinition<typeof DesktopScreenLocateParams, DesktopToolDetails> = {
      name: "desktop_screen_locate",
      label: "Desktop Screen Locate",
      description:
        "Visual GUI grounding: captures a screenshot (with red crosshair showing the last click if any) and asks the vision model for exact screen pixel coordinates (x, y). Use for Electron/self-drawn apps like QQ/WeChat where UIA cannot find the input box or buttons.",
      parameters: DesktopScreenLocateParams,
      annotations: { readOnlyHint: true },
      async execute(_toolCallId, params, signal) {
        const effSignal = mergeAbortSignals(signal, getRunSignal?.());
        if (effSignal?.aborted) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, aborted: true, found: false, error: "ABORTED" }) }],
            details: {
              blocked: false,
              aborted: true,
              decision: {
                allowed: false,
                tier: "tier0_readonly",
                reason: "Aborted by stop signal",
                requiresConfirmation: false,
                auditEntry: {
                  timestamp: new Date().toISOString(),
                  source: "pi:desktop_screen_locate",
                  command: "screenshot",
                  args: [],
                  tier: "tier0_readonly",
                  allowed: false,
                  reason: "Aborted by stop signal",
                  executed: false,
                  aborted: true,
                },
              },
            },
          };
        }
        const trip = getRunGuard?.()?.checkAndRecord({
          tool: "desktop_screen_locate",
          command: "screenshot",
        });
        if (trip?.tripped) {
          return makeCircuitBreakResult(trip.reason!);
        }
        const decision = await gate.evaluate({
          command: "screenshot",
          args: params.windowId ? ["--window-id", params.windowId] : ["--screen", "0"],
          targetWindow: params.targetWindow,
          source: "pi:desktop_screen_locate",
        });
        if (!decision.allowed) {
          return formatGateResult(decision, undefined);
        }
        if (effSignal?.aborted) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, aborted: true, found: false, error: "ABORTED" }) }],
            details: { blocked: false, aborted: true, decision },
          };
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
            signal: effSignal,
          });
          return {
            content: [{ type: "text", text: JSON.stringify(located) }],
            details: { blocked: false, decision },
          };
        } catch (err) {
          const isAbort = Boolean(effSignal?.aborted) || (err instanceof Error && err.name === "AbortError");
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  aborted: isAbort,
                  found: false,
                  error: isAbort ? "ABORTED" : (err instanceof Error ? err.message : String(err)),
                }),
              },
            ],
            details: { blocked: false, ...(isAbort ? { aborted: true } : {}), decision },
          };
        }
      },
    };

    const typeAtTool: ToolDefinition<typeof DesktopTypeAtParams, DesktopToolDetails> = {
      name: "desktop_type_at",
      label: "Desktop Type At",
      description:
        "Ref-free coordinate click + Chinese UTF-8 clipboard paste (with --headed). Waits for real action completion receipts before each step and stops immediately on failure or abort. Use pressEnter=false first, call desktop_visual_verify to confirm text is in the right input box, then send.",
      parameters: DesktopTypeAtParams,
      async execute(_toolCallId, params, rawSignal) {
        const signal = mergeAbortSignals(rawSignal, getRunSignal?.());
        const trip = getRunGuard?.()?.checkAndRecord({
          tool: "desktop_type_at",
          command: "mouse-click",
          x: params.x,
          y: params.y,
        });
        if (trip?.tripped) {
          return makeCircuitBreakResult(trip.reason!);
        }
        const px = Math.round(params.x);
        const py = Math.round(params.y);
        const receipts: Array<{ stage: string; receipt?: DesktopActionReceipt }> = [];
        const makeStageFail = (
          stage: string,
          decision: GateDecision,
          result: DesktopEnvelope | undefined,
          aborted = false,
        ): AgentToolResult<DesktopToolDetails> => ({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: false,
                stage,
                blocked: !aborted && !decision.allowed,
                aborted,
                error: aborted
                  ? "ABORTED"
                  : (result?.error && typeof result.error === "object" ? result.error.code : result?.errorCode) ??
                    decision.reason,
                receipts,
              }),
            },
          ],
          details: {
            blocked: !aborted && !decision.allowed,
            ...(aborted ? { aborted: true } : {}),
            decision,
            ...(result ? { result } : {}),
          },
        });

        const check = await gate.evaluate({
          command: "type",
          args: ["--headed", `${px},${py}`],
          text: params.text,
          targetWindow: params.targetWindow,
          source: "pi:desktop_type_at",
          signal,
        });
        if (signal?.aborted) {
          return makeStageFail("precheck", check, undefined, true);
        }
        if (!check.allowed) {
          return formatGateResult(check, undefined);
        }

        if (params.windowId) {
          if (signal?.aborted) {
            return makeStageFail("focus-window", check, undefined, true);
          }
          const focusRes = await gate.execute(
            {
              command: "focus-window",
              windowId: params.windowId,
              targetWindow: params.targetWindow,
              source: "pi:desktop_type_at",
              signal,
            },
            runner,
          );
          receipts.push({ stage: "focus-window", ...(focusRes.result?.receipt ? { receipt: focusRes.result.receipt } : {}) });
          if (signal?.aborted || focusRes.result?.aborted) {
            return makeStageFail("focus-window", focusRes.decision, focusRes.result, true);
          }
          if (!isDelivered(focusRes)) {
            return makeStageFail("focus-window", focusRes.decision, focusRes.result, false);
          }
        }

        if (signal?.aborted) {
          return makeStageFail("mouse-click", check, undefined, true);
        }
        const clickRes = await gate.execute(
          {
            command: "mouse-click",
            args: ["--headed", "--xy", `${px},${py}`],
            targetWindow: params.targetWindow,
            source: "pi:desktop_type_at",
            signal,
          },
          runner,
        );
        receipts.push({ stage: "mouse-click", ...(clickRes.result?.receipt ? { receipt: clickRes.result.receipt } : {}) });
        if (signal?.aborted || clickRes.result?.aborted) {
          return makeStageFail("mouse-click", clickRes.decision, clickRes.result, true);
        }
        if (!isDelivered(clickRes)) {
          return makeStageFail("mouse-click", clickRes.decision, clickRes.result, false);
        }
        visualSession?.recordClick(px, py, params.windowId);

        if (signal?.aborted) {
          return makeStageFail("clipboard-set", check, undefined, true);
        }
        const clipRes = await gate.execute(
          {
            command: "clipboard-set",
            args: ["--headed", "--stdin"],
            text: params.text,
            targetWindow: params.targetWindow,
            source: "pi:desktop_type_at",
            signal,
          },
          runner,
        );
        receipts.push({ stage: "clipboard-set", ...(clipRes.result?.receipt ? { receipt: clipRes.result.receipt } : {}) });
        if (signal?.aborted || clipRes.result?.aborted) {
          return makeStageFail("clipboard-set", clipRes.decision, clipRes.result, true);
        }
        if (!isDelivered(clipRes)) {
          return makeStageFail("clipboard-set", clipRes.decision, clipRes.result, false);
        }

        if (signal?.aborted) {
          return makeStageFail("paste-ctrl-v", check, undefined, true);
        }
        const pasteRes = await gate.execute(
          {
            command: "press",
            args: ["--headed", "ctrl+v"],
            targetWindow: params.targetWindow,
            source: "pi:desktop_type_at",
            signal,
          },
          runner,
        );
        receipts.push({ stage: "paste-ctrl-v", ...(pasteRes.result?.receipt ? { receipt: pasteRes.result.receipt } : {}) });
        if (signal?.aborted || pasteRes.result?.aborted) {
          return makeStageFail("paste-ctrl-v", pasteRes.decision, pasteRes.result, true);
        }
        if (!isDelivered(pasteRes)) {
          return makeStageFail("paste-ctrl-v", pasteRes.decision, pasteRes.result, false);
        }

        let enterPressed = false;
        if (params.pressEnter === true) {
          if (signal?.aborted) {
            return makeStageFail("press-enter", check, undefined, true);
          }
          const enterRes = await gate.execute(
            {
              command: "press",
              args: ["--headed", "return"],
              targetWindow: params.targetWindow,
              source: "pi:desktop_type_at",
              signal,
            },
            runner,
          );
          receipts.push({ stage: "press-enter", ...(enterRes.result?.receipt ? { receipt: enterRes.result.receipt } : {}) });
          if (signal?.aborted || enterRes.result?.aborted) {
            return makeStageFail("press-enter", enterRes.decision, enterRes.result, true);
          }
          if (!isDelivered(enterRes)) {
            return makeStageFail("press-enter", enterRes.decision, enterRes.result, false);
          }
          enterPressed = true;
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
                receipts,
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
      async execute(_toolCallId, params, signal) {
        const effSignal = mergeAbortSignals(signal, getRunSignal?.());
        if (effSignal?.aborted) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, aborted: true, verified: false, observed: "", error: "ABORTED" }) }],
            details: {
              blocked: false,
              aborted: true,
              decision: {
                allowed: false,
                tier: "tier0_readonly",
                reason: "Aborted by stop signal",
                requiresConfirmation: false,
                auditEntry: {
                  timestamp: new Date().toISOString(),
                  source: "pi:desktop_visual_verify",
                  command: "screenshot",
                  args: [],
                  tier: "tier0_readonly",
                  allowed: false,
                  reason: "Aborted by stop signal",
                  executed: false,
                  aborted: true,
                },
              },
            },
          };
        }
        const trip = getRunGuard?.()?.checkAndRecord({
          tool: "desktop_visual_verify",
          command: "screenshot",
        });
        if (trip?.tripped) {
          return makeCircuitBreakResult(trip.reason!);
        }
        const decision = await gate.evaluate({
          command: "screenshot",
          args: params.windowId ? ["--window-id", params.windowId] : ["--screen", "0"],
          targetWindow: params.targetWindow,
          source: "pi:desktop_visual_verify",
        });
        if (!decision.allowed) {
          return formatGateResult(decision, undefined);
        }
        if (effSignal?.aborted) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, aborted: true, verified: false, observed: "", error: "ABORTED" }) }],
            details: { blocked: false, aborted: true, decision },
          };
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
            signal: effSignal,
          });
          return {
            content: [{ type: "text", text: JSON.stringify(checked) }],
            details: { blocked: false, decision },
          };
        } catch (err) {
          const isAbort = Boolean(effSignal?.aborted) || (err instanceof Error && err.name === "AbortError");
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  aborted: isAbort,
                  verified: false,
                  observed: "",
                  error: isAbort ? "ABORTED" : (err instanceof Error ? err.message : String(err)),
                }),
              },
            ],
            details: { blocked: false, ...(isAbort ? { aborted: true } : {}), decision },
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

    const batchTool: ToolDefinition<typeof DesktopBatchParams, { blocked: boolean; aborted?: boolean; results: unknown[] }> = {
      name: "desktop_batch",
      label: "Desktop Batch",
      description:
        "Execute up to 10 sequential desktop commands in ONE turn (huge speedup & token savings). Supports real event waits (e.g. {command:'wait',args:['--window','记事本','--timeout','3000']} or '--event window-opened') and stops with zero trailing steps on abort. Every step still goes through HardPermissionGate.",
      parameters: DesktopBatchParams,
      async execute(_toolCallId, params, rawSignal) {
        const signal = mergeAbortSignals(rawSignal, getRunSignal?.());
        const guard = getRunGuard?.();
        const batchTrip = guard?.checkAndRecord({ tool: "desktop_batch" });
        if (batchTrip?.tripped) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  blocked: true,
                  circuitBroken: true,
                  error: batchTrip.reason,
                  message: "单轮操作已达防死循环上限，请立即停止工具调用并向用户简短说明现状。",
                  completedSteps: 0,
                  totalSteps: params.steps.length,
                  results: [],
                }),
              },
            ],
            details: { blocked: true, results: [] },
          };
        }
        const stopOnError = params.stopOnError !== false;
        const steps = params.steps.slice(0, 10);
        const results: Array<Record<string, unknown>> = [];
        let anyBlocked = false;
        let aborted = false;
        let allOk = true;

        for (let i = 0; i < steps.length; i += 1) {
          if (signal?.aborted) {
            aborted = true;
            allOk = false;
            break;
          }

          const step = steps[i];
          const cmd = String(step.command ?? "").trim().toLowerCase();
          if (cmd === "wait" && !isConditionWaitStep(step)) {
            const ms = Math.max(0, Math.min(2000, Number(step.waitMs ?? step.args?.[0] ?? 250)));
            const finished = await abortableSleep(ms, signal);
            if (!finished) {
              aborted = true;
              allOk = false;
              results.push({ step: i + 1, command: "wait", ok: false, aborted: true, waitedMs: ms });
              break;
            }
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
              signal,
            },
            runner,
          );

          if (signal?.aborted || result?.aborted) {
            aborted = true;
            allOk = false;
            results.push({
              step: i + 1,
              command: step.command,
              ok: false,
              aborted: true,
              ...(result?.receipt ? { receipt: result.receipt } : {}),
              ...(result?.error !== undefined ? { error: result.error } : {}),
            });
            break;
          }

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

          const stepOk = isDelivered({ decision, result });
          if (!stepOk) allOk = false;
          results.push({
            step: i + 1,
            command: step.command,
            ok: stepOk,
            ...(result?.receipt ? { receipt: result.receipt } : {}),
            ...(result?.data !== undefined ? { data: result.data } : {}),
            ...(result?.error !== undefined ? { error: result.error } : {}),
          });

          if (!stepOk && stopOnError) break;

          if (step.waitMs && step.waitMs > 0) {
            const finished = await abortableSleep(Math.max(0, Math.min(2000, Number(step.waitMs))), signal);
            if (!finished) {
              aborted = true;
              allOk = false;
              break;
            }
          }
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: allOk && !anyBlocked && !aborted,
                blocked: anyBlocked,
                aborted,
                completedSteps: results.length,
                totalSteps: steps.length,
                results,
              }),
            },
          ],
          details: { blocked: anyBlocked, aborted, results },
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
