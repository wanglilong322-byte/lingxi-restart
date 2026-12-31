import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

export const DEFAULT_LOCAL_MODELS_DIR = "F:\\新灵犀-新起跑\\models";
const SAMPLE_RATE = 16000;
const VAD_WINDOW_SIZE = 512;
const PARTIAL_INTERVAL_MS = 700;
const PARTIAL_MIN_SAMPLES = Math.round(SAMPLE_RATE * 0.45);
const PARTIAL_WINDOW_SAMPLES = SAMPLE_RATE * 15;
const UTTERANCE_MAX_SAMPLES = SAMPLE_RATE * 120;
const FLUSH_MIN_SAMPLES = Math.round(SAMPLE_RATE * 0.25);
const SPEECH_START_RMS_FLOOR = 0.0035;

function rmsOfSamples(samples: Float32Array): number {
  if (!samples || samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sumSq += samples[i] * samples[i];
  }
  return Math.sqrt(sumSq / samples.length);
}

export interface LocalAsrStatus {
  available: boolean;
  engine: "sensevoice-small-int8";
  vad: boolean;
  modelsDir: string;
  missing: string[];
}

export interface TranscribeResult {
  text: string;
  elapsedMs: number;
}

export type LocalAsrStreamEvent =
  | { type: "speech_started" }
  | { type: "speech_stopped" }
  | { type: "user_transcript"; text: string; isFinal: boolean; elapsedMs?: number }
  | { type: "error"; message: string };

export interface LocalVadLike {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  front(): { samples?: Float32Array } | undefined;
  pop(): void;
  flush(): void;
}

export interface LocalAsrStreamDeps {
  vad?: LocalVadLike;
  transcribeSamples?: (samples: Float32Array, sampleRate: number) => TranscribeResult;
}

export interface LocalAsrStreamSession {
  appendPcm16(pcmBuf: Buffer): void;
  flush(): void;
  close(): void;
}

export function pcm16ToFloat32(buf: Buffer): Float32Array {
  const usableBytes = buf.length - (buf.length % 2);
  const count = usableBytes / 2;
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = buf.readInt16LE(i * 2) / 32768;
  }
  return out;
}

export function cleanSenseVoiceText(raw: string): string {
  return String(raw ?? "")
    .replace(/<\|[^|]*\|>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseWavPcm16(wavBuf: Buffer): { samples: Float32Array; sampleRate: number } {
  if (wavBuf.length < 44 || wavBuf.subarray(0, 4).toString("ascii") !== "RIFF" || wavBuf.subarray(8, 12).toString("ascii") !== "WAVE") {
    throw new Error("INVALID_WAV_HEADER");
  }
  let offset = 12;
  let sampleRate = SAMPLE_RATE;
  let channels = 1;
  let bitsPerSample = 16;
  let dataChunk: Buffer | null = null;

  while (offset + 8 <= wavBuf.length) {
    const chunkId = wavBuf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = wavBuf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(wavBuf.length, dataStart + chunkSize);

    if (chunkId === "fmt " && chunkSize >= 16) {
      channels = wavBuf.readUInt16LE(dataStart + 2);
      sampleRate = wavBuf.readUInt32LE(dataStart + 4);
      bitsPerSample = wavBuf.readUInt16LE(dataStart + 14);
    } else if (chunkId === "data") {
      dataChunk = wavBuf.subarray(dataStart, dataEnd);
      break;
    }
    offset = dataEnd + (chunkSize % 2);
  }

  if (!dataChunk) {
    throw new Error("WAV_DATA_CHUNK_MISSING");
  }
  if (bitsPerSample !== 16) {
    throw new Error(`UNSUPPORTED_WAV_BITS:${bitsPerSample}`);
  }
  if (channels <= 1) {
    return { samples: pcm16ToFloat32(dataChunk), sampleRate };
  }
  // Downmix interleaved multi-channel PCM16 to mono Float32
  const frameSize = channels * 2;
  const frames = Math.floor(dataChunk.length / frameSize);
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      sum += dataChunk.readInt16LE(i * frameSize + ch * 2) / 32768;
    }
    mono[i] = sum / channels;
  }
  return { samples: mono, sampleRate };
}

