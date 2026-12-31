import { findSecretOrProtectedViolation } from "../gate/hard-gate.ts";
import type { DesktopRunner } from "../gate/types.ts";
import type { LlmConfig } from "../harness/llm-config.ts";
import {
  buildCuaStepPrompt,
  callCuaVisionModel,
  computeWindowCaptureBounds,
  detectMentionedAppAliases,
  extractPngFromEnvelope,
  findActiveTargetWindow,
  findMatchingWindowDetailed,
  parseJsonObject,
  readPngDimensions,
  resolvePrimaryScreenBounds,
  shouldRouteToCuaLoop,
  type ScreenBounds,
  type SpeculativeStep1Plan,
} from "./cua-loop.ts";
import { parseFastDesktopIntent } from "./fast-intent.ts";
import type { PersistentJpegWorker } from "./jpeg-worker.ts";
import type { CuaMacroCache } from "./macro-cache.ts";

export interface SpeculationGateStats {
  prewarmCount: number;
  speculateStarted: number;
  speculateHits: number;
  speculateDiscards: number;
  activeState: "idle" | "speculating" | "ready";
}

export interface PrewarmDeps {
  runner: DesktopRunner;
  macroCache?: CuaMacroCache;
  jpegWorker?: PersistentJpegWorker;
}

export interface PrewarmResult {
  ok: boolean;
  blocked?: boolean;
  reason?: string;
  mentionedApp?: string | null;
  macroMatched?: boolean;
  jpegWorkerWarmed?: boolean;
  windowsCached?: boolean;
}

export interface SpeculateDeps {
  runner: DesktopRunner;
  llmConfig: LlmConfig;
  epoch: number;
  macroCache?: CuaMacroCache;
  jpegWorker?: PersistentJpegWorker;
  compressJpeg?: boolean;
  windowCapture?: boolean;
  vlmTimeoutMs?: number;
}

export interface StartSpeculationResult {
  started: boolean;
  alreadyReady?: boolean;
  alreadyRunning?: boolean;
  reason?: string;
  epoch?: number;
}

interface ActiveSpecEntry {
  id: number;
  promptNormalized: string;
  epoch: number;
  startedAt: number;
  abort: AbortController;
  promise: Promise<SpeculativeStep1Plan | null>;
}

const INTERRUPT_CLEAR_WINDOWS_REASONS = new Set([
  "user_emergency_stop",
  "user_voice_off",
  "user_mouse_takeover",
  "server_shutdown",
  "voice_cancel",
]);

export function normalizeSpecPrompt(text: string): string {
  return String(text ?? "").trim().replace(/\s+/g, " ");
}

/**
 * SpeculationGate — strictly read-only / locked-hand L1 prewarm + L2 preemptive generation.
 * Never imports or executes HardPermissionGate.execute(); only allows read-only
 * `list-windows`, `list-displays`, and `screenshot`.
 */
export class SpeculationGate {
  private cachedWindows: { data: unknown; at: number } | null = null;
  private inFlightListWindows: Promise<unknown> | null = null;
  private activeSpec: ActiveSpecEntry | null = null;
  private readyPlan: SpeculativeStep1Plan | null = null;
  private nextSpecId = 1;

  private prewarmCount = 0;
  private speculateStarted = 0;
  private speculateHits = 0;
  private speculateDiscards = 0;

  getStats(): SpeculationGateStats {
    const activeState: SpeculationGateStats["activeState"] = this.readyPlan
      ? "ready"
      : this.activeSpec
        ? "speculating"
        : "idle";
    return {
      prewarmCount: this.prewarmCount,
      speculateStarted: this.speculateStarted,
      speculateHits: this.speculateHits,
      speculateDiscards: this.speculateDiscards,
      activeState,
    };
  }

  getFreshWindows(maxAgeMs = 5000): { data: unknown; at: number } | null {
    if (!this.cachedWindows) return null;
    if (Date.now() - this.cachedWindows.at > maxAgeMs) return null;
    return this.cachedWindows;
  }

