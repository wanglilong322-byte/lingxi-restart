import WebSocket from "ws";
import type { RealtimeVoiceConfig } from "../harness/llm-config.ts";
import type { DuplexSlot, FrameDecision, FrameInput } from "../slots/duplex.ts";

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: WebSocket.RawData) => void): unknown;
  on(event: "close", listener: (code: number, reason: Buffer) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
}

export interface RealtimeToolSchema {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface RealtimeToolCallRequest {
  callId: string;
  name: string;
  args: Record<string, unknown>;
}

export interface RealtimeToolCallResult {
  output: string;
  blocked?: boolean;
  isError?: boolean;
}

export type RealtimeSessionMode = "work" | "chat";

export type RealtimeClientOutboundEvent =
  | {
      type: "ready";
      sessionId?: string;
      model: string;
      voice: string;
      mode: RealtimeSessionMode;
      inputSampleRate: 16000;
      outputSampleRate: 24000;
      generation: number;
    }
  | {
      type: "speech_started";
      generation: number;
    }
  | {
      type: "mode_changed";
      mode: RealtimeSessionMode;
      generation: number;
    }
  | {
      type: "barge_in" | "interrupt";
      generation: number;
      reason: string;
    }
  | {
      type: "speech_stopped";
      generation: number;
    }
  | {
      type: "user_transcript";
      text: string;
      isFinal: boolean;
      generation: number;
    }
  | {
      type: "assistant_transcript_delta";
      delta: string;
      generation: number;
    }
  | {
      type: "assistant_transcript_done";
      text: string;
      generation: number;
    }
  | {
      type: "audio_delta";
      audio: string;
      sampleRate: 24000;
      generation: number;
    }
  | {
      type: "tool_call_start";
      callId: string;
      name: string;
      args: Record<string, unknown>;
      generation: number;
    }
  | {
      type: "tool_call_end";
      callId: string;
      name: string;
      blocked: boolean;
      isError: boolean;
      summary: string;
      generation: number;
    }
  | {
      type: "response_done";
      status: string;
      generation: number;
      hasToolCalls?: boolean;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };

export interface QwenOmniRealtimeSessionOptions {
  config: RealtimeVoiceConfig;
  duplexSlot: DuplexSlot;
  instructions: string;
  mode?: RealtimeSessionMode;
  tools?: RealtimeToolSchema[];
  onToolCall?: (call: RealtimeToolCallRequest) => Promise<RealtimeToolCallResult>;
  onClientEvent: (event: RealtimeClientOutboundEvent) => void;
  onClose?: (code: number, reason: string) => void;
  createWebSocket?: (url: string, options: { headers: Record<string, string> }) => WebSocketLike;
}

const WS_CONNECTING = 0;
const WS_OPEN = 1;

export function sanitizeRealtimeMessage(text: string): string {
  return String(text || "")
    .replace(/Bearer\s+[A-Za-z0-9_.-]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_.-]{10,}/g, "[REDACTED]");
}

/**
 * Full-duplex WebSocket relay session for Alibaba Cloud DashScope
 * `qwen3.8-omni-flash-realtime` (16 kHz PCM16 input / 24 kHz PCM16 output).
 * Keeps API keys strictly on the backend and coordinates barge-in & keyframe
 * deduplication through `DuplexSlot`.
 */
export class QwenOmniRealtimeSession {
  private static readonly PRIME_SILENCE_B64 = Buffer.alloc(1280, 0).toString("base64");
  private readonly config: RealtimeVoiceConfig;
  private readonly duplexSlot: DuplexSlot;
  private readonly instructions: string;
  private readonly tools: RealtimeToolSchema[];
  private readonly onToolCall?: (call: RealtimeToolCallRequest) => Promise<RealtimeToolCallResult>;
  private readonly onClientEvent: (event: RealtimeClientOutboundEvent) => void;
  private readonly onClose?: (code: number, reason: string) => void;
  private readonly createWebSocket: (
    url: string,
    options: { headers: Record<string, string> },
  ) => WebSocketLike;

  private ws: WebSocketLike | null = null;
  private mode: RealtimeSessionMode;
  private ready = false;
  private closed = false;
  private hasAppendedAudio = false;
  private interruptedSeq = 0;
  private handledCallIds = new Set<string>();
  private pendingQueue: string[] = [];
  private activeResponse = false;
  private responseGeneration = 0;
  private speechTicket: number | undefined;
  private assistantTranscriptBuf = "";

