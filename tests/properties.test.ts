import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import zlib from "node:zlib";
import { after, describe, it } from "node:test";
import { normalizeDesktopIntent } from "../src/desktop/action-compiler.ts";
import { attachReceipt } from "../src/desktop/agent-desktop-client.ts";
import {
  computeWindowCaptureBounds,
  mapNormalizedToScreenCoords,
  runCuaDesktopLoop,
} from "../src/desktop/cua-loop.ts";
import {
  buildPromptTemplate,
  CuaMacroCache,
  matchPromptTemplate,
} from "../src/desktop/macro-cache.ts";
import { SpeculationGate } from "../src/desktop/speculation-gate.ts";
import {
  LocalSenseVoiceEngine,
  type LocalAsrStreamEvent,
  type LocalVadLike,
} from "../src/duplex/local-asr.ts";
import {
  canonicalizeKeyCombo,
  DANGEROUS_KEYS,
  DESTRUCTIVE_KEYS,
  findSecretOrProtectedViolation,
  HardPermissionGate,
  PROTECTED_PATH_PATTERNS,
} from "../src/gate/hard-gate.ts";
import type { DesktopEnvelope, DesktopRunner } from "../src/gate/types.ts";
import {
  maskApiKey,
  normalizeProtocolBaseUrl,
  type LlmConfig,
  type LlmProtocol,
} from "../src/harness/llm-config.ts";
import { createShellServer } from "../src/shell/server.ts";

const require = createRequire(import.meta.url);
const { createDebounceGuard, HOTKEY_DEBOUNCE_MS } = require("../desktop/hotkey-guard.cjs") as {
  HOTKEY_DEBOUNCE_MS: number;
  createDebounceGuard: (windowMs?: number) => (now: number) => boolean;
};
const { createMouseTakeoverGuard, TAKEOVER_DISTANCE_PX, AI_ACTION_GRACE_MS } = require("../desktop/takeover-guard.cjs") as {
  TAKEOVER_DISTANCE_PX: number;
  AI_ACTION_GRACE_MS: number;
  createMouseTakeoverGuard: (opts?: { thresholdPx?: number; aiGraceMs?: number }) => {
    isActive: () => boolean;
    setAiActive: (active: boolean, pt: { x: number; y: number } | null, now?: number) => void;
    notifyAiAction: (pt: { x: number; y: number } | null, now?: number) => void;
    reportPhysicalHumanMove: (pt: { x: number; y: number }, now?: number) => { triggered: boolean; distance: number };
    sampleCursor: (pt: { x: number; y: number }, now?: number) => { triggered: boolean; distance: number };
  };
};

const SEED = Number(process.env.LINGXI_PBT_SEED ?? 20270101) >>> 0;
const TEST_AUDIT_LOG = "F:\\新灵犀-新起跑\\logs\\test-properties-audit.jsonl";

after(() => {
  fs.rmSync(TEST_AUDIT_LOG, { force: true });
});

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function shuffle<T>(rng: () => number, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

function randomString(rng: () => number, minLen: number, maxLen: number, alphabet: string): string {
  const len = randInt(rng, minLen, maxLen);
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += alphabet[Math.floor(rng() * alphabet.length)];
  }
  return out;
}

function forAll<T>(
  name: string,
  count: number,
  gen: (rng: () => number, i: number) => T,
  prop: (input: T, i: number) => void,
  seedOffset = 0,
): void {
  const rng = createRng((SEED + seedOffset) >>> 0);
  for (let i = 0; i < count; i += 1) {
    const input = gen(rng, i);
    try {
      prop(input, i);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `[PBT FAIL] ${name} (seed=${(SEED + seedOffset) >>> 0}, iteration=${i}, input=${JSON.stringify(input)}): ${msg}`,
      );
    }
  }
}

async function forAllAsync<T>(
  name: string,
  count: number,
  gen: (rng: () => number, i: number) => T,
  prop: (input: T, i: number) => Promise<void>,
  seedOffset = 0,
): Promise<void> {
  const rng = createRng((SEED + seedOffset) >>> 0);
  for (let i = 0; i < count; i += 1) {
    const input = gen(rng, i);
    try {
      await prop(input, i);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `[PBT FAIL] ${name} (seed=${(SEED + seedOffset) >>> 0}, iteration=${i}, input=${JSON.stringify(input)}): ${msg}`,
      );
    }
  }
}

