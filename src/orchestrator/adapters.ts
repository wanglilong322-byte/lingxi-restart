import crypto from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import type {
  AdapterCancelResult,
  AdapterDispatchChannelStatus,
  AdapterDispatchConfirmResult,
  AdapterDispatchDraft,
  AdapterDispatchDraftRequest,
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
  targetBoundary?: string;
  channelLabel?: string;
}

const DEFAULT_CHANNEL_LABEL = "dry-run / 待授权（未接入真实通道）";
const DEFAULT_DISPATCH_POLICY = "dry-run / 待授权（需原文预览确认）";
const DEFAULT_DRAFT_TTL_MS = 300_000;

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
  private readonly channelStatus: AdapterDispatchChannelStatus = "dry-run-unauthorized";
  private readonly channelLabel: string;
  private readonly targetBoundary: string;
  private health: AdapterHealth = "standby";
  private summary = "未探测（只读）";
  private detail = "Not probed yet (read-only mode)";
  private lastProbeAt: string | null = null;

  constructor(config: ReadOnlyProbeAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.probeFn = config.probeFn;
    this.channelLabel = config.channelLabel?.trim() || DEFAULT_CHANNEL_LABEL;
    this.targetBoundary =
      config.targetBoundary?.trim() ||
      `目标：${config.name} 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），严禁后台自动向真实外部线程发消息，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。`;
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
      message: `${this.name} adapter defaults to read-only probe mode (dry-run / 待授权); card recorded without touching live sessions.`,
      timestamp: new Date().toISOString(),
    };
  }

  async prepareDispatch(req: AdapterDispatchDraftRequest): Promise<AdapterDispatchDraft> {
    const now = Date.now();
    const title = String(req.title ?? "").trim();
    const projectId = String(req.projectId ?? "").trim() || "default";
    const summary = String(req.summary ?? "").trim();
    const note = String(req.note ?? "").trim();
    const payloadText = [
      "[派单草案 · dry-run / 待授权]",
      `目标适配器: ${this.name} (${this.id})`,
      `通道状态: ${this.channelLabel}`,
      `任务卡片: ${req.taskId}`,
      `关联项目: ${projectId}`,
      `任务标题: ${title}`,
      `任务摘要: ${summary || "(无)"}`,
      `补充说明: ${note || "(无)"}`,
      "---",
      "目标与安全边界:",
      this.targetBoundary,
    ].join("\n");

    return {
      draftId: crypto.randomUUID(),
      adapterId: this.id,
      adapterName: this.name,
      taskId: req.taskId,
      projectId,
      title,
      summary,
      note,
      channelStatus: this.channelStatus,
      channelLabel: this.channelLabel,
      readOnly: true,
      requiresConfirmation: true,
      targetBoundary: this.targetBoundary,
      payloadText,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + DEFAULT_DRAFT_TTL_MS).toISOString(),
    };
  }

  async confirmDispatch(
    draft: AdapterDispatchDraft,
    confirmed: boolean,
  ): Promise<AdapterDispatchConfirmResult> {
    const timestamp = new Date().toISOString();
    if (!confirmed) {
      return {
        ok: true,
        executed: false,
        dryRun: true,
        confirmed: false,
        readOnly: true,
        channelStatus: this.channelStatus,
        channelLabel: this.channelLabel,
        adapterId: this.id,
        taskId: draft.taskId,
        draftId: draft.draftId,
        targetBoundary: draft.targetBoundary,
        payloadText: draft.payloadText,
        message: "已取消派单：未触发任何外发操作。",
        timestamp,
      };
    }
    return {
      ok: true,
      executed: false,
      dryRun: true,
      confirmed: true,
      readOnly: true,
      channelStatus: this.channelStatus,
      channelLabel: this.channelLabel,
      adapterId: this.id,
      taskId: draft.taskId,
      draftId: draft.draftId,
      targetBoundary: draft.targetBoundary,
      payloadText: draft.payloadText,
      message: "已完成 dry-run / 待授权 确认记录（未接入真实通道，未向真实外部线程发消息）。",
      timestamp,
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
      channelStatus: this.channelStatus,
      dispatchPolicy: DEFAULT_DISPATCH_POLICY,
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
    channelLabel: "dry-run / 待授权（未接入真实 Codex 通道）",
    targetBoundary:
      "目标：Codex 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），严禁后台自动向真实 Codex 线程或 CLI 发消息，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。",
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
    channelLabel: "dry-run / 待授权（未接入真实 Antigravity 通道）",
    targetBoundary:
      "目标：Antigravity 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），严禁后台自动向其他 Antigravity 线程发消息，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。",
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
    channelLabel: "dry-run / 待授权（未接入真实 DSH 通道）",
    targetBoundary:
      "目标：DSH 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），仅本地演练记录，不主动外联或拉起子进程，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。",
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