  constructor(options: QwenOmniRealtimeSessionOptions) {
    this.config = options.config;
    this.duplexSlot = options.duplexSlot;
    this.instructions = options.instructions;
    this.mode = options.mode === "chat" ? "chat" : "work";
    this.tools = options.tools ?? [];
    this.onToolCall = options.onToolCall;
    this.onClientEvent = options.onClientEvent;
    this.onClose = options.onClose;
    this.createWebSocket =
      options.createWebSocket ??
      ((url, wsOpts) => new WebSocket(url, wsOpts) as unknown as WebSocketLike);
  }

  connect(): void {
    if (this.ws || this.closed) {
      return;
    }
    const headers: Record<string, string> = {};
    if (this.config.apiKey && this.config.apiKey !== "local-no-key") {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }

    const ws = this.createWebSocket(this.config.wsUrl, { headers });
    this.ws = ws;
    this.duplexSlot.bindAbortHandler(() => {
      this.cancelResponseOnly();
    });

    ws.on("open", () => {
      // DashScope sends `session.created` immediately after handshake.
    });

    ws.on("message", (raw) => {
      if (this.closed) return;
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      void this.handleUpstreamMessage(msg);
    });

    ws.on("error", (err) => {
      if (this.closed) return;
      this.onClientEvent({
        type: "error",
        code: "UPSTREAM_SOCKET_ERROR",
        message: sanitizeRealtimeMessage(err?.message || "WebSocket error"),
      });
    });

    ws.on("close", (code, reasonBuf) => {
      if (this.closed) return;
      this.closed = true;
      this.ready = false;
      this.activeResponse = false;
      this.duplexSlot.bindAbortHandler(undefined);
      this.onClose?.(code, sanitizeRealtimeMessage(reasonBuf?.toString?.() ?? ""));
    });
  }

  private sendRaw(payload: Record<string, unknown>, allowBeforeReady = false): void {
    if (this.closed || !this.ws) return;
    const encoded = JSON.stringify(payload);
    if (!allowBeforeReady && !this.ready) {
      if (this.pendingQueue.length < 40) {
        this.pendingQueue.push(encoded);
      }
      return;
    }
    if (this.ws.readyState === WS_OPEN) {
      this.ws.send(encoded);
    }
  }

