import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

export type LlmThinkingLevel = "off" | "minimal" | "low" | "medium" | "high";

export interface LlmConfig {
  provider: string;
  api: string;
  baseUrl?: string;
  model: string;
  apiKey: string;
  thinkingLevel: LlmThinkingLevel;
  source: "env" | "dotenv" | "mixed";
}

export interface LoadLlmConfigResult {
  config: LlmConfig | null;
  missing: string[];
  envPath: string;
}

export interface RealtimeVoiceConfig {
  model: string;
  wsUrl: string;
  voice: string;
  apiKey: string;
  source: "env" | "dotenv" | "mixed";
}

export interface LoadRealtimeConfigResult {
  config: RealtimeVoiceConfig | null;
  missing: string[];
  envPath: string;
}

const VALID_THINKING_LEVELS: ReadonlySet<string> = new Set([
  "off",
  "minimal",
  "low",
  "medium",
  "high",
]);

const LLM_KEYS = [
  "LINGXI_LLM_PROVIDER",
  "LINGXI_LLM_API",
  "LINGXI_LLM_BASE_URL",
  "LINGXI_LLM_MODEL",
  "LINGXI_LLM_API_KEY",
  "LINGXI_LLM_THINKING",
] as const;

const REALTIME_KEYS = [
  "LINGXI_REALTIME_MODEL",
  "LINGXI_REALTIME_URL",
  "LINGXI_REALTIME_VOICE",
  "LINGXI_REALTIME_API_KEY",
  "LINGXI_LLM_BASE_URL",
  "LINGXI_LLM_API_KEY",
] as const;

export function deriveRealtimeWsUrl(baseUrl: string | undefined, model: string): string {
  const encodedModel = encodeURIComponent(model);
  const raw = (baseUrl ?? "").trim();
  if (/^wss?:\/\//i.test(raw)) {
    return /([?&])model=/i.test(raw)
      ? raw
      : `${raw}${raw.includes("?") ? "&" : "?"}model=${encodedModel}`;
  }
  if (/dashscope-intl\.aliyuncs\.com/i.test(raw)) {
    return `wss://dashscope-intl.aliyuncs.com/api-ws/v1/realtime?model=${encodedModel}`;
  }
  if (/dashscope\.aliyuncs\.com/i.test(raw) || (!raw && /^qwen.*realtime/i.test(model))) {
    return `wss://dashscope.aliyuncs.com/api-ws/v1/realtime?model=${encodedModel}`;
  }
  return "";
}

export function loadRealtimeConfig(
  projectRoot = "F:\\新灵犀-新起跑",
  envFilePath?: string,
  env: Record<string, string | undefined> = process.env,
): LoadRealtimeConfigResult {
  const envPath = envFilePath ?? path.join(projectRoot, ".env.local");
  const fileValues: Record<string, string> = existsSync(envPath)
    ? parseDotEnv(readFileSync(envPath, "utf8"))
    : {};

  let usedEnv = false;
  let usedDotenv = false;

  const getVal = (key: (typeof REALTIME_KEYS)[number]): string => {
    const envVal = env[key];
    if (envVal !== undefined && envVal.trim() !== "") {
      usedEnv = true;
      return envVal.trim();
    }
    const fileVal = fileValues[key];
    if (fileVal !== undefined && fileVal.trim() !== "") {
      usedDotenv = true;
      return fileVal.trim();
    }
    return "";
  };

  const explicitUrl = getVal("LINGXI_REALTIME_URL");
  const llmBaseUrl = getVal("LINGXI_LLM_BASE_URL");
  const explicitModel = getVal("LINGXI_REALTIME_MODEL");
  const isDashScope = /dashscope/i.test(llmBaseUrl);
  const model = explicitModel || (isDashScope || explicitUrl ? "qwen3.8-omni-flash-realtime" : "");
  const voice = getVal("LINGXI_REALTIME_VOICE") || "Tina";
  const wsUrl = deriveRealtimeWsUrl(explicitUrl || llmBaseUrl, model);
  const rawApiKey = getVal("LINGXI_REALTIME_API_KEY") || getVal("LINGXI_LLM_API_KEY");
  const localhostNoKeyAllowed = wsUrl.length > 0 && isLocalhostUrl(wsUrl.replace(/^ws/i, "http"));
  const apiKey = rawApiKey || (localhostNoKeyAllowed ? "local-no-key" : "");

  const missing: string[] = [];
  if (!model) {
    missing.push("LINGXI_REALTIME_MODEL");
  }
  if (!wsUrl) {
    missing.push("LINGXI_REALTIME_URL");
  }
  if (!apiKey) {
    missing.push("LINGXI_REALTIME_API_KEY");
  }

  if (missing.length > 0) {
    return { config: null, missing, envPath };
  }

  const source: RealtimeVoiceConfig["source"] =
    usedEnv && usedDotenv ? "mixed" : usedEnv ? "env" : "dotenv";

  return {
    config: {
      model,
      wsUrl,
      voice,
      apiKey,
      source,
    },
    missing: [],
    envPath,
  };
}

