import zlib from "node:zlib";
import type { DesktopRunner } from "./contract.ts";
import type { LlmConfig } from "../harness/llm-config.ts";

export interface ScreenBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecordedVisualClick {
  x: number;
  y: number;
  timestamp: number;
  windowId?: string;
}

export interface VisualLocateResult {
  ok: boolean;
  found: boolean;
  x?: number;
  y?: number;
  normX?: number;
  normY?: number;
  bounds: ScreenBounds;
  confidence?: string;
  description?: string;
  model: string;
  usedCrosshair: boolean;
  error?: string;
}

export interface VisualVerifyResult {
  ok: boolean;
  verified: boolean;
  observed: string;
  warning?: string;
  model: string;
  usedCrosshair: boolean;
  error?: string;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function parsePngDimensions(
  pngBuffer: Buffer,
): { width: number; height: number; bitDepth: number; colorType: number; interlace: number } | null {
  if (pngBuffer.length < 33 || !pngBuffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }
  const ihdrLen = pngBuffer.readUInt32BE(8);
  const ihdrType = pngBuffer.subarray(12, 16).toString("ascii");
  if (ihdrType !== "IHDR" || ihdrLen < 13) {
    return null;
  }
  return {
    width: pngBuffer.readUInt32BE(16),
    height: pngBuffer.readUInt32BE(20),
    bitDepth: pngBuffer[24],
    colorType: pngBuffer[25],
    interlace: pngBuffer[28],
  };
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Pure-JS PNG red-crosshair + target ring annotator (RGB/RGBA 8-bit non-interlaced).
 * Safely returns the original buffer if the PNG format is unsupported.
 */
export function annotateCrosshairOnPng(pngBuffer: Buffer, targetX: number, targetY: number): Buffer {
  const info = parsePngDimensions(pngBuffer);
  if (!info) return pngBuffer;
  const { width, height, bitDepth, colorType, interlace } = info;
  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) return pngBuffer;
  if (colorType !== 2 && colorType !== 6) return pngBuffer;

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;

  // Collect IDAT chunks
  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > pngBuffer.length) return pngBuffer;
    if (type === "IDAT") {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === "IEND") {
      break;
    }
    offset = dataEnd + 4;
  }
  if (idatChunks.length === 0) return pngBuffer;

  let inflated: Buffer;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch {
    return pngBuffer;
  }
  const expectedLen = height * (1 + stride);
  if (inflated.length < expectedLen) return pngBuffer;

  // Decode PNG scanline filters into raw pixel buffer
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + stride);
    const filter = inflated[rowStart];
    const dst = y * stride;
    const prevDst = (y - 1) * stride;

    for (let x = 0; x < stride; x += 1) {
      const val = inflated[rowStart + 1 + x];
      const left = x >= bpp ? raw[dst + x - bpp] : 0;
      const up = y > 0 ? raw[prevDst + x] : 0;
      const upLeft = y > 0 && x >= bpp ? raw[prevDst + x - bpp] : 0;
      let decoded = val;
      if (filter === 1) decoded = (val + left) & 0xff;
      else if (filter === 2) decoded = (val + up) & 0xff;
      else if (filter === 3) decoded = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) decoded = (val + paethPredictor(left, up, upLeft)) & 0xff;
      else if (filter !== 0) return pngBuffer;
      raw[dst + x] = decoded;
    }
  }

  const cx = Math.max(0, Math.min(width - 1, Math.round(targetX)));
  const cy = Math.max(0, Math.min(height - 1, Math.round(targetY)));

  const setRed = (px: number, py: number): void => {
    if (px < 0 || px >= width || py < 0 || py >= height) return;
    const idx = py * stride + px * bpp;
    raw[idx] = 255;
    raw[idx + 1] = 36;
    raw[idx + 2] = 36;
    if (bpp === 4) raw[idx + 3] = 255;
  };

  // Draw 2px-thick crosshair (radius 24)
  const arm = 24;
  for (let d = -arm; d <= arm; d += 1) {
    setRed(cx + d, cy);
    setRed(cx + d, cy + 1);
    setRed(cx, cy + d);
    setRed(cx + 1, cy + d);
  }

  // Draw 14px-radius ring (2px band)
  const ringR = 14;
  for (let dy = -ringR - 1; dy <= ringR + 1; dy += 1) {
    for (let dx = -ringR - 1; dx <= ringR + 1; dx += 1) {
      const dist = Math.hypot(dx, dy);
      if (dist >= ringR - 1.0 && dist <= ringR + 1.0) {
        setRed(cx + dx, cy + dy);
      }
    }
  }

  // Re-encode with filter type 0
  const outRows = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y += 1) {
    const outStart = y * (1 + stride);
    outRows[outStart] = 0;
    raw.copy(outRows, outStart + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(outRows, { level: 6 });

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = colorType;
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdrData),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function mapNormalizedToScreenCoords(
  normX: number,
  normY: number,
  bounds: ScreenBounds,
): { x: number; y: number } {
  const nx = Math.max(0, Math.min(1000, Number.isFinite(normX) ? normX : 0));
  const ny = Math.max(0, Math.min(1000, Number.isFinite(normY) ? normY : 0));
  const w = Math.max(1, bounds.width);
  const h = Math.max(1, bounds.height);
  return {
    x: Math.round(bounds.x + (nx / 1000) * (w - 1)),
    y: Math.round(bounds.y + (ny / 1000) * (h - 1)),
  };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const first = candidate.indexOf("{");
    const last = candidate.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        const parsed = JSON.parse(candidate.slice(first, last + 1));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export class VisualGroundingSession {
  private lastClick: RecordedVisualClick | null = null;

  recordClick(x: number, y: number, windowId?: string): void {
    this.lastClick = {
      x: Math.round(x),
      y: Math.round(y),
      timestamp: Date.now(),
      ...(windowId ? { windowId } : {}),
    };
  }

  getLastClick(): RecordedVisualClick | null {
    return this.lastClick;
  }

  clearLastClick(): void {
    this.lastClick = null;
  }

  async captureScreenshotForVision(
    runner: DesktopRunner,
    windowId?: string,
    signal?: AbortSignal,
  ): Promise<{
    base64Png: string;
    bounds: ScreenBounds;
    width: number;
    height: number;
    usedCrosshair: boolean;
  }> {
    if (signal?.aborted) {
      const err = new Error("ABORTED");
      err.name = "AbortError";
      throw err;
    }
    const args = windowId ? ["--window-id", windowId] : ["--screen", "0"];
    const env = await runner.run("screenshot", args, signal ? { signal } : {});
    if (signal?.aborted || env.aborted) {
      const err = new Error("ABORTED");
      err.name = "AbortError";
      throw err;
    }
    if (!env.ok || !env.data || typeof env.data !== "object") {
      throw new Error(env.error?.message || `SCREENSHOT_FAILED:${env.error?.code ?? "UNKNOWN"}`);
    }
    const data = env.data as Record<string, unknown>;
    const rawB64 = typeof data.data === "string" ? data.data : "";
    if (!rawB64) {
      throw new Error("SCREENSHOT_EMPTY_DATA");
    }
    let pngBuf = Buffer.from(rawB64, "base64");
    const dims = parsePngDimensions(pngBuf);
    const width =
      typeof data.width === "number" && data.width > 0 ? data.width : (dims?.width ?? 1920);
    const height =
      typeof data.height === "number" && data.height > 0 ? data.height : (dims?.height ?? 1080);

    let bounds: ScreenBounds = { x: 0, y: 0, width, height };
    if (windowId) {
      try {
        const wins = await runner.run("list-windows", [], signal ? { signal } : {});
        if (wins.ok && Array.isArray(wins.data)) {
          const hit = (wins.data as Array<Record<string, unknown>>).find(
            (w) => String(w.id ?? "") === windowId,
          );
          const b = hit?.bounds as Record<string, unknown> | undefined;
          if (
            b &&
            typeof b.x === "number" &&
            typeof b.y === "number" &&
            typeof b.width === "number" &&
            typeof b.height === "number" &&
            b.width > 0 &&
            b.height > 0
          ) {
            bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
          }
        }
      } catch {
        // fallback to screenshot dimensions
      }
    } else {
      try {
        const displays = await runner.run("list-displays", [], signal ? { signal } : {});
        if (displays.ok && Array.isArray(displays.data)) {
          const list = displays.data as Array<Record<string, unknown>>;
          const primary = list.find((d) => d.is_primary === true) ?? list[0];
          const b = primary?.bounds as Record<string, unknown> | undefined;
          if (
            b &&
            typeof b.x === "number" &&
            typeof b.y === "number" &&
            typeof b.width === "number" &&
            typeof b.height === "number" &&
            b.width > 0 &&
            b.height > 0
          ) {
            bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
          }
        }
      } catch {
        // fallback to screenshot dimensions
      }
    }

    let usedCrosshair = false;
    if (this.lastClick && Date.now() - this.lastClick.timestamp <= 60_000) {
      const relX = this.lastClick.x - bounds.x;
      const relY = this.lastClick.y - bounds.y;
      if (relX >= 0 && relX < bounds.width && relY >= 0 && relY < bounds.height) {
        const pngX = (relX / Math.max(1, bounds.width)) * width;
        const pngY = (relY / Math.max(1, bounds.height)) * height;
        pngBuf = annotateCrosshairOnPng(pngBuf, pngX, pngY);
        usedCrosshair = true;
      }
    }

    return {
      base64Png: pngBuf.toString("base64"),
      bounds,
      width,
      height,
      usedCrosshair,
    };
  }

  private async callVisionModel(
    llmConfig: LlmConfig,
    base64Png: string,
    prompt: string,
    signal?: AbortSignal,
  ): Promise<{ content: string; model: string }> {
    if (signal?.aborted) {
      const err = new Error("ABORTED");
      err.name = "AbortError";
      throw err;
    }
    if (!llmConfig.baseUrl) {
      throw new Error("LLM_BASE_URL_MISSING");
    }
    const model = llmConfig.visionModel || llmConfig.model;
    const url = `${llmConfig.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const timeoutSig = AbortSignal.timeout(25_000);
    const fetchSig = signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${llmConfig.apiKey || "local-no-key"}`,
      },
      signal: fetchSig,
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        temperature: 0.1,
        ...(llmConfig.thinkingLevel === "off" ? { enable_thinking: false } : {}),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:image/png;base64,${base64Png}` },
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`VISION_HTTP_${res.status}:${errText.slice(0, 200)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = data?.choices?.[0]?.message?.content;
    return { content: typeof content === "string" ? content : "", model };
  }

  async locateTargetOnScreen(params: {
    target: string;
    windowId?: string;
    runner: DesktopRunner;
    llmConfig: LlmConfig;
    signal?: AbortSignal;
  }): Promise<VisualLocateResult> {
    const capture = await this.captureScreenshotForVision(
      params.runner,
      params.windowId,
      params.signal,
    );
    const prompt = [
      `你是一个精准的桌面视觉定位器。请在截图中找到目标元素：「${params.target}」。`,
      "坐标规范：左上角为 (0, 0)，右下角为 (1000, 1000)，x 和 y 为 0..1000 的整数，取目标元素的视觉中心点。",
      capture.usedCrosshair
        ? "注意：截图中有一个红色十字准星圆环，它标记了上一次点击的实际落点；如果点歪了，请根据画面重新给出正确目标的中心坐标。"
        : "",
      "重要提醒：对于聊天软件（QQ、微信等），请严格区分【顶部搜索框】与【底部聊天消息输入框】，不要混淆。",
      '只输出一行合法 JSON，不要 markdown 代码块或多余文字：{"found":true,"x":500,"y":500,"confidence":"high","description":"简短描述"}',
      '如果完全找不到，输出：{"found":false,"confidence":"low","description":"未在当前画面看到该元素"}',
    ]
      .filter(Boolean)
      .join("\n");

    const { content, model } = await this.callVisionModel(
      params.llmConfig,
      capture.base64Png,
      prompt,
      params.signal,
    );
    const parsed = parseJsonObject(content);
    if (!parsed) {
      return {
        ok: false,
        found: false,
        bounds: capture.bounds,
        model,
        usedCrosshair: capture.usedCrosshair,
        error: `INVALID_VISION_JSON:${content.slice(0, 160)}`,
      };
    }

    const found = Boolean(parsed.found);
    if (!found) {
      return {
        ok: true,
        found: false,
        bounds: capture.bounds,
        confidence: typeof parsed.confidence === "string" ? parsed.confidence : "low",
        description: typeof parsed.description === "string" ? parsed.description : "",
        model,
        usedCrosshair: capture.usedCrosshair,
      };
    }

    const normX = Number(parsed.x);
    const normY = Number(parsed.y);
    if (!Number.isFinite(normX) || !Number.isFinite(normY)) {
      return {
        ok: false,
        found: false,
        bounds: capture.bounds,
        model,
        usedCrosshair: capture.usedCrosshair,
        error: "INVALID_COORDS",
      };
    }
    const mapped = mapNormalizedToScreenCoords(normX, normY, capture.bounds);
    return {
      ok: true,
      found: true,
      x: mapped.x,
      y: mapped.y,
      normX: Math.round(normX),
      normY: Math.round(normY),
      bounds: capture.bounds,
      confidence: typeof parsed.confidence === "string" ? parsed.confidence : "medium",
      description: typeof parsed.description === "string" ? parsed.description : "",
      model,
      usedCrosshair: capture.usedCrosshair,
    };
  }

  async verifyScreenWithVision(params: {
    expectation: string;
    windowId?: string;
    runner: DesktopRunner;
    llmConfig: LlmConfig;
    signal?: AbortSignal;
  }): Promise<VisualVerifyResult> {
    const capture = await this.captureScreenshotForVision(
      params.runner,
      params.windowId,
      params.signal,
    );
    const prompt = [
      `你是一个严格的桌面视觉核验员。请根据截图客观判断以下期望是否真的达成：「${params.expectation}」。`,
      capture.usedCrosshair
        ? "注意：截图中红色十字圆环代表上一次点击的实际落点。"
        : "",
      "特别检查聊天软件：如果期望是把文字填进聊天消息输入框，但文字实际出现在顶部搜索框里，verified 必须为 false，并在 warning 中明确指出。",
      '只输出一行合法 JSON，不要 markdown 代码块或多余文字：{"verified":true,"observed":"客观看到的内容","warning":""}',
    ]
      .filter(Boolean)
      .join("\n");

    const { content, model } = await this.callVisionModel(
      params.llmConfig,
      capture.base64Png,
      prompt,
      params.signal,
    );
    const parsed = parseJsonObject(content);
    if (!parsed) {
      return {
        ok: false,
        verified: false,
        observed: "",
        model,
        usedCrosshair: capture.usedCrosshair,
        error: `INVALID_VERIFY_JSON:${content.slice(0, 160)}`,
      };
    }
    return {
      ok: true,
      verified: Boolean(parsed.verified),
      observed: typeof parsed.observed === "string" ? parsed.observed : "",
      ...(typeof parsed.warning === "string" && parsed.warning.trim()
        ? { warning: parsed.warning.trim() }
        : {}),
      model,
      usedCrosshair: capture.usedCrosshair,
    };
  }
}
