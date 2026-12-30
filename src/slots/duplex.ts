export type DuplexPhase =
  | "idle"
  | "listening"
  | "thinking"
  | "speaking"
  | "interrupted";

export interface FrameInput {
  width?: number;
  height?: number;
  /** Normalized luminance/grayscale grid samples (0..255 or 0..1). */
  samples?: number[];
  /** Optional content hash fallback when samples are omitted. */
  hash?: string;
  timestampMs?: number;
  source?: string;
  force?: boolean;
}

export interface FrameDecision {
  accepted: boolean;
  reason: "first_frame" | "forced" | "keepalive" | "diff_exceeded" | "min_interval" | "low_diff";
  diffRatio: number;
  timestampMs: number;
  generation: number;
  keyframeSeq?: number;
}

export interface DuplexEvent {
  type: "phase" | "transcript" | "speech_start" | "speech_stop" | "interrupt" | "keyframe";
  generation: number;
  phase: DuplexPhase;
  timestamp: string;
  reason?: string;
  text?: string;
  isFinal?: boolean;
  abortedActiveRun?: boolean;
  diffRatio?: number;
  keyframeSeq?: number;
  source?: string;
}

export interface DuplexStats {
  phase: DuplexPhase;
  generation: number;
  speaking: boolean;
  activeSpeechText: string;
  partialTranscript: string;
  totalFrames: number;
  keyframesAccepted: number;
  framesDropped: number;
  dedupRatio: number;
  lastDiffRatio: number;
  lastKeyframeAt?: string;
}

export interface DuplexInterruptResult {
  generation: number;
  previousPhase: DuplexPhase;
  phase: DuplexPhase;
  stoppedSpeech: boolean;
  abortedActiveRun: boolean;
  reason: string;
}

export interface DuplexSlotOptions {
  minIntervalMs?: number;
  diffThreshold?: number;
  keepaliveMs?: number;
  onEvent?: (event: DuplexEvent) => void;
  onKeyframe?: (decision: FrameDecision, frame: FrameInput) => void;
}

function normalizeSampleValue(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v > 1 ? Math.min(1, Math.max(0, v / 255)) : Math.min(1, Math.max(0, v));
}

function computeFrameDiff(
  prev: FrameInput | undefined,
  next: FrameInput,
): number {
  if (!prev) return 1;
  if (
    Array.isArray(prev.samples) &&
    Array.isArray(next.samples) &&
    prev.samples.length > 0 &&
    next.samples.length > 0
  ) {
    const len = Math.min(prev.samples.length, next.samples.length);
    let totalDiff = 0;
    for (let i = 0; i < len; i += 1) {
      totalDiff += Math.abs(
        normalizeSampleValue(prev.samples[i]) - normalizeSampleValue(next.samples[i]),
      );
    }
    return Number((totalDiff / len).toFixed(4));
  }
  if (prev.hash && next.hash) {
    return prev.hash === next.hash ? 0 : 1;
  }
  return 1;
}

/**
 * Lightweight real-time duplex coordinator inspired by R4 narrator generation tickets
 * and share.js frame sampling — without R4's heavy Python live orchestrator.
 */
export class DuplexSlot {
  private readonly minIntervalMs: number;
  private readonly diffThreshold: number;
  private readonly keepaliveMs: number;
  private readonly onEvent?: (event: DuplexEvent) => void;
  private readonly onKeyframe?: (decision: FrameDecision, frame: FrameInput) => void;

  private phase: DuplexPhase = "idle";
  private generation = 0;
  private activeSpeechText = "";
  private partialTranscript = "";
  private abortHandler?: () => Promise<void> | void;

  private lastKeyframe?: FrameInput;
  private lastKeyframeTs = 0;
  private totalFrames = 0;
  private keyframesAccepted = 0;
  private framesDropped = 0;
  private lastDiffRatio = 0;

  constructor(options: DuplexSlotOptions = {}) {
    this.minIntervalMs = options.minIntervalMs ?? 150;
    this.diffThreshold = options.diffThreshold ?? 0.06;
    this.keepaliveMs = options.keepaliveMs ?? 10_000;
    this.onEvent = options.onEvent;
    this.onKeyframe = options.onKeyframe;
  }

  private emit(event: Omit<DuplexEvent, "generation" | "phase" | "timestamp">): void {
    this.onEvent?.({
      ...event,
      generation: this.generation,
      phase: this.phase,
      timestamp: new Date().toISOString(),
    });
  }

  bindAbortHandler(fn: (() => Promise<void> | void) | undefined): void {
    this.abortHandler = fn;
  }