export function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith("\"") && value.endsWith("\"") && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function isLocalhostUrl(urlString: string): boolean {
  try {
    const url = new URL(urlString);
    return (
      url.hostname === "127.0.0.1" ||
      url.hostname === "localhost" ||
      url.hostname === "::1" ||
      url.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function loadLlmConfig(
  projectRoot = "F:\\新灵犀-新起跑",
  envFilePath?: string,
  env: Record<string, string | undefined> = process.env,
): LoadLlmConfigResult {
  const envPath = envFilePath ?? path.join(projectRoot, ".env.local");
  const fileValues: Record<string, string> = existsSync(envPath)
    ? parseDotEnv(readFileSync(envPath, "utf8"))
    : {};

  let usedEnv = false;
  let usedDotenv = false;

  const getVal = (key: (typeof LLM_KEYS)[number]): string => {
    const envVal = env[key];
    if (envVal !== undefined && envVal.trim() !== "") {
      usedEnv = true;
      return envVal.trim();
    }
    const fileVal = fileValues[key];
    if (fileVal !== undefined && fileVal.trim() !== "") {
      usedDotenv = true;
      return fileVal.trim();
    }
    return "";
  };

  const provider = getVal("LINGXI_LLM_PROVIDER") || "openai-compatible";
  const api = getVal("LINGXI_LLM_API") || "openai-completions";
  const baseUrl = getVal("LINGXI_LLM_BASE_URL");
  const model = getVal("LINGXI_LLM_MODEL");
  const rawApiKey = getVal("LINGXI_LLM_API_KEY");
  const rawThinking = (getVal("LINGXI_LLM_THINKING") || "off").toLowerCase();
  const thinkingLevel: LlmThinkingLevel = VALID_THINKING_LEVELS.has(rawThinking)
    ? (rawThinking as LlmThinkingLevel)
    : "off";

  const missing: string[] = [];
  if (!model) {
    missing.push("LINGXI_LLM_MODEL");
  }

  const localhostNoKeyAllowed = baseUrl.length > 0 && isLocalhostUrl(baseUrl);
  const apiKey = rawApiKey || (localhostNoKeyAllowed ? "local-no-key" : "");
  if (!apiKey) {
    missing.push("LINGXI_LLM_API_KEY");
  }

  if (missing.length > 0) {
    return { config: null, missing, envPath };
  }

  const source: LlmConfig["source"] =
    usedEnv && usedDotenv ? "mixed" : usedEnv ? "env" : "dotenv";

  const config: LlmConfig = {
    provider,
    api,
    ...(baseUrl ? { baseUrl } : {}),
    model,
    apiKey,
    thinkingLevel,
    source,
  };

  return { config, missing: [], envPath };
}

export async function createConfiguredModelRuntime(
  config: LlmConfig,
  agentDir: string,
): Promise<{ modelRuntime: ModelRuntime; model: Model<Api> }> {
  const modelRuntime = await ModelRuntime.create({
    authPath: path.join(agentDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });

  if (config.baseUrl) {
    const isDashScope = /dashscope|qwencloud/i.test(config.baseUrl);
    const supportsImages = /omni|vl|vision/i.test(config.model);
    modelRuntime.registerProvider(config.provider, {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey || "local-no-key",
      api: config.api as Api,
      models: [
        {
          id: config.model,
          name: config.model,
          reasoning: false,
          input: supportsImages ? ["text", "image"] : ["text"],
          cost: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
          },
          contextWindow: 128000,
          maxTokens: 4096,
          ...(isDashScope
            ? {
                compat: {
                  supportsStore: false,
                  supportsDeveloperRole: false,
                  supportsReasoningEffort: false,
                  maxTokensField: "max_tokens" as const,
                },
              }
            : {}),
        },
      ],
    });
  } else {
    await modelRuntime.setRuntimeApiKey(config.provider, config.apiKey);
  }

  const model = modelRuntime.getModel(config.provider, config.model);
  if (!model) {
    await modelRuntime.dispose();
    throw new Error(
      `Model '${config.provider}/${config.model}' could not be resolved by ModelRuntime`,
    );
  }

  return { modelRuntime, model };
}
