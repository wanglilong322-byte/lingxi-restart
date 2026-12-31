import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

export type LlmThinkingLevel = "off" | "minimal" | "low" | "medium" | "high";
export type LlmChannelMode = "magpie" | "custom";
export type LlmProtocol = "openai" | "anthropic" | "gemini";

export interface CustomLlmChannelConfig {
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  visionModel?: string;
}

export interface SavedLlmPrefs {
  channel: LlmChannelMode;
  magpieModel?: string;
  custom?: CustomLlmChannelConfig;
  model?: string;
  updatedAt?: string;
}

export function protocolToPiApi(protocol: LlmProtocol): {
  provider: string;
  api: string;
  defaultBaseUrl: string;
} {
  if (protocol === "anthropic") {
    return {
      provider: "anthropic-compatible",
      api: "anthropic-messages",
      defaultBaseUrl: "https://api.anthropic.com",
    };
  }
  if (protocol === "gemini") {
    return {
      provider: "google-compatible",
      api: "google-generative-ai",
      defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    };
  }
  return {
    provider: "openai-compatible",
    api: "openai-completions",
    defaultBaseUrl: "https://api.openai.com/v1",
  };
}

export function normalizeProtocolBaseUrl(protocol: LlmProtocol, rawUrl: string): string {
  const trimmed = String(rawUrl ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, "");
    if (protocol === "openai" && pathname === "") {
      return `${trimmed}/v1`;
    }
    if (protocol === "gemini" && pathname === "") {
      return `${trimmed}/v1beta`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export function maskApiKey(key: string): string {
  const trimmed = String(key ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.length < 8) return "****";
  return `****${trimmed.slice(-4)}`;
}

export function loadSavedLlmPrefs(prefsPath: string): SavedLlmPrefs {
  if (!existsSync(prefsPath)) {
    return { channel: "magpie" };
  }
  try {
    const parsed = JSON.parse(readFileSync(prefsPath, "utf8")) as Partial<SavedLlmPrefs>;
    const channel: LlmChannelMode = parsed.channel === "custom" ? "custom" : "magpie";
    const legacyModel = typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : undefined;
    const magpieModel =
      typeof parsed.magpieModel === "string" && parsed.magpieModel.trim()
        ? parsed.magpieModel.trim()
        : legacyModel;
    let custom: CustomLlmChannelConfig | undefined;
    if (parsed.custom && typeof parsed.custom === "object") {
      const pRaw = parsed.custom.protocol;
      const protocol: LlmProtocol =
        pRaw === "anthropic" || pRaw === "gemini" || pRaw === "openai" ? pRaw : "openai";
      custom = {
        protocol,
        baseUrl: typeof parsed.custom.baseUrl === "string" ? parsed.custom.baseUrl.trim() : "",
        apiKey: typeof parsed.custom.apiKey === "string" ? parsed.custom.apiKey.trim() : "",
        model: typeof parsed.custom.model === "string" ? parsed.custom.model.trim() : "",
        ...(typeof parsed.custom.visionModel === "string" && parsed.custom.visionModel.trim()
          ? { visionModel: parsed.custom.visionModel.trim() }
          : {}),
      };
    }
    return {
      channel,
      ...(magpieModel ? { magpieModel } : {}),
      ...(custom ? { custom } : {}),
      ...(typeof parsed.updatedAt === "string" ? { updatedAt: parsed.updatedAt } : {}),
    };
  } catch {
    return { channel: "magpie" };
  }
}

export function saveLlmPrefs(prefsPath: string, prefs: SavedLlmPrefs): void {
  mkdirSync(path.dirname(prefsPath), { recursive: true });
  writeFileSync(
    prefsPath,
    JSON.stringify(
      {
        ...prefs,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
    "utf8",
  );
}

export interface LlmConfig {
  provider: string;
  api: string;
  baseUrl?: string;
  model: string;
  visionModel?: string;
  supportsImages?: boolean;
  apiKey: string;
  thinkingLevel: LlmThinkingLevel;
  source: "env" | "dotenv" | "mixed";
}

export interface MagpieModelInfo {
  id: string;
  name: string;
  free: boolean;
  supportsImage: boolean;
  supportsTools: boolean;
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
  "LINGXI_VISION_MODEL",
  "LINGXI_LLM_API_KEY",
  "LINGXI_LLM_THINKING",
] as const;

const REALTIME_KEYS = [
  "LINGXI_REALTIME_ENABLED",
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

  const realtimeEnabledRaw = getVal("LINGXI_REALTIME_ENABLED").toLowerCase();
  if (realtimeEnabledRaw === "0" || realtimeEnabledRaw === "false" || realtimeEnabledRaw === "off") {
    return { config: null, missing: ["LINGXI_REALTIME_DISABLED"], envPath };
  }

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
  const visionModel = getVal("LINGXI_VISION_MODEL");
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
    ...(visionModel ? { visionModel } : {}),
    apiKey,
    thinkingLevel,
    source,
  };

  return { config, missing: [], envPath };
}

export async function fetchMagpieModels(
  baseUrl: string,
  timeoutMs = 3000,
): Promise<MagpieModelInfo[]> {
  if (!baseUrl) return [];
  const url = `${baseUrl.replace(/\/$/, "")}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return [];
    const payload = (await res.json()) as { data?: unknown[] };
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const out: MagpieModelInfo[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id) continue;
      const name =
        typeof item.display_name === "string" && item.display_name.trim()
          ? item.display_name.trim()
          : typeof item.name === "string" && item.name.trim()
            ? item.name.trim()
            : id;
      const modalities = item.modalities as { input?: unknown } | undefined;
      const inputMods = Array.isArray(modalities?.input) ? modalities.input : [];
      const supportsImage =
        inputMods.some((m) => String(m).toLowerCase() === "image") ||
        /omni|vl|vision|hy4|deepseek-v4|glm-5|qmodel|qfmodel|mmodel|claude|gpt-4|gemini/i.test(id);
      const pricing = item.pricing as { prompt?: unknown } | undefined;
      const promptPrice = pricing?.prompt !== undefined ? String(pricing.prompt).trim() : "";
      const free = promptPrice === "0" || promptPrice === "0.0" || promptPrice === "0.00";
      const supportsTools = item.tool_call === true;
      out.push({ id, name, free, supportsImage, supportsTools });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchModelsForProtocol(opts: {
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<MagpieModelInfo[]> {
  const base = normalizeProtocolBaseUrl(opts.protocol, opts.baseUrl);
  if (!base) return [];
  const timeoutMs = opts.timeoutMs ?? 5000;
  const key = String(opts.apiKey ?? "").trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let url = `${base}/models`;
    const headers: Record<string, string> = {};
    if (opts.protocol === "anthropic") {
      const apiBase = /\/v1$/i.test(base) ? base : `${base}/v1`;
      url = `${apiBase}/models`;
      if (key) headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
    } else if (opts.protocol === "gemini") {
      url = `${base}/models`;
      if (key) headers["x-goog-api-key"] = key;
    } else {
      if (key) headers.Authorization = `Bearer ${key}`;
    }

    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) return [];
    const payload = (await res.json()) as { data?: unknown[]; models?: unknown[] };
    const rawList = opts.protocol === "gemini"
      ? (Array.isArray(payload?.models) ? payload.models : [])
      : (Array.isArray(payload?.data) ? payload.data : []);
    const out: MagpieModelInfo[] = [];
    for (const raw of rawList) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const rawId =
        opts.protocol === "gemini"
          ? String(item.name ?? "").replace(/^models\//i, "").trim()
          : typeof item.id === "string"
            ? item.id.trim()
            : "";
      if (!rawId) continue;
      const name =
        typeof item.display_name === "string" && item.display_name.trim()
          ? item.display_name.trim()
          : typeof item.displayName === "string" && item.displayName.trim()
            ? item.displayName.trim()
            : typeof item.name === "string" && item.name.trim() && opts.protocol !== "gemini"
              ? item.name.trim()
              : rawId;
      const modalities = item.modalities as { input?: unknown } | undefined;
      const inputMods = Array.isArray(modalities?.input) ? modalities.input : [];
      const supportsImage =
        opts.protocol === "anthropic" ||
        opts.protocol === "gemini" ||
        inputMods.some((m) => String(m).toLowerCase() === "image") ||
        /omni|vl|vision|hy4|deepseek-v4|glm-5|qmodel|qfmodel|mmodel|claude|gpt-4|gpt-5|gemini/i.test(rawId);
      const pricing = item.pricing as { prompt?: unknown } | undefined;
      const promptPrice = pricing?.prompt !== undefined ? String(pricing.prompt).trim() : "";
      const free = promptPrice === "0" || promptPrice === "0.0" || promptPrice === "0.00";
      const supportsTools = item.tool_call === true || opts.protocol !== "openai";
      out.push({ id: rawId, name, free, supportsImage, supportsTools });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function probeLlmConnection(
  config: LlmConfig,
  timeoutMs = 12_000,
): Promise<{ ok: boolean; latencyMs: number; reply?: string; error?: string }> {
  const inferredProtocol: LlmProtocol =
    config.api === "anthropic-messages"
      ? "anthropic"
      : config.api === "google-generative-ai"
        ? "gemini"
        : "openai";
  const base = normalizeProtocolBaseUrl(inferredProtocol, config.baseUrl ?? "");
  if (!base) {
    return { ok: false, latencyMs: 0, error: "MISSING_BASE_URL" };
  }
  const key = config.apiKey || "local-no-key";
  const model = config.model;
  const startedAt = Date.now();
  const signal = AbortSignal.timeout(timeoutMs);

  try {
    let res: Response;
    if (config.api === "anthropic-messages") {
      const apiBase = /\/v1$/i.test(base) ? base : `${base}/v1`;
      res = await fetch(`${apiBase}/messages`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        signal,
        body: JSON.stringify({
          model,
          max_tokens: 16,
          messages: [{ role: "user", content: "Reply OK" }],
        }),
      });
    } else if (config.api === "google-generative-ai") {
      res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
        },
        signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply OK" }] }],
          generationConfig: { maxOutputTokens: 16, temperature: 0 },
        }),
      });
    } else {
      const isLocal = isLocalhostUrl(base);
      const isDashScope = /dashscope|qwencloud/i.test(base);
      const isReasoningGpt = /^(?:gpt-[56]|o[134])/i.test(model);
      res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        signal,
        body: JSON.stringify({
          model,
          max_tokens: 128,
          temperature: 0,
          ...(config.thinkingLevel === "off" && (isLocal || isDashScope)
            ? { enable_thinking: false }
            : {}),
          ...(config.thinkingLevel === "off" && isReasoningGpt
            ? { reasoning_effort: "low" }
            : {}),
          messages: [{ role: "user", content: "Reply OK" }],
        }),
      });
    }

    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        latencyMs,
        error: `HTTP_${res.status}: ${errText.slice(0, 160)}`,
      };
    }

    const data = (await res.json()) as Record<string, unknown>;
    let reply = "";
    if (config.api === "anthropic-messages") {
      const blocks = Array.isArray(data.content) ? data.content : [];
      reply = blocks
        .map((b) => (b && typeof b === "object" && "text" in b ? String((b as { text?: unknown }).text ?? "") : ""))
        .join("")
        .trim();
    } else if (config.api === "google-generative-ai") {
      const cands = Array.isArray(data.candidates) ? data.candidates : [];
      const first = cands[0] as { content?: { parts?: Array<{ text?: unknown }> } } | undefined;
      reply = (first?.content?.parts ?? [])
        .map((p) => String(p?.text ?? ""))
        .join("")
        .trim();
    } else {
      const choices = Array.isArray(data.choices) ? data.choices : [];
      const first = choices[0] as { message?: { content?: unknown } } | undefined;
      reply = String(first?.message?.content ?? "").trim();
    }

    return { ok: true, latencyMs, reply: reply.slice(0, 80) || "OK" };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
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
    const isOpenAiCompat = config.api === "openai-completions";
    const isDashScope = /dashscope|qwencloud/i.test(config.baseUrl);
    const isLocal = isLocalhostUrl(config.baseUrl);
    const supportsImages =
      config.supportsImages === true ||
      config.api === "anthropic-messages" ||
      config.api === "google-generative-ai" ||
      isLocal ||
      /omni|vl|vision|hy4|deepseek-v4|glm-5|qmodel|qfmodel|mmodel|claude|gpt-4|gpt-5|gemini/i.test(
        config.model,
      );
    modelRuntime.registerProvider(config.provider, {
      baseUrl: config.baseUrl,
      apiKey: config.apiKey || "local-no-key",
      api: config.api as Api,
      models: [
        {
          id: config.model,
          name: config.model,
          reasoning: isOpenAiCompat && (isDashScope || isLocal),
          input: supportsImages ? ["text", "image"] : ["text"],
          cost: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
          },
          contextWindow: 128000,
          maxTokens: 4096,
          ...(isOpenAiCompat && (isDashScope || isLocal)
            ? {
                compat: {
                  supportsStore: false,
                  supportsDeveloperRole: false,
                  supportsReasoningEffort: false,
                  thinkingFormat: "qwen" as const,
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
