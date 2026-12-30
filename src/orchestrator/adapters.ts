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
  summary?: string;
  detail: string;
}

function defaultSummary(health: AdapterHealth): string {
  if (health === "ready") return "只读就绪";
  if (health === "unavailable") return "只读不可用";
  return "只读待命";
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
  private summary = "未探测（只读）";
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
      this.summary = outcome.summary ?? defaultSummary(outcome.health);
      this.detail = outcome.detail;
    } catch (err) {
      this.health = "unavailable";
      this.summary = "探测异常（只读降级）";
      this.detail = err instanceof Error ? err.message : String(err);
    }
    this.lastProbeAt = probedAt;
    return {
      id: this.id,
      name: this.name,
      health: this.health,
      readOnly: true,
      mode: "probe-only",
      summary: this.summary,
      detail: this.detail,
      probedAt,
      lastProbedAt: probedAt,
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
      lastProbedAt: this.lastProbeAt,
      summary: this.summary,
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
        return {
          health: "ready",
          summary: "CLI 就绪（只读）",
          detail: `只读探测：已检出 CODEX_BIN（${path.basename(configured)}，不主动派单）`,
        };
      }
      const found = findBinaryOnPath(["codex"], env);
      if (found) {
        return {
          health: "ready",
          summary: "CLI 就绪（只读）",
          detail: `只读探测：PATH 已检出 ${path.basename(found)}（不主动派单）`,
        };
      }
      return {
        health: "standby",
        summary: "待命（未检出 CLI）",
        detail: "只读探测：PATH 未检出 codex CLI",
      };
    },
  });

  const antigravity = new ReadOnlyProbeAdapter({
    id: "antigravity",
    name: "Antigravity",
    probeFn() {
      const configured = env.ANTIGRAVITY_CLI?.trim();
      if (configured && existsSync(configured)) {
        return {
          health: "ready",
          summary: "CLI 就绪（只读）",
          detail: `只读探测：已检出 ANTIGRAVITY_CLI（${path.basename(configured)}，不干扰在线会话）`,
        };
      }
      const found = findBinaryOnPath(["agy"], env);
      if (found) {
        return {
          health: "ready",
          summary: "CLI 就绪（只读）",
          detail: `只读探测：PATH 已检出 ${path.basename(found)}（不干扰在线会话）`,
        };
      }
      if (env.ANTIGRAVITY_AGENT?.trim()) {
        return {
          health: "ready",
          summary: "在线环境可见（只读）",
          detail: "只读探测：检测到当前 Antigravity 环境（被动只读，不干扰在线会话）",
        };
      }
      return {
        health: "standby",
        summary: "被动待命（只读）",
        detail: "只读探测：被动待命（不干扰在线会话）",
      };
    },
  });

  const dsh = new ReadOnlyProbeAdapter({
    id: "dsh",
    name: "DSH",
    probeFn() {
      const bin = env.DSH_BIN?.trim();
      if (bin && existsSync(bin)) {
        return {
          health: "ready",
          summary: "CLI 就绪（只读）",
          detail: `只读探测：已检出 DSH_BIN（${path.basename(bin)}，不主动派单）`,
        };
      }
      const endpoint = env.DSH_ENDPOINT?.trim();
      if (endpoint) {
        return {
          health: "ready",
          summary: "端点已配置（只读）",
          detail: "只读探测：已配置 DSH_ENDPOINT（仅状态记录，不主动外联）",
        };
      }
      return {
        health: "standby",
        summary: "待命（未配置）",
        detail: "只读探测：未配置 DSH_BIN / DSH_ENDPOINT",
      };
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