  private async fetchWindowsCached(
    runner: DesktopRunner,
    maxAgeMs: number,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const fresh = this.getFreshWindows(maxAgeMs);
    if (fresh) return fresh.data;

    if (!this.inFlightListWindows) {
      const p = (async () => {
        try {
          const res = await runner.run("list-windows", [], signal ? { signal } : undefined);
          if (res.ok && !res.aborted) {
            this.cachedWindows = { data: res.data, at: Date.now() };
            return res.data;
          }
          return null;
        } catch {
          return null;
        } finally {
          if (this.inFlightListWindows === p) {
            this.inFlightListWindows = null;
          }
        }
      })();
      this.inFlightListWindows = p;
    }

    if (!signal) return this.inFlightListWindows;
    if (signal.aborted) return null;

    return new Promise<unknown>((resolve) => {
      const onAbort = () => resolve(null);
      signal.addEventListener("abort", onAbort, { once: true });
      this.inFlightListWindows!.then(
        (data) => {
          signal.removeEventListener("abort", onAbort);
          resolve(data);
        },
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve(null);
        },
      );
    });
  }

  /**
   * L1 · 0 Token · Zero side effects: warm JPEG worker, check macro cache, and cache `list-windows`.
   */
  async prewarm(partialText: string, deps: PrewarmDeps): Promise<PrewarmResult> {
    const norm = normalizeSpecPrompt(partialText);
    const violation = findSecretOrProtectedViolation(norm);
    if (violation) {
      return { ok: false, blocked: true, reason: violation };
    }

    this.prewarmCount += 1;
    const mentioned = detectMentionedAppAliases(norm);
    const macroMatched = Boolean(deps.macroCache?.lookup(norm));
    const jpegWorkerWarmed = Boolean(deps.jpegWorker?.warmUp());

    await this.fetchWindowsCached(deps.runner, 3000);

    return {
      ok: true,
      mentionedApp: mentioned?.appName ?? null,
      macroMatched,
      jpegWorkerWarmed,
      windowsCached: Boolean(this.cachedWindows),
    };
  }

  /**
   * L2 · LiveKit preemptive_generation / Pipecat SpeculationGate style (locked hand).
   * Captures 1 read-only frame and runs VLM step 1 in the background without moving the mouse.
   */
  startSpeculation(prompt: string, deps: SpeculateDeps): StartSpeculationResult {
    const promptNormalized = normalizeSpecPrompt(prompt);
    if (promptNormalized.length < 4) {
      return { started: false, reason: "TOO_SHORT" };
    }
    const violation = findSecretOrProtectedViolation(promptNormalized);
    if (violation) {
      return { started: false, reason: "PROTECTED_OR_SECRET_BLOCKED" };
    }
    if (parseFastDesktopIntent(promptNormalized)) {
      return { started: false, reason: "FAST_INTENT" };
    }
    if (!shouldRouteToCuaLoop(promptNormalized)) {
      return { started: false, reason: "NOT_CUA" };
    }
    if (deps.macroCache?.lookup(promptNormalized)) {
      return { started: false, reason: "MACRO_CACHE_HIT" };
    }
    if (!deps.llmConfig?.baseUrl) {
      return { started: false, reason: "LLM_UNCONFIGURED" };
    }

    if (
      this.readyPlan &&
      this.readyPlan.promptNormalized === promptNormalized &&
      this.readyPlan.epoch === deps.epoch &&
      Date.now() - this.readyPlan.createdAt <= 8000
    ) {
      return { started: false, alreadyReady: true, epoch: deps.epoch };
    }

    if (
      this.activeSpec &&
      this.activeSpec.promptNormalized === promptNormalized &&
      this.activeSpec.epoch === deps.epoch
    ) {
      return { started: false, alreadyRunning: true, epoch: deps.epoch };
    }

    this.cancel("superseded_by_new_speculation");

    const myId = this.nextSpecId++;
    const abort = new AbortController();
    const signal = abort.signal;
    const model = deps.llmConfig.visionModel || deps.llmConfig.model;
    this.speculateStarted += 1;

    const promise = (async (): Promise<SpeculativeStep1Plan | null> => {
      try {
        const winData = await this.fetchWindowsCached(deps.runner, 4000, signal);
        if (signal.aborted) return null;

        const mentioned = detectMentionedAppAliases(promptNormalized);
        if (mentioned && winData !== null) {
          const matched = findMatchingWindowDetailed(winData, mentioned.aliases);
          if (matched && (matched.minimized || !matched.isFocused)) {
            // Do not waste VLM tokens capturing the wrong screen before focus-window runs.
            return null;
          }
        }

        const activeWindowInfo =
          deps.windowCapture !== false && winData !== null
            ? findActiveTargetWindow(winData, mentioned?.aliases ?? [])
            : null;

        let pngBuf: Buffer | null = null;
        let bounds: ScreenBounds | null = null;
        let captureMode: "window" | "screen" = "screen";
        let windowId: string | undefined;

        if (activeWindowInfo) {
          const winShot = await deps.runner.run(
            "screenshot",
            ["--window-id", activeWindowInfo.id],
            { signal },
          );
          if (signal.aborted || winShot.aborted) return null;
          const winPng = extractPngFromEnvelope(winShot);
          const winDims = winPng ? readPngDimensions(winPng) : null;
          if (winPng && winDims && winDims.width >= 200 && winDims.height >= 150) {
            pngBuf = winPng;
            bounds = computeWindowCaptureBounds(activeWindowInfo.bounds, winDims.width, winDims.height);
            captureMode = "window";
            windowId = activeWindowInfo.id;
          }
        }

        if (!pngBuf) {
          const shotEnv = await deps.runner.run("screenshot", [], { signal });
          if (signal.aborted || shotEnv.aborted) return null;
          pngBuf = extractPngFromEnvelope(shotEnv);
          if (!pngBuf) return null;
          const dims = readPngDimensions(pngBuf) ?? { width: 1920, height: 1080 };
          bounds = await resolvePrimaryScreenBounds(deps.runner, signal, {
            x: 0,
            y: 0,
            width: dims.width,
            height: dims.height,
          });
          if (signal.aborted) return null;
          captureMode = "screen";
        }

        const rawDims = readPngDimensions(pngBuf);
        let sentImgWidth = rawDims?.width ?? bounds!.width;
        let sentImgHeight = rawDims?.height ?? bounds!.height;
        let imgBuf = pngBuf;
        let imgMime: "image/jpeg" | "image/png" = "image/png";
        if (process.platform === "win32" && deps.compressJpeg !== false && pngBuf.length > 20_000 && deps.jpegWorker) {
          const compressed = await deps.jpegWorker.compress(pngBuf, {
            maxWidth: 1280,
            quality: 75,
            grid: true,
            signal,
            timeoutMs: 4000,
          });
          if (signal.aborted) return null;
          imgBuf = compressed.buf;
          imgMime = compressed.mime;
          if (compressed.width && compressed.height) {
            sentImgWidth = compressed.width;
            sentImgHeight = compressed.height;
          }
        }

        const vlmPrompt = buildCuaStepPrompt(promptNormalized, [], captureMode, sentImgWidth, sentImgHeight, "pixel");
        const vlmT0 = Date.now();
        const vlmOut = await callCuaVisionModel(
          deps.llmConfig,
          imgMime,
          imgBuf.toString("base64"),
          vlmPrompt,
          signal,
          deps.vlmTimeoutMs ?? 15_000,
        );
        const vlmMs = Date.now() - vlmT0;

        if (signal.aborted || this.activeSpec?.id !== myId) return null;

        const parsed = parseJsonObject(vlmOut.content);
        const action = typeof parsed?.action === "string" ? parsed.action.trim().toLowerCase() : "";
        if (!parsed || !action) return null;

        const plan: SpeculativeStep1Plan = {
          promptNormalized,
          epoch: deps.epoch,
          createdAt: Date.now(),
          model,
          captureMode,
          bounds: bounds!,
          imgWidth: sentImgWidth,
          imgHeight: sentImgHeight,
          ...(windowId ? { windowId } : {}),
          rawContent: vlmOut.content,
          vlmMs,
          usage: {
            input: Number.isFinite(vlmOut.input) ? vlmOut.input : 0,
            output: Number.isFinite(vlmOut.output) ? vlmOut.output : 0,
            total: Number.isFinite(vlmOut.total) ? vlmOut.total : 0,
          },
        };

        this.readyPlan = plan;
        return plan;
      } catch {
        return null;
      } finally {
        if (this.activeSpec?.id === myId) {
          this.activeSpec = null;
        }
      }
    })();

    this.activeSpec = {
      id: myId,
      promptNormalized,
      epoch: deps.epoch,
      startedAt: Date.now(),
      abort,
      promise,
    };

    return { started: true, epoch: deps.epoch };
  }

  async consume(
    prompt: string,
    opts?: { signal?: AbortSignal; maxAgeMs?: number },
  ): Promise<SpeculativeStep1Plan | null> {
    const norm = normalizeSpecPrompt(prompt);
    const maxAgeMs = opts?.maxAgeMs ?? 8000;
    const signal = opts?.signal;

    if (this.readyPlan) {
      const plan = this.readyPlan;
      this.readyPlan = null;
      if (plan.promptNormalized === norm && Date.now() - plan.createdAt <= maxAgeMs) {
        this.speculateHits += 1;
        return plan;
      }
      this.speculateDiscards += 1;
    }

    if (this.activeSpec) {
      if (this.activeSpec.promptNormalized !== norm) {
        this.cancel("prompt_mismatch");
        return null;
      }
      if (signal?.aborted) {
        this.cancel("caller_aborted");
        return null;
      }

      const active = this.activeSpec;
      let onAbort: (() => void) | undefined;
      const plan = await new Promise<SpeculativeStep1Plan | null>((resolve) => {
        if (signal) {
          onAbort = () => {
            this.cancel("caller_aborted");
            resolve(null);
          };
          signal.addEventListener("abort", onAbort, { once: true });
        }
        active.promise.then(
          (res) => resolve(res),
          () => resolve(null),
        );
      }).finally(() => {
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      });

      if (this.readyPlan && this.readyPlan === plan) {
        this.readyPlan = null;
      }
      if (plan && plan.promptNormalized === norm && Date.now() - plan.createdAt <= maxAgeMs) {
        this.speculateHits += 1;
        return plan;
      }
      if (plan) {
        this.speculateDiscards += 1;
      }
    }

    return null;
  }

  cancel(reason?: string): boolean {
    const hadAnything = Boolean(this.activeSpec || this.readyPlan);
    if (this.activeSpec) {
      try {
        this.activeSpec.abort.abort(reason ? new Error(reason) : undefined);
      } catch {
        // Ignore abort errors
      }
      this.activeSpec = null;
    }
    if (this.readyPlan) {
      this.readyPlan = null;
    }
    if (hadAnything) {
      this.speculateDiscards += 1;
    }
    if (reason && INTERRUPT_CLEAR_WINDOWS_REASONS.has(reason)) {
      this.cachedWindows = null;
    }
    return hadAnything;
  }
}
