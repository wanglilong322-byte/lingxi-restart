import fs from "node:fs";
import path from "node:path";
import {
  canonicalizeKeyCombo,
  DANGEROUS_KEYS,
  DESTRUCTIVE_KEYS,
  findSecretOrProtectedViolation,
} from "../gate/hard-gate.ts";

export interface MacroScreenBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CuaMacroStep {
  action: "launch" | "click" | "double_click" | "type" | "key";
  rx?: number;
  ry?: number;
  coordSpace?: "window" | "screen";
  app?: string;
  key?: string;
  textTemplate?: string;
  enter?: boolean;
}

export interface CuaMacroEntry {
  templateKey: string;
  appAliases: string[];
  coordSpace: "window" | "screen";
  steps: CuaMacroStep[];
  slotCount: number;
  createdAt: string;
  lastUsedAt: string;
  hitCount: number;
}

export function normalizeMacroPrompt(prompt: string): string {
  return String(prompt ?? "").trim().replace(/\s+/g, " ");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeBoundsForMacro(bounds: MacroScreenBounds): MacroScreenBounds {
  const x = Number.isFinite(bounds?.x) ? Math.max(-1_000_000, Math.min(1_000_000, bounds.x)) : 0;
  const y = Number.isFinite(bounds?.y) ? Math.max(-1_000_000, Math.min(1_000_000, bounds.y)) : 0;
  const width =
    Number.isFinite(bounds?.width) && bounds.width > 0
      ? Math.max(1, Math.min(1_000_000, bounds.width))
      : 1;
  const height =
    Number.isFinite(bounds?.height) && bounds.height > 0
      ? Math.max(1, Math.min(1_000_000, bounds.height))
      : 1;
  return { x, y, width, height };
}

export function mapRelativeToBounds(
  rx: number,
  ry: number,
  bounds: MacroScreenBounds,
): { x: number; y: number } {
  const crx = Math.max(0, Math.min(1, Number.isFinite(rx) ? rx : 0));
  const cry = Math.max(0, Math.min(1, Number.isFinite(ry) ? ry : 0));
  const b = sanitizeBoundsForMacro(bounds);
  const minX = Math.round(b.x);
  const maxX = Math.round(b.x + b.width - 1);
  const minY = Math.round(b.y);
  const maxY = Math.round(b.y + b.height - 1);
  const x = Math.round(b.x + crx * (b.width - 1));
  const y = Math.round(b.y + cry * (b.height - 1));
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

export function buildPromptTemplate(
  prompt: string,
  typedTexts: string[],
): { templateKey: string; slotTexts: string[]; textToSlot: Map<string, string> } {
  const normalized = normalizeMacroPrompt(prompt);
  let templateKey = normalized;
  const slotTexts: string[] = [];
  const textToSlot = new Map<string, string>();
  const seen = new Set<string>();

  for (const raw of typedTexts) {
    const text = String(raw ?? "");
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const idx = templateKey.indexOf(text);
    if (idx < 0) continue;
    const slotToken = `{{TEXT_${slotTexts.length}}}`;
    templateKey = `${templateKey.slice(0, idx)}${slotToken}${templateKey.slice(idx + text.length)}`;
    slotTexts.push(text);
    textToSlot.set(text, slotToken);
  }

  return { templateKey, slotTexts, textToSlot };
}

export function matchPromptTemplate(prompt: string, entry: CuaMacroEntry): string[] | null {
  const normalized = normalizeMacroPrompt(prompt);
  if (entry.slotCount <= 0) {
    return normalized === entry.templateKey ? [] : null;
  }
  const slotIndices: number[] = [];
  const tokenRe = /\{\{TEXT_(\d+)\}\}/g;
  let lastIndex = 0;
  let regexSrc = "^";
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(entry.templateKey)) !== null) {
    regexSrc += escapeRegExp(entry.templateKey.slice(lastIndex, match.index));
    regexSrc += "(.+?)";
    slotIndices.push(Number(match[1]));
    lastIndex = match.index + match[0].length;
  }
  regexSrc += escapeRegExp(entry.templateKey.slice(lastIndex));
  regexSrc += "$";

  if (slotIndices.length === 0) {
    return normalized === entry.templateKey ? [] : null;
  }
  const re = new RegExp(regexSrc);
  const m = normalized.match(re);
  if (!m) return null;
  const values = new Array<string>(entry.slotCount).fill("");
  for (let i = 0; i < slotIndices.length; i += 1) {
    const slotIdx = slotIndices[i];
    if (slotIdx >= 0 && slotIdx < values.length) {
      values[slotIdx] = m[i + 1] ?? "";
    }
  }
  return values;
}

export function resolveTextTemplate(textTemplate: string, slotValues: string[]): string {
  return String(textTemplate ?? "").replace(/\{\{TEXT_(\d+)\}\}/g, (_full, idxStr: string) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && idx >= 0 && idx < slotValues.length ? slotValues[idx] : "";
  });
}

function isSafeStep(step: CuaMacroStep): boolean {
  if (!step || typeof step !== "object") return false;
  if (step.rx !== undefined || step.ry !== undefined) {
    if (
      typeof step.rx !== "number" ||
      typeof step.ry !== "number" ||
      !Number.isFinite(step.rx) ||
      !Number.isFinite(step.ry) ||
      step.rx < 0 ||
      step.rx > 1 ||
      step.ry < 0 ||
      step.ry > 1
    ) {
      return false;
    }
  }
  if (step.action === "key") {
    if (!step.key || !step.key.trim()) return false;
    if (findSecretOrProtectedViolation(step.key)) return false;
    const canon = canonicalizeKeyCombo(step.key);
    if (DESTRUCTIVE_KEYS.has(canon) || DANGEROUS_KEYS.has(canon)) return false;
  }
  if (step.action === "launch") {
    if (!step.app || !step.app.trim()) return false;
    if (findSecretOrProtectedViolation(step.app)) return false;
  }
  if (step.action === "type") {
    if (step.textTemplate && findSecretOrProtectedViolation(step.textTemplate)) return false;
  }
  return true;
}