export function getLocalAsrStatus(modelsDir: string = DEFAULT_LOCAL_MODELS_DIR): LocalAsrStatus {
  const senseVoiceModel = path.join(modelsDir, "sensevoice", "model.int8.onnx");
  const senseVoiceTokens = path.join(modelsDir, "sensevoice", "tokens.txt");
  const vadModel = path.join(modelsDir, "silero_vad.onnx");
  const missing: string[] = [];
  if (!fs.existsSync(senseVoiceModel)) missing.push("sensevoice/model.int8.onnx");
  if (!fs.existsSync(senseVoiceTokens)) missing.push("sensevoice/tokens.txt");
  const vadExists = fs.existsSync(vadModel);
  if (!vadExists) missing.push("silero_vad.onnx");

  return {
    available: missing.length === 0,
    engine: "sensevoice-small-int8",
    vad: vadExists,
    modelsDir,
    missing,
  };
}

function concatFloat32Chunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export class LocalSenseVoiceEngine {
  readonly modelsDir: string;
  private sherpa: any = null;
  private recognizer: any = null;

  constructor(modelsDir: string = DEFAULT_LOCAL_MODELS_DIR) {
    this.modelsDir = modelsDir;
  }

  getStatus(): LocalAsrStatus {
    return getLocalAsrStatus(this.modelsDir);
  }

  private ensureRecognizer(): any {
    if (this.recognizer) return this.recognizer;
    const status = this.getStatus();
    if (!status.available) {
      throw new Error(`LOCAL_ASR_MODELS_MISSING:${status.missing.join(",")}`);
    }
    this.sherpa = require("sherpa-onnx-node");
    this.recognizer = new this.sherpa.OfflineRecognizer({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
      modelConfig: {
        senseVoice: {
          model: path.join(this.modelsDir, "sensevoice", "model.int8.onnx"),
          language: "auto",
          useInverseTextNormalization: 1,
        },
        tokens: path.join(this.modelsDir, "sensevoice", "tokens.txt"),
        numThreads: 4,
        provider: "cpu",
        debug: 0,
      },
    });
    return this.recognizer;
  }

  transcribeSamples(samples: Float32Array, sampleRate: number = SAMPLE_RATE): TranscribeResult {
    if (!samples || samples.length === 0) {
      return { text: "", elapsedMs: 0 };
    }
    const start = Date.now();
    const rec = this.ensureRecognizer();
    const stream = rec.createStream();
    stream.acceptWaveform({ samples, sampleRate });
    rec.decode(stream);
    const result = rec.getResult(stream);
    const text = cleanSenseVoiceText(result?.text ?? "");
    return { text, elapsedMs: Date.now() - start };
  }

  transcribePcm16(pcmBuf: Buffer, sampleRate: number = SAMPLE_RATE): TranscribeResult {
    return this.transcribeSamples(pcm16ToFloat32(pcmBuf), sampleRate);
  }

  transcribeWav(wavBuf: Buffer): TranscribeResult {
    const { samples, sampleRate } = parseWavPcm16(wavBuf);
    return this.transcribeSamples(samples, sampleRate);
  }

  createStreamSession(
    onEvent: (ev: LocalAsrStreamEvent) => void,
    deps?: LocalAsrStreamDeps,
  ): LocalAsrStreamSession {
    let vad: LocalVadLike;
    if (deps?.vad) {
      vad = deps.vad;
    } else {
      this.ensureRecognizer();
      const vadModelPath = path.join(this.modelsDir, "silero_vad.onnx");
      vad = new this.sherpa.Vad(
        {
          sileroVad: {
            model: vadModelPath,
            threshold: 0.45,
            minSilenceDuration: 0.7,
            minSpeechDuration: 0.25,
            maxSpeechDuration: 120,
            windowSize: VAD_WINDOW_SIZE,
          },
          sampleRate: SAMPLE_RATE,
          debug: 0,
          numThreads: 1,
        },
        130,
      );
    }
    const decode = deps?.transcribeSamples ?? ((s: Float32Array, sr: number) => this.transcribeSamples(s, sr));

    let residual = new Float32Array(0);
    let inSpeech = false;
    let partialChunks: Float32Array[] = [];
    let partialSampleCount = 0;
    let lastPartialAt = 0;
    let lastPartialText = "";
    let closed = false;

    const resetPartial = (): void => {
      partialChunks = [];
      partialSampleCount = 0;
      lastPartialAt = 0;
      lastPartialText = "";
    };

    const drainSegments = (): boolean => {
      let emittedAny = false;
      while (!vad.isEmpty()) {
        const seg = vad.front();
        vad.pop();
        const segSamples = seg?.samples;
        if (segSamples && segSamples.length > 0) {
          const decoded = decode(segSamples, SAMPLE_RATE);
          if (decoded.text) {
            emittedAny = true;
            onEvent({
              type: "user_transcript",
              text: decoded.text,
              isFinal: true,
              elapsedMs: decoded.elapsedMs,
            });
          }
        }
        resetPartial();
      }
      if (emittedAny) {
        onEvent({ type: "speech_stopped" });
      }
      return emittedAny;
    };

    const processWindow = (win: Float32Array): void => {
      vad.acceptWaveform(win);
      const detected = Boolean(vad.isDetected());
      if (detected && !inSpeech && rmsOfSamples(win) >= SPEECH_START_RMS_FLOOR) {
        inSpeech = true;
        resetPartial();
        onEvent({ type: "speech_started" });
      }
      if (inSpeech && partialSampleCount < UTTERANCE_MAX_SAMPLES) {
        partialChunks.push(win);
        partialSampleCount += win.length;
        const now = Date.now();
        if (
          partialSampleCount >= PARTIAL_MIN_SAMPLES &&
          now - lastPartialAt >= PARTIAL_INTERVAL_MS
        ) {
          lastPartialAt = now;
          const allSamples = concatFloat32Chunks(partialChunks);
          const previewSlice =
            allSamples.length > PARTIAL_WINDOW_SAMPLES
              ? allSamples.subarray(allSamples.length - PARTIAL_WINDOW_SAMPLES)
              : allSamples;
          const preview = decode(previewSlice, SAMPLE_RATE);
          if (preview.text && preview.text !== lastPartialText) {
            lastPartialText = preview.text;
            onEvent({ type: "user_transcript", text: preview.text, isFinal: false });
          }
        }
      }
      if (drainSegments()) {
        inSpeech = Boolean(vad.isDetected());
      } else if (!detected && inSpeech) {
        inSpeech = false;
        resetPartial();
        onEvent({ type: "speech_stopped" });
      }
    };

    return {
      appendPcm16(pcmBuf: Buffer): void {
        if (closed || !pcmBuf || pcmBuf.length < 2) return;
        try {
          const incoming = pcm16ToFloat32(pcmBuf);
          let combined: Float32Array;
          if (residual.length > 0) {
            combined = new Float32Array(residual.length + incoming.length);
            combined.set(residual, 0);
            combined.set(incoming, residual.length);
          } else {
            combined = incoming;
          }
          let offset = 0;
          while (offset + VAD_WINDOW_SIZE <= combined.length) {
            processWindow(combined.slice(offset, offset + VAD_WINDOW_SIZE));
            offset += VAD_WINDOW_SIZE;
          }
          residual = offset < combined.length ? combined.slice(offset) : new Float32Array(0);
        } catch (err) {
          onEvent({
            type: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      },
      flush(): void {
        if (closed) return;
        try {
          if (residual.length > 0) {
            const padded = new Float32Array(VAD_WINDOW_SIZE);
            padded.set(residual.subarray(0, VAD_WINDOW_SIZE), 0);
            residual = new Float32Array(0);
            processWindow(padded);
          }
          const wasInSpeech = inSpeech;
          vad.flush();
          let stoppedEmitted = drainSegments();
          if (!stoppedEmitted && partialSampleCount >= FLUSH_MIN_SAMPLES) {
            const decoded = decode(concatFloat32Chunks(partialChunks), SAMPLE_RATE);
            if (decoded.text) {
              onEvent({
                type: "user_transcript",
                text: decoded.text,
                isFinal: true,
                elapsedMs: decoded.elapsedMs,
              });
              onEvent({ type: "speech_stopped" });
              stoppedEmitted = true;
            }
          }
          if (wasInSpeech && !stoppedEmitted) {
            onEvent({ type: "speech_stopped" });
          }
          resetPartial();
          inSpeech = false;
        } catch (err) {
          onEvent({
            type: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      },
      close(): void {
        if (closed) return;
        closed = true;
        residual = new Float32Array(0);
        resetPartial();
        inSpeech = false;
      },
    };
  }
}