function makeTinyPng(width = 64, height = 64): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, "ascii");
    const l = Buffer.alloc(4);
    l.writeUInt32BE(data.length, 0);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([l, t, data, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc(height * (1 + width * 3));
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function makeGate(fullDesktopControl = true): HardPermissionGate {
  fs.mkdirSync(path.dirname(TEST_AUDIT_LOG), { recursive: true });
  return new HardPermissionGate({
    allowedApps: ["notepad"],
    allowedWindows: ["LingxiTest"],
    allowedTier1Actions: ["click", "mouse-click", "double-click", "clipboard-set", "press", "launch", "focus-window", "type"],
    fullDesktopControl,
    confirmHandler: async () => true,
    auditLogPath: TEST_AUDIT_LOG,
  });
}

describe(`Stage A Property-Based Tests (seed=${SEED})`, () => {
  it("P1 (I2): redline paths & secret patterns are unconditionally blocked across mutations and server visionModel", async () => {
    const gate = makeGate(true);
    const sepVariants = ["\\", "\\\\", "\\\\\\", "/", "//", "\\/", "/\\"];
    const prefixes = ["", "F:\\", "f:/", "read ", "open ", "prefix "];
    const suffixes = ["", "\\foo.ts", "/bar", " trailing"];
    const secretAlphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_";
    const alnumAlphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

    await forAllAsync(
      "P1-protected-paths",
      400,
      (rng) => {
        const pattern = pick(rng, PROTECTED_PATH_PATTERNS);
        const mutated = pattern
          .split("/")
          .map((seg) => (rng() < 0.5 ? seg.toUpperCase() : seg.toLowerCase()))
          .join(pick(rng, sepVariants));
        const raw = `${pick(rng, prefixes)}${mutated}${pick(rng, suffixes)}`;
        return rng() < 0.25 ? JSON.stringify({ p: raw }) : raw;
      },
      async (input) => {
        assert.ok(findSecretOrProtectedViolation(input), "protected path mutation must be detected");
        const decision = await gate.evaluate({ command: "type", text: input, targetWindow: "LingxiTest" });
        assert.equal(decision.allowed, false, "gate must unconditionally deny protected path");
      },
      101,
    );

    await forAllAsync(
      "P1-secrets",
      400,
      (rng, i) => {
        const kind = i % 4;
        if (kind === 0) return `token sk-${randomString(rng, 16, 40, secretAlphabet)}`;
        if (kind === 1) return `AIza${randomString(rng, 20, 36, secretAlphabet)}`;
        if (kind === 2) return `ghp_${randomString(rng, 20, 36, alnumAlphabet)}`;
        return `-----BEGIN ${pick(rng, ["RSA ", "EC ", ""])}PRIVATE KEY-----`;
      },
      async (input) => {
        assert.ok(findSecretOrProtectedViolation(input), "secret literal must be detected");
        const decision = await gate.evaluate({ command: "type", text: input, targetWindow: "LingxiTest" });
        assert.equal(decision.allowed, false, "gate must unconditionally deny secret literal");
      },
      102,
    );

    // Server POST /api/llm/config must also reject protected path/secret in visionModel
    const tmpRoot = path.join("F:\\新灵犀-新起跑\\logs", `test-pbt-server-${Date.now()}`);
    fs.mkdirSync(tmpRoot, { recursive: true });
    const shell = await createShellServer({
      projectRoot: tmpRoot,
      gate,
      runner: { async run(command) { return { ok: true, command }; } },
      host: "127.0.0.1",
      port: 0,
    });
    try {
      for (const badVision of ["F:\\新灵犀赛马\\R4", "F:\\新灵犀开发\\\\\\源码", "sk-testsecretvalue12345678"]) {
        const res = await fetch(`${shell.url}/api/llm/config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            channel: "custom",
            protocol: "openai",
            baseUrl: "http://127.0.0.1:9999/v1",
            model: "safe-model",
            visionModel: badVision,
          }),
        });
        assert.equal(res.status, 400);
        const body = (await res.json()) as { ok?: boolean; error?: string };
        assert.equal(body.ok, false);
        assert.equal(body.error, "PROTECTED_OR_SECRET_BLOCKED");
      }
    } finally {
      await shell.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("P2 (I3): destructive/dangerous key combos are invariant under permutation, casing, spacing, dupes, and aliases", () => {
    const aliasMap: Record<string, readonly string[]> = {
      ctrl: ["ctrl", "control", "ctl"],
      alt: ["alt", "option"],
      shift: ["shift"],
      win: ["win", "windows", "super", "meta", "gui"],
      cmd: ["cmd", "command"],
      delete: ["delete", "del"],
    };
    const gateFull = makeGate(true);
    const gateStrict = makeGate(false);
    const destructiveList = [...DESTRUCTIVE_KEYS];
    const dangerousList = [...DANGEROUS_KEYS];

    forAll(
      "P2-key-combos",
      400,
      (rng, i) => {
        const checkDestructive = i % 2 === 0;
        const canonical = pick(rng, checkDestructive ? destructiveList : dangerousList);
        const tokens = canonical.split("+");
        const expanded = tokens.map((tok) => {
          const choices = aliasMap[tok] ?? [tok];
          const chosen = pick(rng, choices);
          return rng() < 0.5 ? chosen.toUpperCase() : chosen;
        });
        if (rng() < 0.4) expanded.push(pick(rng, expanded));
        const permuted = shuffle(rng, expanded)
          .map((t) => `${rng() < 0.35 ? " " : ""}${t}${rng() < 0.35 ? " " : ""}`)
          .join(rng() < 0.35 ? " + " : "+");
        return { canonical, permuted, checkDestructive };
      },
      ({ canonical, permuted, checkDestructive }) => {
        assert.equal(canonicalizeKeyCombo(permuted), canonical);
        const clsStrict = gateStrict.classify({ command: "press", key: permuted, targetWindow: "LingxiTest" });
        assert.equal(clsStrict.tier, "tier2_high_risk", `strict mode must escalate ${permuted}`);
        if (checkDestructive) {
          const clsFull = gateFull.classify({ command: "press", key: permuted, targetWindow: "LingxiTest" });
          assert.equal(clsFull.tier, "tier2_high_risk", `full control mode must escalate destructive ${permuted}`);
        }
      },
      201,
    );
  });

  it("P3 (I5): mapNormalizedToScreenCoords always returns finite bounded ints and preserves monotonicity", () => {
    const weirdVals = [NaN, Infinity, -Infinity, -1e9, -50, 0, 0.5, 500, 1000, 1500, 1e12];
    forAll(
      "P3-coords-bounds",
      500,
      (rng) => {
        const pickVal = () => (rng() < 0.3 ? pick(rng, weirdVals) : (rng() - 0.25) * 1600);
        const pickExtent = () => (rng() < 0.3 ? pick(rng, weirdVals) : randInt(rng, -500, 5000));
        return {
          nx: pickVal(),
          ny: pickVal(),
          bounds: { x: pickExtent(), y: pickExtent(), width: pickExtent(), height: pickExtent() },
        };
      },
      ({ nx, ny, bounds }) => {
        const out = mapNormalizedToScreenCoords(nx, ny, bounds);
        assert.equal(Number.isFinite(out.x) && Number.isInteger(out.x), true);
        assert.equal(Number.isFinite(out.y) && Number.isInteger(out.y), true);
        const bx = Number.isFinite(bounds.x) ? Math.max(-1_000_000, Math.min(1_000_000, bounds.x)) : 0;
        const by = Number.isFinite(bounds.y) ? Math.max(-1_000_000, Math.min(1_000_000, bounds.y)) : 0;
        const bw = Number.isFinite(bounds.width) && bounds.width > 0 ? Math.max(1, Math.min(1_000_000, bounds.width)) : 1;
        const bh = Number.isFinite(bounds.height) && bounds.height > 0 ? Math.max(1, Math.min(1_000_000, bounds.height)) : 1;
        assert.ok(out.x >= Math.round(bx) && out.x <= Math.round(bx + bw - 1));
        assert.ok(out.y >= Math.round(by) && out.y <= Math.round(by + bh - 1));
      },
      301,
    );

    forAll(
      "P3-coords-monotonic",
      250,
      (rng) => {
        const bounds = { x: randInt(rng, -1920, 1920), y: randInt(rng, -1080, 1080), width: randInt(rng, 10, 4096), height: randInt(rng, 10, 2160) };
        const x1 = rng() * 1000;
        const x2 = x1 + rng() * (1000 - x1);
        const y1 = rng() * 1000;
        const y2 = y1 + rng() * (1000 - y1);
        return { bounds, x1, x2, y1, y2 };
      },
      ({ bounds, x1, x2, y1, y2 }) => {
        const p1 = mapNormalizedToScreenCoords(x1, y1, bounds);
        const p2 = mapNormalizedToScreenCoords(x2, y2, bounds);
        assert.ok(p1.x <= p2.x);
        assert.ok(p1.y <= p2.y);
      },
      302,
    );
  });

  it("P4 (I1): runCuaDesktopLoop obeys hard maxRunMs deadline even with slow VLM", async () => {
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    await forAllAsync(
      "P4-maxRunMs",
      25,
      (rng) => ({
        maxRunMs: randInt(rng, 60, 180),
        vlmDelayMs: randInt(rng, 1200, 1800),
      }),
      async ({ maxRunMs, vlmDelayMs }) => {
        const server = http.createServer((_req, res) => {
          const timer = setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"wait","ms":500}' } }] }));
            }
          }, vlmDelayMs);
          res.on("close", () => clearTimeout(timer));
        });
        await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
        const addr = server.address() as { port: number };
        const runner: DesktopRunner = {
          async run(command): Promise<DesktopEnvelope> {
            if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
            if (command === "list-displays") {
              return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } }] };
            }
            return { ok: true, command, data: [] };
          },
        };
        const llmConfig: LlmConfig = {
          provider: "openai-compatible",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          model: "mock-slow",
          apiKey: "local-no-key",
          thinkingLevel: "off",
          source: "env",
        };
        const t0 = Date.now();
        try {
          const res = await runCuaDesktopLoop("点击屏幕", {
            gate: makeGate(true),
            runner,
            llmConfig,
            maxRunMs,
            vlmTimeoutMs: 5000,
            compressJpeg: false,
          });
          const elapsed = Date.now() - t0;
          assert.equal(res.ok, false);
          assert.equal(res.circuitBroken, true);
          assert.equal(res.error, "MAX_RUN_MS_EXCEEDED");
          assert.ok(elapsed <= maxRunMs + 300, `elapsed=${elapsed}ms exceeded maxRunMs=${maxRunMs}ms + 300ms`);
        } finally {
          await new Promise<void>((r) => server.close(() => r()));
        }
      },
      401,
    );
  });

  it("P5 (I4): repeated-click circuit breaker caps click/double_click/type(x,y) near same anchor at 2", async () => {
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    await forAllAsync(
      "P5-click-breaker",
      40,
      (rng) => {
        const anchorX = randInt(rng, 100, 900);
        const anchorY = randInt(rng, 100, 900);
        const actions = Array.from({ length: 6 }, () => {
          const kind = pick(rng, ["click", "double_click", "type"] as const);
          const x = anchorX + randInt(rng, -4, 4);
          const y = anchorY + randInt(rng, -4, 4);
          return kind === "type"
            ? { action: "type", x, y, text: "x", enter: false }
            : { action: kind, x, y };
        });
        return { anchorX, anchorY, actions };
      },
      async ({ anchorX, anchorY, actions }) => {
        let idx = 0;
        const server = http.createServer((_req, res) => {
          const payload = actions[idx++] ?? actions[actions.length - 1];
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }));
        });
        await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
        const addr = server.address() as { port: number };
        let clicksNearAnchor = 0;
        const runner: DesktopRunner = {
          async run(command, args = []): Promise<DesktopEnvelope> {
            if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
            if (command === "list-displays") {
              return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } }] };
            }
            if (command === "mouse-click") {
              const xyIdx = args.indexOf("--xy");
              if (xyIdx >= 0 && args[xyIdx + 1]) {
                const [cx, cy] = args[xyIdx + 1].split(",").map(Number);
                if (Math.hypot(cx - anchorX, cy - anchorY) <= 12) {
                  clicksNearAnchor += 1;
                }
              }
            }
            return { ok: true, command, receipt: { command, delivered: true, durationMs: 1, completedAt: new Date().toISOString() } };
          },
        };
        try {
          const res = await runCuaDesktopLoop("点一下屏幕", {
            gate: makeGate(true),
            runner,
            llmConfig: {
              provider: "openai-compatible",
              api: "openai-completions",
              baseUrl: `http://127.0.0.1:${addr.port}/v1`,
              model: "mock-loop",
              apiKey: "local-no-key",
              thinkingLevel: "off",
              source: "env",
            },
            maxSteps: 6,
            compressJpeg: false,
            coordSpace: "norm1000",
          });
          assert.equal(res.ok, false);
          assert.equal(res.circuitBroken, true);
          assert.equal(res.error, "REPEATED_CLICK_BLOCKED");
          assert.ok(clicksNearAnchor <= 2, `clicksNearAnchor=${clicksNearAnchor} exceeded 2`);
        } finally {
          await new Promise<void>((r) => server.close(() => r()));
        }
      },
      501,
    );
  });

  it("P6 (I8): AbortSignal produces zero trailing runner calls", async () => {
    const tinyPngB64 = makeTinyPng(64, 64).toString("base64");
    await forAllAsync(
      "P6-abort-zero-trailing",
      30,
      (rng) => ({
        abortAfterMs: randInt(rng, 0, 50),
        vlmDelayMs: randInt(rng, 20, 120),
      }),
      async ({ abortAfterMs, vlmDelayMs }) => {
        const server = http.createServer((_req, res) => {
          const timer = setTimeout(() => {
            if (!res.writableEnded) {
              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  choices: [{ message: { content: '{"action":"type","x":500,"y":500,"text":"hi","enter":true}' } }],
                }),
              );
            }
          }, vlmDelayMs);
          res.on("close", () => clearTimeout(timer));
        });
        await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
        const addr = server.address() as { port: number };
        const ac = new AbortController();
        let abortedAt = 0;
        let trailingCalls = 0;
        const runner: DesktopRunner = {
          async run(command): Promise<DesktopEnvelope> {
            if (abortedAt > 0) trailingCalls += 1;
            if (command === "screenshot") return { ok: true, command, data: { data: tinyPngB64 } };
            if (command === "list-displays") {
              return { ok: true, command, data: [{ is_primary: true, bounds: { x: 0, y: 0, width: 1001, height: 1001 } }] };
            }
            await new Promise((r) => setTimeout(r, 15));
            return { ok: true, command, receipt: { command, delivered: true, durationMs: 15, completedAt: new Date().toISOString() } };
          },
        };
        const abortTimer = setTimeout(() => {
          abortedAt = Date.now();
          ac.abort();
        }, abortAfterMs);
        try {
          const res = await runCuaDesktopLoop("点击输入", {
            gate: makeGate(true),
            runner,
            llmConfig: {
              provider: "openai-compatible",
              api: "openai-completions",
              baseUrl: `http://127.0.0.1:${addr.port}/v1`,
              model: "mock-abort",
              apiKey: "local-no-key",
              thinkingLevel: "off",
              source: "env",
            },
            signal: ac.signal,
            compressJpeg: false,
          });
          assert.equal(trailingCalls, 0, "no runner call may start after AbortSignal fired");
          if (abortedAt > 0 && !res.ok) {
            assert.equal(res.aborted, true);
          }
        } finally {
          clearTimeout(abortTimer);
          await new Promise<void>((r) => server.close(() => r()));
        }
      },
      601,
    );
  });

  it("P7 (I7): normalizeProtocolBaseUrl is idempotent and appends defaults only to bare origins", () => {
    const protocols: LlmProtocol[] = ["openai", "anthropic", "gemini"];
    const paths = ["", "/", "///", "/v1", "/v1/", "/v1beta", "/custom/api", "/api/v2/"];
    forAll(
      "P7-normalize-url",
      500,
      (rng) => {
        const protocol = pick(rng, protocols);
        const isGarbage = rng() < 0.1;
        if (isGarbage) {
          return { protocol, url: pick(rng, ["", "   ", "not-a-url", "://broken"]) };
        }
        const scheme = rng() < 0.2 ? "http" : "https";
        const host = `${pick(rng, ["api", "www", "127.0.0.1", "proxy"])}${rng() < 0.5 ? ".example.com" : ""}`;
        const port = rng() < 0.3 ? `:${randInt(rng, 80, 9999)}` : "";
        const p = pick(rng, paths);
        return { protocol, url: `${scheme}://${host}${port}${p}`, bare: p === "" || p === "/" };
      },
      ({ protocol, url, bare }) => {
        const once = normalizeProtocolBaseUrl(protocol, url);
        const twice = normalizeProtocolBaseUrl(protocol, once);
        assert.equal(twice, once, "normalizeProtocolBaseUrl must be idempotent");
        if (bare && once) {
          if (protocol === "openai") assert.ok(once.endsWith("/v1"), `expected /v1 suffix for ${once}`);
          if (protocol === "gemini") assert.ok(once.endsWith("/v1beta"), `expected /v1beta suffix for ${once}`);
        }
      },
      701,
    );
  });

  it("P8: focus-window receipt fails closed unless already focused and not minimized", () => {
    const deliveries = ["delivered", "not_delivered", "failed", "dropped", "cancelled", "canceled", "rejected", "unknown", undefined] as const;
    const nonDelivered = new Set(["not_delivered", "failed", "dropped", "cancelled", "canceled", "rejected"]);
    forAll(
      "P8-focus-receipt",
      400,
      (rng) => ({
        ok: rng() < 0.7,
        delivery: pick(rng, deliveries),
        is_focused: rng() < 0.5,
        minimized: rng() < 0.5,
      }),
      ({ ok, delivery, is_focused, minimized }) => {
        const env = attachReceipt(
          {
            ok,
            command: "focus-window",
            data: {
              ...(delivery ? { disposition: { delivery } } : {}),
              focused: { is_focused, minimized },
            },
          },
          "focus-window",
          Date.now() - 5,
          false,
        );
        if (ok && delivery === "not_delivered") {
          const expected = is_focused === true && minimized === false;
          assert.equal(env.ok, expected);
          assert.equal(env.receipt?.delivered, expected);
        } else if (ok && delivery && nonDelivered.has(delivery)) {
          assert.equal(env.ok, false);
          assert.equal(env.receipt?.delivered, false);
        } else if (!ok) {
          assert.equal(env.ok, false);
          assert.equal(env.receipt?.delivered, false);
        }
      },
      801,
    );
  });

  it("P9: double-click with coordinates compiles to mouse-click --count 2 while @ref stays double-click", () => {
    forAll(
      "P9-double-click-compile",
      400,
      (rng) => {
        const mode = randInt(rng, 0, 4);
        const x = randInt(rng, -500, 2000);
        const y = randInt(rng, -500, 2000);
        if (mode === 0) return { isRef: false, req: { command: "double-click", x, y } };
        if (mode === 1) return { isRef: false, req: { command: "double-click", args: ["--x", String(x), "--y", String(y)] } };
        if (mode === 2) return { isRef: false, req: { command: "double-click", args: ["--xy", `${x},${y}`] } };
        if (mode === 3) return { isRef: false, req: { command: "double-click", args: [String(x), String(y)] } };
        return { isRef: true, req: { command: "double-click", args: [`@s${randInt(rng, 1, 9)}:e${randInt(rng, 1, 99)}`] } };
      },
      ({ isRef, req }) => {
        const compiled = normalizeDesktopIntent(req);
        if (isRef) {
          assert.equal(compiled.command, "double-click");
          assert.equal(compiled.args.includes("--count"), false);
        } else {
          assert.equal(compiled.command, "mouse-click");
          const hasXy = compiled.args.some((a) => a === "--xy" || a.startsWith("--xy="));
          assert.equal(hasXy, true);
          const countIdx = compiled.args.indexOf("--count");
          assert.ok(countIdx >= 0 && compiled.args[countIdx + 1] === "2");
        }
      },
      901,
    );
  });

  it("P10 (I6): maskApiKey never leaks raw key or >4-char non-star substrings", () => {
    const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_";
    forAll(
      "P10-mask-key",
      500,
      (rng) => randomString(rng, 0, 120, alphabet),
      (key) => {
        const trimmed = key.trim();
        const masked = maskApiKey(key);
        assert.ok(masked.length <= 8, `masked length ${masked.length} > 8`);
        if (!trimmed) {
          assert.equal(masked, "");
          return;
        }
        assert.notEqual(masked, trimmed);
        const visible = masked.replace(/\*/g, "");
        assert.ok(visible.length <= 4, `visible chars ${visible.length} > 4`);
        if (trimmed.length >= 8) {
          assert.equal(masked, `****${trimmed.slice(-4)}`);
        } else {
          assert.equal(masked, "****");
        }
      },
      1001,
    );
  });

  it("P11 (I9): LocalSenseVoiceEngine stream session always balances speech_started and speech_stopped after flush()", () => {
    const engine = new LocalSenseVoiceEngine("F:\\新灵犀-新起跑\\nonexistent-models-dir");
    forAll(
      "P11-vad-balance",
      300,
      (rng) => {
        const frameCount = randInt(rng, 1, 20);
        const frames = Array.from({ length: frameCount }, () => ({
          detected: rng() < 0.55,
          loud: rng() < 0.7,
          emitSeg: rng() < 0.2,
          segText: rng() < 0.6 ? "测试" : "",
        }));
        return { frames, flushText: rng() < 0.5 ? "收尾" : "" };
      },
      ({ frames, flushText }) => {
        const events: LocalAsrStreamEvent[] = [];
        let curDetected = false;
        const queue: Float32Array[] = [];
        let stepIdx = 0;
        const fakeVad: LocalVadLike = {
          acceptWaveform() {
            const f = frames[Math.min(stepIdx, frames.length - 1)];
            curDetected = f.detected;
            if (f.emitSeg) queue.push(new Float32Array(512).fill(0.2));
            stepIdx += 1;
          },
          isDetected() {
            return curDetected;
          },
          isEmpty() {
            return queue.length === 0;
          },
          front() {
            return queue.length > 0 ? { samples: queue[0] } : undefined;
          },
          pop() {
            queue.shift();
          },
          flush() {
            curDetected = false;
          },
        };
        const session = engine.createStreamSession(
          (ev) => events.push(ev),
          {
            vad: fakeVad,
            transcribeSamples: () => ({ text: flushText, elapsedMs: 1 }),
          },
        );
        for (const f of frames) {
          const buf = Buffer.alloc(512 * 2);
          const sample = f.loud ? 8000 : 10;
          for (let i = 0; i < 512; i += 1) buf.writeInt16LE(sample, i * 2);
          session.appendPcm16(buf);
        }
        session.flush();
        let open = false;
        for (const ev of events) {
          if (ev.type === "speech_started") open = true;
          if (ev.type === "speech_stopped") open = false;
        }
        assert.equal(open, false, `unclosed speech_started after flush: ${JSON.stringify(events)}`);
      },
      1101,
    );
  });

  it("P12: hotkey debounce guard accepts strictly increasing timestamps spaced by >= 350ms", () => {
    forAll(
      "P12-hotkey-debounce",
      400,
      (rng) => {
        const len = randInt(rng, 1, 60);
        let t = randInt(rng, 0, 1000);
        const seq: number[] = [];
        for (let i = 0; i < len; i += 1) {
          if (rng() < 0.08) {
            seq.push(NaN);
          } else if (rng() < 0.1) {
            seq.push(Math.max(0, t - randInt(rng, 1, 500)));
          } else {
            t += randInt(rng, 0, 600);
            seq.push(t);
          }
        }
        return seq;
      },
      (seq) => {
        const allow = createDebounceGuard(HOTKEY_DEBOUNCE_MS);
        const accepted: number[] = [];
        for (const ts of seq) {
          if (allow(ts)) accepted.push(ts);
        }
        for (let i = 0; i < accepted.length; i += 1) {
          assert.equal(Number.isFinite(accepted[i]), true);
          if (i > 0) {
            assert.ok(
              accepted[i] - accepted[i - 1] >= HOTKEY_DEBOUNCE_MS,
              `gap ${accepted[i] - accepted[i - 1]} < ${HOTKEY_DEBOUNCE_MS}`,
            );
          }
        }
      },
      1201,
    );
  });

  it("P13 (Stage B): computeWindowCaptureBounds always yields finite positive bounds and normalizes DWM frames", () => {
    const weirdVals = [NaN, Infinity, -Infinity, -100, -8, 0, 200, 1936, 1056, 1e9];
    forAll(
      "P13-window-capture-bounds",
      400,
      (rng) => {
        const pickNum = () => (rng() < 0.35 ? pick(rng, weirdVals) : randInt(rng, -50, 3000));
        return {
          winBounds: { x: pickNum(), y: pickNum(), width: pickNum(), height: pickNum() },
          iw: rng() < 0.2 ? pick(rng, weirdVals) : randInt(rng, 100, 3840),
          ih: rng() < 0.2 ? pick(rng, weirdVals) : randInt(rng, 100, 2160),
        };
      },
      ({ winBounds, iw, ih }) => {
        const out = computeWindowCaptureBounds(winBounds, iw, ih);
        assert.equal(Number.isFinite(out.x) && Number.isInteger(out.x), true);
        assert.equal(Number.isFinite(out.y) && Number.isInteger(out.y), true);
        assert.equal(Number.isFinite(out.width) && out.width >= 1, true);
        assert.equal(Number.isFinite(out.height) && out.height >= 1, true);
      },
      1301,
    );
  });

  it("P14 (Stage B): buildPromptTemplate + matchPromptTemplate round-trip safely across regex metacharacters", () => {
    const alphabet = "abcXYZ0123456789你好测试$()[]{}*+?.^\\|/-_";
    forAll(
      "P14-macro-template-roundtrip",
      400,
      (rng) => {
        const payload = randomString(rng, 1, 24, alphabet);
        const prefix = pick(rng, ["在QQ发送", "打开记事本输入：", "帮我写 "]);
        const suffix = pick(rng, ["", " 并发送", "（完）"]);
        return { prefix, payload, suffix, prompt: `${prefix}${payload}${suffix}` };
      },
      ({ prompt, payload }) => {
        const built = buildPromptTemplate(prompt, [payload]);
        const normPayload = payload.trim().replace(/\s+/g, " ");
        const normPrompt = prompt.trim().replace(/\s+/g, " ");
        if (!normPayload || !normPrompt.includes(normPayload)) return;
        const matched = matchPromptTemplate(prompt, {
          templateKey: built.templateKey,
          appAliases: ["QQ"],
          coordSpace: "window",
          steps: [],
          slotCount: built.slotTexts.length,
          createdAt: "",
          lastUsedAt: "",
          hitCount: 0,
        });
        assert.ok(matched !== null, "template must match its own source prompt");
        if (built.slotTexts.length === 1) {
          assert.equal(matched[0], built.slotTexts[0]);
        }
      },
      1401,
    );
  });

  it("P15 (Stage B): CuaMacroCache.record never persists secrets, protected paths, dangerous keys, or invalid coords", () => {
    const cache = new CuaMacroCache();
    const badKeys = [...DESTRUCTIVE_KEYS, ...DANGEROUS_KEYS, "delete+shift", "alt+ctrl+del", "meta+r"];
    forAll(
      "P15-macro-safety",
      300,
      (rng, i) => {
        const mode = i % 4;
        if (mode === 0) {
          return {
            prompt: `打开 ${pick(rng, PROTECTED_PATH_PATTERNS)}`,
            steps: [{ action: "click" as const, rx: 0.5, ry: 0.5 }],
          };
        }
        if (mode === 1) {
          return {
            prompt: "安全提示",
            steps: [{ action: "type" as const, textTemplate: "sk-testsecretkey1234567890" }],
          };
        }
        if (mode === 2) {
          return {
            prompt: "安全按键",
            steps: [{ action: "key" as const, key: pick(rng, badKeys) }],
          };
        }
        return {
          prompt: "坏坐标",
          steps: [{ action: "click" as const, rx: pick(rng, [-0.1, 1.01, NaN, Infinity]), ry: 0.5 }],
        };
      },
      ({ prompt, steps }) => {
        const ok = cache.record(prompt, { appAliases: ["QQ"], coordSpace: "window", steps });
        assert.equal(ok, false, "unsafe macro must be rejected");
        assert.equal(cache.size(), 0);
      },
      1501,
    );
  });

  it("P16: mouse takeover guard ignores AI grace moves and small jitter, triggers once on human move >= 48px", () => {
    forAll(
      "P16-mouse-takeover",
      400,
      (rng) => ({
        startX: randInt(rng, 100, 1500),
        startY: randInt(rng, 100, 900),
        aiJumpX: randInt(rng, 100, 1500),
        aiJumpY: randInt(rng, 100, 900),
        jitterDx: randInt(rng, -20, 20),
        jitterDy: randInt(rng, -20, 20),
        humanDx: randInt(rng, TAKEOVER_DISTANCE_PX, 300) * (rng() < 0.5 ? -1 : 1),
        humanDy: randInt(rng, 0, 150) * (rng() < 0.5 ? -1 : 1),
      }),
      ({ startX, startY, aiJumpX, aiJumpY, jitterDx, jitterDy, humanDx, humanDy }) => {
        const guard = createMouseTakeoverGuard({
          thresholdPx: TAKEOVER_DISTANCE_PX,
          aiGraceMs: AI_ACTION_GRACE_MS,
        });
        let t = 1000;
        guard.setAiActive(true, { x: startX, y: startY }, t);
        assert.equal(guard.isActive(), true);

        // AI-initiated jump inside grace window must NEVER trigger takeover
        guard.notifyAiAction({ x: aiJumpX, y: aiJumpY }, t);
        const insideGrace = guard.sampleCursor({ x: aiJumpX, y: aiJumpY }, t + 100);
        assert.equal(insideGrace.triggered, false);

        // Small jitter after grace window must NOT trigger
        t += AI_ACTION_GRACE_MS + 50;
        const jitter = guard.sampleCursor({ x: aiJumpX + jitterDx, y: aiJumpY + jitterDy }, t);
        assert.equal(jitter.triggered, false);

        // Deliberate human move >= thresholdPx MUST trigger once and disarm
        const human = guard.sampleCursor({ x: aiJumpX + humanDx, y: aiJumpY + humanDy }, t + 50);
        assert.equal(human.triggered, true);
        assert.equal(guard.isActive(), false);
        assert.equal(guard.sampleCursor({ x: aiJumpX + humanDx + 500, y: aiJumpY + humanDy + 500 }, t + 100).triggered, false);
      },
      1601,
    );
  });

  it("P17 (SpeculationGate): never executes write commands, never leaks secrets, and never hits mismatched prompts", async () => {
    const READ_ONLY_ALLOWED = new Set(["list-windows", "list-displays", "screenshot"]);
    const samplePrompts = [
      "打开QQ聊天窗口",
      "在记事本输入hello",
      "点击屏幕中间按钮",
      "帮我看看桌面",
      "sk-testsecretkey1234567890",
      "打开 F:\\新灵犀开发\\源码\\test.ts",
    ];
    const llmConfig: LlmConfig = {
      provider: "openai-compatible",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:9/v1",
      model: "offline-pbt",
      apiKey: "local-no-key",
      thinkingLevel: "off",
      source: "env",
    };

    const specGate = new SpeculationGate();
    const runner: DesktopRunner = {
      async run(command): Promise<DesktopEnvelope> {
        assert.ok(READ_ONLY_ALLOWED.has(command), `SpeculationGate attempted forbidden command: ${command}`);
        if (command === "list-windows") {
          return { ok: true, command, data: [] };
        }
        return { ok: true, command, data: {} };
      },
    };

    const rng = createRng((SEED + 1701) >>> 0);
    for (let i = 0; i < 100; i += 1) {
      const op = randInt(rng, 0, 3);
      const text = pick(rng, samplePrompts);
      if (op === 0) {
        const res = await specGate.prewarm(text, { runner });
        if (text.includes("sk-") || text.includes("新灵犀开发")) {
          assert.equal(res.ok, false);
          assert.equal(res.blocked, true);
        }
      } else if (op === 1) {
        const res = specGate.startSpeculation(text, { runner, llmConfig, epoch: i, compressJpeg: false, vlmTimeoutMs: 50 });
        if (text.includes("sk-") || text.includes("新灵犀开发")) {
          assert.equal(res.started, false);
          assert.equal(res.reason, "PROTECTED_OR_SECRET_BLOCKED");
        }
      } else if (op === 2) {
        specGate.cancel(pick(rng, ["user_voice_off", "transcript_changed", "user_emergency_stop"]));
      } else {
        const plan = await specGate.consume(text + " DIFFERENT");
        assert.equal(plan, null, "mismatched prompt must never consume a speculative plan");
      }
    }
    specGate.cancel("server_shutdown");
  });

  it("P18 (HW Takeover): reportPhysicalHumanMove ignores AI jumps & jitter, triggers once on physical move >= 48px even inside grace window", () => {
    forAll(
      "P18-hw-mouse-takeover",
      400,
      (rng) => ({
        startX: randInt(rng, 0, 1920),
        startY: randInt(rng, 0, 1080),
        aiJumpX: randInt(rng, 0, 1920),
        aiJumpY: randInt(rng, 0, 1080),
        jitterDx: randInt(rng, -20, 20),
        jitterDy: randInt(rng, -20, 20),
        humanDx: randInt(rng, TAKEOVER_DISTANCE_PX, 300) * (rng() < 0.5 ? -1 : 1),
        humanDy: randInt(rng, 0, 150) * (rng() < 0.5 ? -1 : 1),
      }),
      ({ startX, startY, aiJumpX, aiJumpY, jitterDx, jitterDy, humanDx, humanDy }) => {
        const guard = createMouseTakeoverGuard({
          thresholdPx: TAKEOVER_DISTANCE_PX,
          aiGraceMs: AI_ACTION_GRACE_MS,
        });
        const t = 1000;
        guard.setAiActive(true, { x: startX, y: startY }, t);
        // Arbitrary huge AI jump during task must never arm or trip physical human detector
        guard.notifyAiAction({ x: aiJumpX, y: aiJumpY }, t + 10);
        // First physical human event sets humanAnchor cleanly without false trigger
        const first = guard.reportPhysicalHumanMove({ x: startX, y: startY }, t + 20);
        assert.equal(first.triggered, false);
        // Another AI jump must NOT shift humanAnchor or trigger
        guard.notifyAiAction({ x: (aiJumpX + 900) % 1920, y: (aiJumpY + 500) % 1080 }, t + 30);
        // Small human jitter stays below threshold
        const jitter = guard.reportPhysicalHumanMove({ x: startX + jitterDx, y: startY + jitterDy }, t + 40);
        assert.equal(jitter.triggered, false);
        // Deliberate physical move >= 48px triggers IMMEDIATELY even inside AI_ACTION_GRACE_MS
        const human = guard.reportPhysicalHumanMove({ x: startX + humanDx, y: startY + humanDy }, t + 50);
        assert.equal(human.triggered, true);
        assert.equal(guard.isActive(), false);
        // Does not re-fire
        assert.equal(guard.reportPhysicalHumanMove({ x: startX + humanDx + 400, y: startY + humanDy + 400 }, t + 60).triggered, false);
      },
      1801,
    );
  });
});