  private flushPending(): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN || !this.ready) return;
    while (this.pendingQueue.length > 0) {
      const next = this.pendingQueue.shift()!;
      this.ws.send(next);
    }
  }

  private cancelResponseOnly(): void {
    if (this.activeResponse) {
      this.activeResponse = false;
      this.sendRaw({ type: "response.cancel" }, true);
    }
    if (this.speechTicket !== undefined) {
      this.duplexSlot.stopSpeaking(this.speechTicket);
      this.speechTicket = undefined;
    }
  }

  private buildSessionConfig(): Record<string, unknown> {
    const toolsBlock = this.tools.length > 0 ? { tools: this.tools, tool_choice: "auto" } : {};
    if (this.mode === "chat") {
      return {
        modalities: ["text", "audio"],
        voice: this.config.voice,
        input_audio_format: "pcm16",
        output_audio_format: "pcm24",
        instructions: this.instructions,
        ...toolsBlock,
        turn_detection: {
          type: "server_vad",
          threshold: 0.42,
          prefix_padding_ms: 300,
          silence_duration_ms: 650,
          create_response: true,
          interrupt_response: true,
        },
      };
    }
    return {
      modalities: ["text"],
      input_audio_format: "pcm16",
      instructions: this.instructions,
      ...toolsBlock,
      turn_detection: {
        type: "server_vad",
        threshold: 0.45,
        prefix_padding_ms: 300,
        silence_duration_ms: 1400,
        create_response: false,
        interrupt_response: true,
      },
    };
  }

  private async handleUpstreamMessage(msg: Record<string, any>): Promise<void> {
    const type = String(msg.type || "");
    switch (type) {
      case "session.created": {
        this.sendRaw(
          {
            type: "session.update",
            session: this.buildSessionConfig(),
          },
          true,
        );
        return;
      }
      case "session.updated": {
        this.ready = true;
        this.duplexSlot.setPhase("listening", "realtime_ready");
        this.flushPending();
        this.onClientEvent({
          type: "ready",
          ...(typeof msg.session?.id === "string" ? { sessionId: msg.session.id } : {}),
          model: this.config.model,
          voice: this.config.voice,
          mode: this.mode,
          inputSampleRate: 16000,
          outputSampleRate: 24000,
          generation: this.duplexSlot.getGeneration(),
        });
        return;
      }
      case "input_audio_buffer.speech_started": {
        if (this.mode === "work") {
          this.onClientEvent({
            type: "speech_started",
            generation: this.duplexSlot.getGeneration(),
          });
          return;
        }
        this.interruptedSeq += 1;
        const res = await this.duplexSlot.interrupt("server_vad_barge_in");
        this.assistantTranscriptBuf = "";
        this.onClientEvent({
          type: "barge_in",
          generation: res.generation,
          reason: "server_vad",
        });
        return;
      }
      case "input_audio_buffer.speech_stopped": {
        this.duplexSlot.setPhase("thinking", "speech_stopped");
        this.onClientEvent({
          type: "speech_stopped",
          generation: this.duplexSlot.getGeneration(),
        });
        return;
      }
      case "conversation.item.input_audio_transcription.delta": {
        const text = String(msg.delta ?? "");
        this.duplexSlot.updateTranscript(text, false);
        this.onClientEvent({
          type: "user_transcript",
          text,
          isFinal: false,
          generation: this.duplexSlot.getGeneration(),
        });
        return;
      }
      case "conversation.item.input_audio_transcription.completed": {
        const text = String(msg.transcript ?? msg.text ?? "");
        this.duplexSlot.updateTranscript(text, true);
        this.onClientEvent({
          type: "user_transcript",
          text,
          isFinal: true,
          generation: this.duplexSlot.getGeneration(),
        });
        return;
      }
      case "response.created": {
        this.activeResponse = true;
        this.speechTicket = undefined;
        this.assistantTranscriptBuf = "";
        this.responseGeneration = this.duplexSlot.getGeneration();
        return;
      }
      case "response.audio_transcript.delta":
      case "response.text.delta":
      case "response.output_text.delta": {
        const delta = String(msg.delta ?? "");
        if (!delta) return;
        this.assistantTranscriptBuf += delta;
        this.onClientEvent({
          type: "assistant_transcript_delta",
          delta,
          generation: this.responseGeneration,
        });
        return;
      }
      case "response.audio_transcript.done":
      case "response.text.done": {
        const text = String(msg.transcript ?? msg.text ?? this.assistantTranscriptBuf);
        this.assistantTranscriptBuf = text;
        this.onClientEvent({
          type: "assistant_transcript_done",
          text,
          generation: this.responseGeneration,
        });
        return;
      }
      case "response.audio.delta":
      case "response.output_audio.delta": {
        const audio = typeof msg.delta === "string" ? msg.delta : "";
        if (!audio) return;
        if (this.speechTicket === undefined) {
          this.speechTicket = this.duplexSlot.startSpeaking("[realtime-audio]");
          this.responseGeneration = this.speechTicket;
        }
        this.onClientEvent({
          type: "audio_delta",
          audio,
          sampleRate: 24000,
          generation: this.duplexSlot.getGeneration(),
        });
        return;
      }
      case "response.done": {
        this.activeResponse = false;
        if (this.speechTicket !== undefined) {
          this.duplexSlot.stopSpeaking(this.speechTicket);
          this.speechTicket = undefined;
        }
        const rawOutput = Array.isArray(msg.response?.output) ? msg.response.output : [];
        const fnCalls = rawOutput.filter(
          (o: Record<string, any>) =>
            o?.type === "function_call" &&
            typeof o.call_id === "string" &&
            typeof o.name === "string" &&
            !this.handledCallIds.has(o.call_id),
        );
        this.onClientEvent({
          type: "response_done",
          status: String(msg.response?.status ?? "completed"),
          generation: this.duplexSlot.getGeneration(),
          ...(fnCalls.length > 0 ? { hasToolCalls: true } : {}),
        });
        if (fnCalls.length > 0 && this.onToolCall) {
          void this.executeToolCalls(fnCalls);
        }
        return;
      }
      case "error": {
        this.onClientEvent({
          type: "error",
          code: String(msg.error?.code ?? "UPSTREAM_ERROR"),
          message: sanitizeRealtimeMessage(msg.error?.message || "Upstream realtime error"),
        });
        return;
      }
      default:
        return;
    }
  }

  private async executeToolCalls(fnCalls: Array<Record<string, any>>): Promise<void> {
    if (!this.onToolCall) return;
    const seqBefore = this.interruptedSeq;
    for (const fn of fnCalls) {
      if (this.closed) return;
      const callId = String(fn.call_id);
      const name = String(fn.name);
      this.handledCallIds.add(callId);
      let args: Record<string, unknown> = {};
      if (typeof fn.arguments === "string" && fn.arguments.trim()) {
        try {
          const parsed = JSON.parse(fn.arguments);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            args = parsed as Record<string, unknown>;
          }
        } catch {
          args = {};
        }
      } else if (fn.arguments && typeof fn.arguments === "object" && !Array.isArray(fn.arguments)) {
        args = fn.arguments as Record<string, unknown>;
      }

      this.duplexSlot.setPhase("thinking", `tool:${name}`);
      this.onClientEvent({
        type: "tool_call_start",
        callId,
        name,
        args,
        generation: this.duplexSlot.getGeneration(),
      });

      let output = "";
      let blocked = false;
      let isError = false;
      try {
        const res = await this.onToolCall({ callId, name, args });
        output = sanitizeRealtimeMessage(res.output ?? "");
        blocked = Boolean(res.blocked);
        isError = Boolean(res.isError);
      } catch (err) {
        isError = true;
        output = JSON.stringify({
          ok: false,
          error: sanitizeRealtimeMessage(err instanceof Error ? err.message : String(err)),
        });
      }

      if (output.length > 12_000) {
        output = `${output.slice(0, 12_000)}... [truncated]`;
      }

      const summary = output.replace(/\s+/g, " ").trim().slice(0, 180);
      this.onClientEvent({
        type: "tool_call_end",
        callId,
        name,
        blocked,
        isError,
        summary,
        generation: this.duplexSlot.getGeneration(),
      });

      if (this.closed) return;
      this.sendRaw(
        {
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: callId,
            output,
          },
        },
        true,
      );
    }

    if (!this.closed && this.interruptedSeq === seqBefore) {
      this.sendRaw(
        this.mode === "work"
          ? { type: "response.create", response: { modalities: ["text"] } }
          : { type: "response.create" },
        true,
      );
    }
  }

  appendAudioBase64(base64Pcm16: string): void {
    if (!base64Pcm16) return;
    this.hasAppendedAudio = true;
    this.sendRaw({ type: "input_audio_buffer.append", audio: base64Pcm16 });
  }

  appendAudioBuffer(buf: Buffer): void {
    if (!buf || buf.length === 0) return;
    this.appendAudioBase64(buf.toString("base64"));
  }

  appendImageFrame(input: FrameInput & { imageBase64: string }): FrameDecision {
    const cleanBase64 = String(input.imageBase64 || "").replace(/^data:image\/[^;]+;base64,/i, "");
    const decision = this.duplexSlot.ingestFrame(input);
    if (decision.accepted && cleanBase64) {
      // DashScope rejects `input_image_buffer.append` if no audio chunk was appended yet.
      if (!this.hasAppendedAudio) {
        this.appendAudioBase64(QwenOmniRealtimeSession.PRIME_SILENCE_B64);
      }
      this.sendRaw({ type: "input_image_buffer.append", image: cleanBase64 });
    }
    return decision;
  }

  getMode(): RealtimeSessionMode {
    return this.mode;
  }

  setMode(nextMode: RealtimeSessionMode): void {
    const normalized: RealtimeSessionMode = nextMode === "chat" ? "chat" : "work";
    this.mode = normalized;
    if (this.ready) {
      this.sendRaw({ type: "session.update", session: this.buildSessionConfig() }, true);
    }
    this.onClientEvent({
      type: "mode_changed",
      mode: this.mode,
      generation: this.duplexSlot.getGeneration(),
    });
  }

  executeCommand(text: string): void {
    const trimmed = String(text || "").trim();
    if (!trimmed) return;
    this.sendRaw({ type: "input_audio_buffer.clear" }, true);
    this.cancelResponseOnly();
    this.duplexSlot.setPhase("thinking", "execute_command");
    this.sendRaw({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: trimmed }],
      },
    });
    this.sendRaw(
      this.mode === "work"
        ? { type: "response.create", response: { modalities: ["text"] } }
        : { type: "response.create" },
    );
  }

  sendTextTurn(text: string): void {
    const trimmed = String(text || "").trim();
    if (!trimmed) return;
    this.sendRaw({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: trimmed }],
      },
    });
    this.sendRaw(
      this.mode === "work"
        ? { type: "response.create", response: { modalities: ["text"] } }
        : { type: "response.create" },
    );
  }

  commitAudio(): void {
    this.sendRaw({ type: "input_audio_buffer.commit" });
  }

  async interrupt(reason = "user_barge_in"): Promise<number> {
    this.interruptedSeq += 1;
    const res = await this.duplexSlot.interrupt(reason);
    this.sendRaw({ type: "input_audio_buffer.clear" }, true);
    this.assistantTranscriptBuf = "";
    this.onClientEvent({
      type: "interrupt",
      generation: res.generation,
      reason,
    });
    return res.generation;
  }

  isReady(): boolean {
    return this.ready;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.activeResponse = false;
    this.pendingQueue.length = 0;
    this.duplexSlot.bindAbortHandler(undefined);
    if (this.ws && (this.ws.readyState === WS_CONNECTING || this.ws.readyState === WS_OPEN)) {
      try {
        this.ws.close(1000, "client_closed");
      } catch {
        // ignore close race
      }
    }
    this.ws = null;
  }
}
