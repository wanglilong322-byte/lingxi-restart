import fs from "node:fs";
import path from "node:path";

export interface WindowRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type InputAnchorSource = "uia" | "cached_ratio" | "default_ratio" | "vlm_calibrated";

export interface RelativeInputAnchor {
  app: string;
  rx: number;
  ry: number;
  source: InputAnchorSource;
  updatedAt: string;
}

export interface InputAnchorStore {
  version: 1;
  anchors: Record<string, RelativeInputAnchor>;
}

export const DEFAULT_INPUT_ANCHORS_PATH = path.join(process.cwd(), "data", "input-anchors.json");

export const DEFAULT_APP_ANCHORS: Readonly<Record<string, { rx: number; ry: number }>> = {
  qq: { rx: 0.62, ry: 0.84 },
  muse: { rx: 0.55, ry: 0.88 },
};

export const QQ_BACKUP_ANCHOR_RY = 0.88;

const MIN_CACHE_RX = 0.32;
const MAX_CACHE_RX = 0.92;
const MIN_CACHE_RY = 0.65;
const MAX_CACHE_RY = 0.96;

const MIN_CALIBRATE_RX = 0.32;
const MAX_CALIBRATE_RX = 0.95;
const MIN_CALIBRATE_RY = 0.62;
const MAX_CALIBRATE_RY = 0.97;

function normalizeAppKey(app: string): string {
  const s = String(app ?? "").trim().toLowerCase();
  if (!s) return "qq";
  if (s.includes("qq")) return "qq";
  if (s.includes("muse") || s.includes("声潮")) return "muse";
  return s;
}

function isValidCachedRatio(rx: number, ry: number): boolean {
  return (
    Number.isFinite(rx) &&
    Number.isFinite(ry) &&
    rx >= MIN_CACHE_RX &&
    rx <= MAX_CACHE_RX &&
    ry >= MIN_CACHE_RY &&
    ry <= MAX_CACHE_RY
  );
}

export function loadInputAnchors(storePath = DEFAULT_INPUT_ANCHORS_PATH): InputAnchorStore {
  try {
    if (!fs.existsSync(storePath)) {
      return { version: 1, anchors: {} };
    }
    const raw = JSON.parse(fs.readFileSync(storePath, "utf8")) as Partial<InputAnchorStore>;
    if (raw && typeof raw.anchors === "object" && raw.anchors !== null) {
      return { version: 1, anchors: raw.anchors as Record<string, RelativeInputAnchor> };
    }
  } catch {
    // ignore corrupt/missing store
  }
  return { version: 1, anchors: {} };
}

export function saveInputAnchors(storePath: string, store: InputAnchorStore): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(store, null, 2), "utf8");
}

export function getRelativeInputAnchor(
  app: string,
  storePath = DEFAULT_INPUT_ANCHORS_PATH,
): RelativeInputAnchor {
  const key = normalizeAppKey(app);
  const store = loadInputAnchors(storePath);
  const cached = store.anchors[key];
  if (cached && isValidCachedRatio(cached.rx, cached.ry)) {
    return {
      ...cached,
      app: key,
    };
  }
  const def = DEFAULT_APP_ANCHORS[key] ?? DEFAULT_APP_ANCHORS.qq!;
  return {
    app: key,
    rx: def.rx,
    ry: def.ry,
    source: "default_ratio",
    updatedAt: new Date(0).toISOString(),
  };
}

export function saveRelativeInputAnchor(
  app: string,
  rx: number,
  ry: number,
  source: InputAnchorSource,
  storePath = DEFAULT_INPUT_ANCHORS_PATH,
): RelativeInputAnchor {
  const key = normalizeAppKey(app);
  const clampedRx = Math.max(MIN_CACHE_RX, Math.min(MAX_CACHE_RX, Number.isFinite(rx) ? rx : DEFAULT_APP_ANCHORS.qq!.rx));
  const clampedRy = Math.max(MIN_CACHE_RY, Math.min(MAX_CACHE_RY, Number.isFinite(ry) ? ry : DEFAULT_APP_ANCHORS.qq!.ry));
  const entry: RelativeInputAnchor = {
    app: key,
    rx: Number(clampedRx.toFixed(4)),
    ry: Number(clampedRy.toFixed(4)),
    source,
    updatedAt: new Date().toISOString(),
  };
  const store = loadInputAnchors(storePath);
  store.anchors[key] = entry;
  saveInputAnchors(storePath, store);
  return entry;
}

export function invalidateInputAnchor(
  app: string,
  storePath = DEFAULT_INPUT_ANCHORS_PATH,
): void {
  const key = normalizeAppKey(app);
  const store = loadInputAnchors(storePath);
  if (key in store.anchors) {
    delete store.anchors[key];
    saveInputAnchors(storePath, store);
  }
}

export function computeScreenPointFromWindowRect(
  rect: WindowRect,
  rx: number,
  ry: number,
): { x: number; y: number } {
  const w = Math.max(1, rect.right - rect.left);
  const h = Math.max(1, rect.bottom - rect.top);
  const cx = Math.max(0.01, Math.min(0.99, rx));
  const cy = Math.max(0.01, Math.min(0.99, ry));
  return {
    x: Math.round(rect.left + w * cx),
    y: Math.round(rect.top + h * cy),
  };
}

export function computeRelativeAnchorFromScreenPoint(
  rect: WindowRect,
  sx: number,
  sy: number,
): { rx: number; ry: number } | null {
  const w = rect.right - rect.left;
  const h = rect.bottom - rect.top;
  if (w < 100 || h < 100) return null;
  const rx = (sx - rect.left) / w;
  const ry = (sy - rect.top) / h;
  if (rx < MIN_CALIBRATE_RX || rx > MAX_CALIBRATE_RX || ry < MIN_CALIBRATE_RY || ry > MAX_CALIBRATE_RY) {
    return null;
  }
  return {
    rx: Number(rx.toFixed(4)),
    ry: Number(ry.toFixed(4)),
  };
}