  getGeneration(): number {
    return this.generation;
  }

  getPhase(): DuplexPhase {
    return this.phase;
  }

  setPhase(next: DuplexPhase, reason?: string): void {
    this.phase = next;
    this.emit({ type: "phase", ...(reason ? { reason } : {}) });
  }

  startSpeaking(text: string): number {
    this.generation += 1;
    this.activeSpeechText = text;
    this.phase = "speaking";
    this.emit({ type: "speech_start", text });
    return this.generation;
  }

  stopSpeaking(ticket?: number): boolean {
    if (ticket !== undefined && ticket !== this.generation) {
      return false;
    }
    const hadSpeech = this.activeSpeechText.length > 0;
    this.activeSpeechText = "";
    if (this.phase === "speaking") {
      this.phase = "idle";
    }
    if (hadSpeech) {
      this.emit({ type: "speech_stop" });
    }
    return hadSpeech;
  }

  updateTranscript(text: string, isFinal = false): void {
    this.partialTranscript = text;
    this.phase = isFinal ? "thinking" : "listening";
    this.emit({ type: "transcript", text, isFinal });
  }

  /**
   * Barge-in interrupt: bumps generation ticket, cuts playback state immediately,
   * and triggers the bound Pi session.abort() handler if active.
   */
  async interrupt(reason = "user_barge_in"): Promise<DuplexInterruptResult> {
    const previousPhase = this.phase;
    this.generation += 1;
    const stoppedSpeech = this.activeSpeechText.length > 0;
    this.activeSpeechText = "";
    this.phase = "interrupted";

    let abortedActiveRun = false;
    const handler = this.abortHandler;
    if (handler) {
      try {
        await handler();
        abortedActiveRun = true;
      } catch {
        abortedActiveRun = false;
      }
    }

    this.emit({
      type: "interrupt",
      reason,
      abortedActiveRun,
    });

    this.phase = "listening";
    return {
      generation: this.generation,
      previousPhase,
      phase: this.phase,
      stoppedSpeech,
      abortedActiveRun,
      reason,
    };
  }

  ingestFrame(frame: FrameInput): FrameDecision {
    const timestampMs = frame.timestampMs ?? Date.now();
    this.totalFrames += 1;

    const diffRatio = computeFrameDiff(this.lastKeyframe, frame);
    this.lastDiffRatio = diffRatio;

    const accept = (
      reason: "first_frame" | "forced" | "keepalive" | "diff_exceeded",
    ): FrameDecision => {
      this.keyframesAccepted += 1;
      this.lastKeyframe = frame;
      this.lastKeyframeTs = timestampMs;
      const decision: FrameDecision = {
        accepted: true,
        reason,
        diffRatio,
        timestampMs,
        generation: this.generation,
        keyframeSeq: this.keyframesAccepted,
      };
      this.onKeyframe?.(decision, frame);
      this.emit({
        type: "keyframe",
        reason,
        diffRatio,
        keyframeSeq: this.keyframesAccepted,
        ...(frame.source ? { source: frame.source } : {}),
      });
      return decision;
    };

    if (!this.lastKeyframe) {
      return accept("first_frame");
    }

    if (frame.force) {
      return accept("forced");
    }

    const elapsed = timestampMs - this.lastKeyframeTs;
    if (elapsed < this.minIntervalMs) {
      this.framesDropped += 1;
      return {
        accepted: false,
        reason: "min_interval",
        diffRatio,
        timestampMs,
        generation: this.generation,
      };
    }

    if (diffRatio >= this.diffThreshold) {
      return accept("diff_exceeded");
    }

    if (elapsed >= this.keepaliveMs) {
      return accept("keepalive");
    }

    this.framesDropped += 1;
    return {
      accepted: false,
      reason: "low_diff",
      diffRatio,
      timestampMs,
      generation: this.generation,
    };
  }

  getStats(): DuplexStats {
    const dedupRatio =
      this.totalFrames > 0
        ? Number((this.framesDropped / this.totalFrames).toFixed(4))
        : 0;
    return {
      phase: this.phase,
      generation: this.generation,
      speaking: this.activeSpeechText.length > 0,
      activeSpeechText: this.activeSpeechText,
      partialTranscript: this.partialTranscript,
      totalFrames: this.totalFrames,
      keyframesAccepted: this.keyframesAccepted,
      framesDropped: this.framesDropped,
      dedupRatio,
      lastDiffRatio: this.lastDiffRatio,
      ...(this.lastKeyframeTs > 0
        ? { lastKeyframeAt: new Date(this.lastKeyframeTs).toISOString() }
        : {}),
    };
  }
}
