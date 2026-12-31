import path from "node:path";
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionEvent,
  type ModelRuntime,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { HardPermissionGate } from "../gate/hard-gate.ts";
import type { DesktopRunner } from "../gate/types.ts";
import type { VisualGroundingSession } from "../desktop/visual-grounding.ts";
import type { HabitMemorySlot } from "../slots/memory.ts";
import type { ResultToolPlugin } from "../slots/tools.ts";
import { createConfiguredModelRuntime, type LlmConfig } from "./llm-config.ts";
import {
  createDesktopExtension,
  RunLoopGuard,
  type RegisteredToolHandler,
} from "./pi-desktop-extension.ts";

export const DEFAULT_PROJECT_ROOT = "F:\\新灵犀-新起跑";

export interface PromptToolEvent {
  toolCallId: string;
  toolName: string;
  args?: unknown;
  isError?: boolean;
  resultText?: string;
}

export interface PromptTokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  total: number;
}

export interface PromptRunResult {
  assistantText: string;
  toolEvents: PromptToolEvent[];
  usage?: PromptTokenUsage;
  aborted?: boolean;
}

export interface LingxiHarnessOptions {
  gate: HardPermissionGate;
  runner: DesktopRunner;
  projectRoot?: string;
  llmConfig?: LlmConfig;
  getLlmConfig?: () => LlmConfig | null;
  visualSession?: VisualGroundingSession;
  systemPrompt?: string;
  resultTools?: ResultToolPlugin[];
  memorySlot?: HabitMemorySlot;
  maxToolCalls?: number;
  maxRunMs?: number;
}

export interface LingxiHarness {
  session: AgentSession;
  activeTools: string[];
  invokeTool(
    name: string,
    params: Record<string, unknown>,
    opts?: { signal?: AbortSignal },
  ): Promise<unknown>;
  prompt(text: string, opts?: { signal?: AbortSignal }): Promise<PromptRunResult>;
  abort(): Promise<void>;
  dispose(): Promise<void> | void;
}

function extractResultText(result: unknown): string | undefined {
  if (!result || typeof result !== "object") {
    return undefined;
  }
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return undefined;
  }
  const textParts: string[] = [];
  for (const part of content) {
    if (part && typeof part === "object" && (part as { type?: unknown }).type === "text") {
      const text = (part as { text?: unknown }).text;
      if (typeof text === "string") {
        textParts.push(text);
      }
    }
  }
  return textParts.length > 0 ? textParts.join("\n") : undefined;
}

