import { existsSync } from "node:fs";
import path from "node:path";
import type {
  AdapterCancelResult,
  AdapterDispatchRequest,
  AdapterDispatchResult,
  AdapterHealth,
  AdapterProbeResult,
  AdapterStatusSnapshot,
  AgentAdapter,
} from "./contract.ts";

export interface ProbeOutcome {
  health: AdapterHealth;
  detail: string;
}

export interface ReadOnlyProbeAdapterConfig {
  id: string;
  name: string;
  probeFn: () => Promise<ProbeOutcome> | ProbeOutcome;
}

/**
 * Pure filesystem PATH lookup (no child process spawned, no credentials read).
 */
export function findBinaryOnPath(
  names: string[],
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const rawPath = env.PATH ?? env.Path ?? "";
  if (!rawPath) {
    return null;
  }
  const dirs = rawPath.split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd", ".ps1"] : [""];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = path.join(dir, `${name}${ext}`);
        if (existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

/**
 * Thin adapter defaulting to read-only status probing.
 * Does not disturb active sessions or store/read real secrets.
 */
export class ReadOnlyProbeAdapter implements AgentAdapter {
  readonly id: string;
  readonly name: string;
  private readonly probeFn: ReadOnlyProbeAdapterConfig["probeFn"];
  private health: AdapterHealth = "standby";
  private detail = "Not probed yet (read-only mode)";
  private lastProbeAt: string | null = null;

  constructor(config: ReadOnlyProbeAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.probeFn = config.probeFn;
  }

  async probe(): Promise<AdapterProbeResult> {
    const probedAt = new Date().toISOString();
    try {
      const outcome = await this.probeFn();
      this.health = outcome.health;
      this.detail = outcome.detail;
    } catch (err) {
      this.health = "unavailable";
      this.detail = err instanceof Error ? err.message : String(err);
    }
    this.lastProbeAt = probedAt;
    return {
      id: this.id,
      name: this.name,
      health: this.health,
      readOnly: true,
      mode: "probe-only",
      detail: this.detail,
      probedAt,
    };
  }

  async dispatch(req: AdapterDispatchRequest): Promise<AdapterDispatchResult> {
    return {
      ok: true,
      accepted: false,
      readOnly: true,
      adapterId: this.id,
      taskId: req.taskId,
      message: `${this.name} adapter defaults to read-only probe mode; card recorded without touching live sessions.`,
      timestamp: new Date().toISOString(),
    };
  }

  async cancel(taskId: string): Promise<AdapterCancelResult> {
    return {
      ok: true,
      adapterId: this.id,
      taskId,
      cancelled: false,
      message: "No dispatched run active in read-only probe mode.",
      timestamp: new Date().toISOString(),
    };
  }

  status(): AdapterStatusSnapshot {
    return {
      id: this.id,
      name: this.name,
      health: this.health,
      readOnly: true,
      activeTaskIds: [],
      lastProbeAt: this.lastProbeAt,
      detail: this.detail,
    };
  }
}

export function createDefaultAdapters(env: NodeJS.ProcessEnv = process.env): AgentAdapter[] {
  const codex = new ReadOnlyProbeAdapter({
    id: "codex",
    name: "Codex",
    probeFn() {
      const configured = env.CODEX_BIN?.trim();
      if (configured && existsSync(configured)) {
        return { health: "ready", detail: `Read-only probe: detected CODEX_BIN (${path.basename(configured)})` };
      }
      const found = findBinaryOnPath(["codex"], env);
      if (found) {
        return { health: "ready", detail: `Read-only probe: detected ${path.basename(found)} on PATH` };
      }
      return { health: "standby", detail: "Read-only probe: codex CLI not detected on PATH" };
    },
  });

  const antigravity = new ReadOnlyProbeAdapter({
    id: "antigravity",
    name: "Antigravity",
    probeFn() {
      const configured = env.ANTIGRAVITY_CLI?.trim();
      if (configured && existsSync(configured)) {
        return { health: "ready", detail: `Read-only probe: detected ANTIGRAVITY_CLI (${path.basename(configured)})` };
      }
      const found = findBinaryOnPath(["agy"], env);
      if (found) {
        return { health: "ready", detail: `Read-only probe: detected ${path.basename(found)} on PATH` };
      }
      if (env.ANTIGRAVITY_AGENT?.trim()) {
        return { health: "ready", detail: "Read-only probe: active Antigravity environment detected (passive)" };
      }
      return { health: "standby", detail: "Read-only probe: passive standby (live session untouched)" };
    },
  });

  const dsh = new ReadOnlyProbeAdapter({
    id: "dsh",
    name: "DSH",
    probeFn() {
      const bin = env.DSH_BIN?.trim();
      if (bin && existsSync(bin)) {
        return { health: "ready", detail: `Read-only probe: detected DSH_BIN (${path.basename(bin)})` };
      }
      const endpoint = env.DSH_ENDPOINT?.trim();
      if (endpoint) {
        return { health: "ready", detail: "Read-only probe: DSH_ENDPOINT configured (no active dispatch)" };
      }
      return { health: "standby", detail: "Read-only probe: DSH_ENDPOINT / DSH_BIN not configured" };
    },
  });

  return [codex, antigravity, dsh];
}

export class AdapterRegistry {
  private readonly adapters = new Map<string, AgentAdapter>();

  constructor(initialAdapters: AgentAdapter[] = []) {
    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
  }

  register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: string): AgentAdapter | undefined {
    return this.adapters.get(id);
  }

  list(): AgentAdapter[] {
    return [...this.adapters.values()];
  }

  async probeAll(): Promise<AdapterProbeResult[]> {
    return Promise.all(this.list().map((adapter) => adapter.probe()));
  }

  snapshots(): AdapterStatusSnapshot[] {
    return this.list().map((adapter) => adapter.status());
  }
}