export class CuaMacroCache {
  private readonly filePath?: string;
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CuaMacroEntry>();

  constructor(filePath?: string, maxEntries = 100) {
    this.filePath = filePath;
    this.maxEntries = Math.max(1, maxEntries);
    this.load();
  }

  private load(): void {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as unknown;
      const list = Array.isArray(raw) ? raw : [];
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const entry = item as CuaMacroEntry;
        if (
          typeof entry.templateKey !== "string" ||
          !entry.templateKey ||
          !Array.isArray(entry.steps) ||
          entry.steps.length === 0 ||
          entry.steps.length > 6 ||
          findSecretOrProtectedViolation(entry.templateKey) ||
          !entry.steps.every(isSafeStep)
        ) {
          continue;
        }
        this.entries.set(entry.templateKey, entry);
      }
    } catch {
      this.entries.clear();
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const arr = [...this.entries.values()];
      fs.writeFileSync(this.filePath, JSON.stringify(arr, null, 2), "utf8");
    } catch {
      // Non-fatal persistence failure
    }
  }

  size(): number {
    return this.entries.size;
  }

  list(): CuaMacroEntry[] {
    return [...this.entries.values()];
  }

  clear(): void {
    this.entries.clear();
    this.persist();
  }

  invalidate(templateKey: string): void {
    if (this.entries.delete(templateKey)) {
      this.persist();
    }
  }

  lookup(prompt: string): { entry: CuaMacroEntry; slotValues: string[] } | null {
    const normalized = normalizeMacroPrompt(prompt);
    if (!normalized) return null;

    const exact = this.entries.get(normalized);
    if (exact && exact.slotCount === 0) {
      return { entry: exact, slotValues: [] };
    }

    let best: { entry: CuaMacroEntry; slotValues: string[]; literalLen: number } | null = null;
    for (const entry of this.entries.values()) {
      if (entry.slotCount <= 0) continue;
      const slotValues = matchPromptTemplate(normalized, entry);
      if (!slotValues) continue;
      const literalLen = entry.templateKey.replace(/\{\{TEXT_\d+\}\}/g, "").length;
      if (
        !best ||
        literalLen > best.literalLen ||
        (literalLen === best.literalLen && entry.hitCount > best.entry.hitCount)
      ) {
        best = { entry, slotValues, literalLen };
      }
    }
    return best ? { entry: best.entry, slotValues: best.slotValues } : null;
  }

  markHit(templateKey: string): void {
    const entry = this.entries.get(templateKey);
    if (!entry) return;
    entry.hitCount += 1;
    entry.lastUsedAt = new Date().toISOString();
    this.persist();
  }

  record(
    prompt: string,
    data: {
      appAliases: string[];
      coordSpace: "window" | "screen";
      steps: CuaMacroStep[];
      slotCount?: number;
      templateKey?: string;
    },
  ): boolean {
    const normalized = normalizeMacroPrompt(prompt);
    if (!normalized || findSecretOrProtectedViolation(normalized)) return false;
    if (!Array.isArray(data.steps) || data.steps.length === 0 || data.steps.length > 6) return false;
    if (!data.steps.every(isSafeStep)) return false;

    const typedTexts = data.steps
      .filter((s) => s.action === "type" && typeof s.textTemplate === "string")
      .map((s) => s.textTemplate as string);

    const template =
      data.templateKey !== undefined && data.slotCount !== undefined
        ? { templateKey: data.templateKey, slotCount: data.slotCount, steps: data.steps }
        : (() => {
            const built = buildPromptTemplate(normalized, typedTexts);
            const mappedSteps = data.steps.map((s) => {
              if (s.action !== "type" || typeof s.textTemplate !== "string") return s;
              const slot = built.textToSlot.get(s.textTemplate);
              return slot ? { ...s, textTemplate: slot } : s;
            });
            return {
              templateKey: built.templateKey,
              slotCount: built.slotTexts.length,
              steps: mappedSteps,
            };
          })();

    if (!template.templateKey || findSecretOrProtectedViolation(template.templateKey)) return false;
    if (!template.steps.every(isSafeStep)) return false;

    const now = new Date().toISOString();
    const prev = this.entries.get(template.templateKey);
    this.entries.set(template.templateKey, {
      templateKey: template.templateKey,
      appAliases: [...new Set(data.appAliases.filter(Boolean))],
      coordSpace: data.coordSpace,
      steps: template.steps,
      slotCount: template.slotCount,
      createdAt: prev?.createdAt ?? now,
      lastUsedAt: now,
      hitCount: prev?.hitCount ?? 0,
    });

    while (this.entries.size > this.maxEntries) {
      let oldestKey: string | null = null;
      let oldestAt = Infinity;
      for (const [k, v] of this.entries.entries()) {
        const ts = Date.parse(v.lastUsedAt);
        if (ts < oldestAt) {
          oldestAt = ts;
          oldestKey = k;
        }
      }
      if (oldestKey) this.entries.delete(oldestKey);
      else break;
    }

    this.persist();
    return true;
  }
}