export async function createLingxiHarness(
  options: LingxiHarnessOptions,
): Promise<LingxiHarness> {
  const projectRoot = options.projectRoot ?? DEFAULT_PROJECT_ROOT;
  const agentDir = path.join(projectRoot, ".pi-runtime");

  const registeredTools: RegisteredToolHandler = new Map();
  let activeRunController: AbortController | null = null;
  let activeRunGuard: RunLoopGuard | undefined;

  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: false },
  });
  const sessionManager = SessionManager.inMemory(projectRoot);

  let modelRuntime: ModelRuntime | undefined;
  let configuredModel: Awaited<ReturnType<typeof createConfiguredModelRuntime>>["model"] | undefined;
  if (options.llmConfig) {
    const configured = await createConfiguredModelRuntime(options.llmConfig, agentDir);
    modelRuntime = configured.modelRuntime;
    configuredModel = configured.model;
  }

  const habitPrompt = options.memorySlot?.formatForSystemPrompt() ?? "";
  const effectiveSystemPrompt = [options.systemPrompt ?? "", habitPrompt]
    .filter(Boolean)
    .join("\n\n");

  const resourceLoader = new DefaultResourceLoader({
    cwd: projectRoot,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    ...(effectiveSystemPrompt
      ? { systemPromptOverride: () => effectiveSystemPrompt }
      : {}),
    extensionFactories: [
      createDesktopExtension({
        gate: options.gate,
        runner: options.runner,
        getLlmConfig: options.getLlmConfig ?? (options.llmConfig ? () => options.llmConfig ?? null : undefined),
        getRunSignal: () => activeRunController?.signal,
        getRunGuard: () => activeRunGuard,
        visualSession: options.visualSession,
        resultTools: options.resultTools,
        onToolRegistered: (name: string, toolDef: ToolDefinition<any, any, any>) => {
          registeredTools.set(name, toolDef);
        },
      }),
    ],
  });
  await resourceLoader.reload();

  const { session } = await createAgentSession({
    cwd: projectRoot,
    agentDir,
    noTools: "builtin",
    resourceLoader,
    sessionManager,
    settingsManager,
    ...(modelRuntime ? { modelRuntime } : {}),
    ...(configuredModel ? { model: configuredModel } : {}),
    ...(options.llmConfig ? { thinkingLevel: options.llmConfig.thinkingLevel } : {}),
  });

  await session.bindExtensions({});

  const activeTools = session.getActiveToolNames();

  return {
    session,
    activeTools,
    async invokeTool(
      name: string,
      params: Record<string, unknown>,
      opts?: { signal?: AbortSignal },
    ): Promise<unknown> {
      const tool = registeredTools.get(name);
      if (!tool) {
        throw new Error(`Tool '${name}' is not registered in LingxiHarness`);
      }
      return tool.execute(
        `harness-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        params,
        opts?.signal,
        undefined,
        undefined as any,
      );
    },
    async prompt(text: string, opts?: { signal?: AbortSignal }): Promise<PromptRunResult> {
      const toolEvents: PromptToolEvent[] = [];
      const eventIndex = new Map<string, PromptToolEvent>();
      const usage: PromptTokenUsage = { input: 0, output: 0, cacheRead: 0, total: 0 };
      let sawUsage = false;

      const runController = new AbortController();
      activeRunController = runController;
      activeRunGuard =
        options.maxToolCalls && options.maxToolCalls > 0
          ? new RunLoopGuard({ maxToolCalls: options.maxToolCalls })
          : undefined;
      const runTimer =
        options.maxRunMs && options.maxRunMs > 0
          ? setTimeout(() => {
              if (!runController.signal.aborted) {
                runController.abort();
              }
              void session.abort();
            }, options.maxRunMs)
          : null;
      const onExternalAbort = () => {
        if (!runController.signal.aborted) {
          runController.abort();
        }
        void session.abort();
      };
      if (opts?.signal) {
        if (opts.signal.aborted) {
          activeRunController = null;
          return { assistantText: "", toolEvents, aborted: true };
        }
        opts.signal.addEventListener("abort", onExternalAbort, { once: true });
      }

      const unsubscribe = session.subscribe((event: AgentSessionEvent) => {
        if (event.type === "tool_execution_start") {
          const record: PromptToolEvent = {
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            args: event.args,
          };
          toolEvents.push(record);
          eventIndex.set(event.toolCallId, record);
        } else if (event.type === "tool_execution_end") {
          let record = eventIndex.get(event.toolCallId);
          if (!record) {
            record = {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
            };
            toolEvents.push(record);
            eventIndex.set(event.toolCallId, record);
          }
          record.isError = event.isError;
          const resultText = extractResultText(event.result);
          if (resultText !== undefined) {
            record.resultText = resultText;
          }
        } else if (event.type === "message_end") {
          const rawUsage = (event as { message?: { role?: string; usage?: Record<string, unknown> } }).message;
          if (rawUsage?.role === "assistant" && rawUsage.usage) {
            const u = rawUsage.usage;
            const inp = Number(u.input ?? u.inputTokens ?? u.prompt_tokens ?? 0);
            const out = Number(u.output ?? u.outputTokens ?? u.completion_tokens ?? 0);
            const cr = Number(u.cacheRead ?? u.cache_read_input_tokens ?? 0);
            const tot = Number(u.totalTokens ?? u.total_tokens ?? inp + out + cr);
            if (Number.isFinite(inp)) usage.input += inp;
            if (Number.isFinite(out)) usage.output += out;
            if (Number.isFinite(cr)) usage.cacheRead += cr;
            if (Number.isFinite(tot)) usage.total += tot;
            sawUsage = true;
          }
        }
      });

      try {
        await session.prompt(text);
        return {
          assistantText: session.getLastAssistantText() ?? "",
          toolEvents,
          ...(sawUsage ? { usage } : {}),
          ...(runController.signal.aborted ? { aborted: true } : {}),
        };
      } catch (err) {
        if (runController.signal.aborted) {
          return {
            assistantText: "",
            toolEvents,
            ...(sawUsage ? { usage } : {}),
            aborted: true,
          };
        }
        throw err;
      } finally {
        if (runTimer) clearTimeout(runTimer);
        opts?.signal?.removeEventListener("abort", onExternalAbort);
        if (activeRunController === runController) {
          activeRunController = null;
          activeRunGuard = undefined;
        }
        unsubscribe();
      }
    },
    async abort(): Promise<void> {
      activeRunController?.abort();
      await session.abort();
    },
    dispose(): Promise<void> | void {
      session.dispose();
      if (modelRuntime) {
        return modelRuntime.dispose();
      }
      return undefined;
    },
  };
}
