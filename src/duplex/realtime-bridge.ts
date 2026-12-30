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

export type RealtimeClientOutboundEvent =
  | {
      type: "ready";
      sessionId?: string;
      model: string;
      voice: string;
      inputSampleRate: 16000;
      outputSampleRate: 24000;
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
      type: "response_done";
      status: string;
      generation: number;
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
  private readonly config: RealtimeVoiceConfig;
  private readonly duplexSlot: DuplexSlot;
  private readonly instructions: string;
  private readonly onClientEvent: (event: RealtimeClientOutboundEvent) => void;
  private readonly onClose?: (code: number, reason: string) => void;
  private readonly createWebSocket: (
    url: string,
    options: { headers: Record<string, string> },
  ) => WebSocketLike;

  private ws: WebSocketLike | null = null;
  private ready = false;
  private closed = false;
  private pendingQueue: string[] = [];
  private activeResponse = false;
  private responseGeneration = 0;
  private speechTicket: number | undefined;
  private assistantTranscriptBuf = "";

  constructor(options: QwenOmniRealtimeSessionOptions) {
    this.config = options.config;
    this.duplexSlot = options.duplexSlot;
    this.instructions = options.instructions;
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

  private async handleUpstreamMessage(msg: Record<string, any>): Promise<void> {
    const type = String(msg.type || "");
    switch (type) {
      case "session.created": {
        this.sendRaw(
          {
            type: "session.update",
            session: {
              modalities: ["text", "audio"],
              voice: this.config.voice,
              input_audio_format: "pcm16",
              output_audio_format: "pcm24",
              instructions: this.instructions,
              turn_detection: {
                type: "server_vad",
                threshold: 0.5,
                prefix_padding_ms: 300,
                silence_duration_ms: 800,
                create_response: true,
                interrupt_response: true,
              },
            },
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
          inputSampleRate: 16000,
          outputSampleRate: 24000,
          generation: this.duplexSlot.getGeneration(),
        });
        return;
      }
      case "input_audio_buffer.speech_started": {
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
        this.onClientEvent({
          type: "response_done",
          status: String(msg.response?.status ?? "completed"),
          generation: this.duplexSlot.getGeneration(),
        });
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

  appendAudioBase64(base64Pcm16: string): void {
    if (!base64Pcm16) return;
    this.sendRaw({ type: "input_audio_buffer.append", audio: base64Pcm16 });
  }

  appendAudioBuffer(buf: Buffer): void {
    if (!buf || buf.length === 0) return;
    this.appendAudioBase64(buf.toString("base64"));
  }

  appendImageFrame(input: FrameInput & { imageBase64: string }): FrameDecision {
    const decision = this.duplexSlot.ingestFrame(input);
    if (decision.accepted && input.imageBase64) {
      this.sendRaw({ type: "input_image_buffer.append", image: input.imageBase64 });
    }
    return decision;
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
    this.sendRaw({ type: "response.create" });
  }

  commitAudio(): void {
    this.sendRaw({ type: "input_audio_buffer.commit" });
  }

  async interrupt(reason = "user_barge_in"): Promise<number> {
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
