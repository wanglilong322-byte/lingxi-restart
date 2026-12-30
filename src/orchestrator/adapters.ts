import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ProcessListProbeFn = () => Promise<Set<string>> | Set<string>;

const PROCESS_CACHE_TTL_MS = 1_500;

/**
 * Parses `tasklist /FO CSV /NH` stdout into a lowercased Set of image names.
 */
export function parseTasklistCsv(output: string): Set<string> {
  const names = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("\"")) continue;
    const endQuote = line.indexOf("\"", 1);
    if (endQuote <= 1) continue;
    const imageName = line.slice(1, endQuote).trim().toLowerCase();
    if (imageName) names.add(imageName);
  }
  return names;
}

/**
 * Read-only local process snapshot (Windows `tasklist`, zero network, zero process interference).
 * Gracefully returns an empty set on non-Windows platforms or timeout/error.
 */
export async function listRunningProcessNames(): Promise<Set<string>> {
  if (process.platform !== "win32") {
    return new Set();
  }
  try {
    const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], {
      timeout: 2_500,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return parseTasklistCsv(String(stdout ?? ""));
  } catch {
    return new Set();
  }
}

function findMatchingProcesses(running: Set<string>, candidates: readonly string[]): string[] {
  const matched: string[] = [];
  for (const name of candidates) {
    if (running.has(name.toLowerCase())) {
      matched.push(name);
    }
  }
  return matched;
}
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
  ExecutionMode,
} from "./contract.ts";
import type { ExternalRunManager } from "./runner.ts";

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

export interface LiveCliAdapterConfig {
  id: string;
  name: string;
  repoRoot: string;
  runManager: ExternalRunManager;
  resolveBinary: () => string | null;
  probeProcesses?: () => Promise<string[]> | string[];
  buildCommand: (
    binPath: string,
    ctx: { workDir: string; prompt: string; executionMode: ExecutionMode },
  ) => { command: string; args: string[]; env?: NodeJS.ProcessEnv };
  targetBoundary: string;
  fallbackProbeDetail: string;
  timeoutMs?: number;
}

/**
 * Live CLI adapter with mandatory preview-and-confirm safety gate:
 * - Direct adapter.dispatch() always refuses unconfirmed calls.
 * - prepareDispatch() generates a full plaintext prompt with strict workspace boundaries.
 * - confirmDispatch(draft, true) launches the CLI inside an isolated git worktree (or read-only mode).
 * - Automatically falls back to dry-run read-only status when the CLI binary is absent.
 */
export class LiveCliAdapter implements AgentAdapter {
  readonly id: string;
  readonly name: string;
  private readonly repoRoot: string;
  private readonly runManager: ExternalRunManager;
  private readonly resolveBinary: LiveCliAdapterConfig["resolveBinary"];
  private readonly probeProcesses?: LiveCliAdapterConfig["probeProcesses"];
  private readonly buildCommand: LiveCliAdapterConfig["buildCommand"];
  private readonly targetBoundary: string;
  private readonly fallbackProbeDetail: string;
  private readonly timeoutMs?: number;
  private binaryPath: string | null = null;
  private health: AdapterHealth = "standby";
  private summary = "未探测";
  private detail = "Not probed yet";
  private lastProbeAt: string | null = null;

  constructor(config: LiveCliAdapterConfig) {
    this.id = config.id;
    this.name = config.name;
    this.repoRoot = config.repoRoot;
    this.runManager = config.runManager;
    this.resolveBinary = config.resolveBinary;
    this.probeProcesses = config.probeProcesses;
    this.buildCommand = config.buildCommand;
    this.targetBoundary = config.targetBoundary;
    this.fallbackProbeDetail = config.fallbackProbeDetail;
    this.timeoutMs = config.timeoutMs;
  }

  private getChannelInfo(): {
    live: boolean;
    channelStatus: AdapterDispatchChannelStatus;
    channelLabel: string;
    dispatchPolicy: string;
  } {
    const live = Boolean(this.binaryPath);
    if (live) {
      return {
        live: true,
        channelStatus: "live-authorized",
        channelLabel: `实连通道（${path.basename(this.binaryPath!)} · 需原文预览人工确认）`,
        dispatchPolicy: "实连通道（需原文预览人工确认）",
      };
    }
    return {
      live: false,
      channelStatus: "dry-run-unauthorized",
      channelLabel: `dry-run / 待授权（未检出 ${this.name} CLI）`,
      dispatchPolicy: DEFAULT_DISPATCH_POLICY,
    };
  }

  async probe(): Promise<AdapterProbeResult> {
    const probedAt = new Date().toISOString();
    try {
      this.binaryPath = this.resolveBinary();
      let runningProcs: string[] = [];
      if (this.probeProcesses) {
        try {
          runningProcs = await this.probeProcesses();
        } catch {
          runningProcs = [];
        }
      }
      const procSuffix = runningProcs.length > 0 ? `；运行中进程：${runningProcs.join(" / ")}` : "";
      if (this.binaryPath) {
        this.health = "ready";
        this.summary = runningProcs.length > 0 ? "CLI 与桌面端就绪（预览确认后真执行）" : "CLI 就绪（预览确认后真执行）";
        this.detail = `已检出 ${path.basename(this.binaryPath)}${procSuffix}（仅人工预览确认后启动，默认隔离 worktree）`;
      } else if (runningProcs.length > 0) {
        this.health = "standby";
        this.summary = "桌面端运行中（待配 CLI）";
        this.detail = `已检出运行中进程：${runningProcs.join(" / ")}；${this.fallbackProbeDetail}`;
      } else {
        this.health = "standby";
        this.summary = "待命（未检出 CLI / 进程）";
        this.detail = this.fallbackProbeDetail;
      }
    } catch (err) {
      this.binaryPath = null;
      this.health = "unavailable";
      this.summary = "探测异常（降级只读）";
      this.detail = err instanceof Error ? err.message : String(err);
    }
    this.lastProbeAt = probedAt;
    const live = Boolean(this.binaryPath);
    return {
      id: this.id,
      name: this.name,
      health: this.health,
      readOnly: !live,
      mode: live ? "active" : "probe-only",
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
      readOnly: !this.binaryPath,
      adapterId: this.id,
      taskId: req.taskId,
      message: `${this.name} dispatch requires preview + explicit human confirmation (direct unconfirmed dispatch is blocked).`,
      timestamp: new Date().toISOString(),
    };
  }

  async prepareDispatch(req: AdapterDispatchDraftRequest): Promise<AdapterDispatchDraft> {
    const now = Date.now();
    const title = String(req.title ?? "").trim();
    const projectId = String(req.projectId ?? "").trim() || "default";
    const summary = String(req.summary ?? "").trim();
    const note = String(req.note ?? "").trim();
    const executionMode: ExecutionMode = req.executionMode === "read-only" ? "read-only" : "worktree-edit";
    const info = this.getChannelInfo();
    const modeLabel = executionMode === "read-only" ? "只读分析模式（不改文件）" : "隔离 git worktree 模式（仅改独立分支）";

    const payloadText = [
      info.live ? `[派单任务 · ${this.name} 实连]` : "[派单草案 · dry-run / 待授权]",
      `任务卡片: ${req.taskId}`,
      `关联项目: ${projectId}`,
      `执行模式: ${modeLabel}`,
      `任务标题: ${title}`,
      `任务摘要: ${summary || "(无)"}`,
      `补充说明: ${note || "(无)"}`,
      "---",
      "严格执行边界（必须遵守）:",
      this.targetBoundary,
      "完成后请简洁汇报：做了什么、改动了哪些文件、运行了什么验证。",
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
      executionMode,
      channelStatus: info.channelStatus,
      channelLabel: info.channelLabel,
      readOnly: !info.live,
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
    const info = this.getChannelInfo();
    if (!confirmed) {
      return {
        ok: true,
        executed: false,
        dryRun: !info.live,
        confirmed: false,
        readOnly: !info.live,
        channelStatus: info.channelStatus,
        channelLabel: info.channelLabel,
        adapterId: this.id,
        taskId: draft.taskId,
        draftId: draft.draftId,
        targetBoundary: draft.targetBoundary,
        payloadText: draft.payloadText,
        message: "已取消派单：未启动任何外部助手。",
        timestamp,
      };
    }

    if (!this.binaryPath) {
      return {
        ok: true,
        executed: false,
        dryRun: true,
        confirmed: true,
        readOnly: true,
        channelStatus: "dry-run-unauthorized",
        channelLabel: info.channelLabel,
        adapterId: this.id,
        taskId: draft.taskId,
        draftId: draft.draftId,
        targetBoundary: draft.targetBoundary,
        payloadText: draft.payloadText,
        message: `已完成 dry-run 确认记录（本机未检出 ${this.name} CLI，未实际启动）。`,
        timestamp,
      };
    }

    const binPath = this.binaryPath;
    const executionMode: ExecutionMode = draft.executionMode === "read-only" ? "read-only" : "worktree-edit";
    const run = await this.runManager.startRun({
      taskId: draft.taskId,
      adapterId: this.id,
      adapterName: this.name,
      repoRoot: this.repoRoot,
      prompt: draft.payloadText,
      executionMode,
      ...(this.timeoutMs ? { timeoutMs: this.timeoutMs } : {}),
      buildCommand: (ctx) => this.buildCommand(binPath, ctx),
    });

    return {
      ok: true,
      executed: true,
      dryRun: false,
      confirmed: true,
      readOnly: false,
      channelStatus: "live-authorized",
      channelLabel: info.channelLabel,
      adapterId: this.id,
      taskId: draft.taskId,
      draftId: draft.draftId,
      targetBoundary: draft.targetBoundary,
      payloadText: draft.payloadText,
      runId: run.runId,
      ...(run.worktreePath ? { worktreePath: run.worktreePath } : {}),
      ...(run.worktreeBranch ? { worktreeBranch: run.worktreeBranch } : {}),
      message: `已启动 ${this.name} 异步执行${run.worktreeBranch ? `（隔离分支 ${run.worktreeBranch}）` : "（只读模式）"}，完成后自动进入「待验收」。`,
      timestamp,
    };
  }

  async cancel(taskId: string): Promise<AdapterCancelResult> {
    const cancelled = this.runManager.cancelTask(taskId);
    return {
      ok: true,
      adapterId: this.id,
      taskId,
      cancelled,
      message: cancelled ? `已取消 ${this.name} 执行。` : `当前没有运行中的 ${this.name} 任务。`,
      timestamp: new Date().toISOString(),
    };
  }

  status(): AdapterStatusSnapshot {
    const info = this.getChannelInfo();
    return {
      id: this.id,
      name: this.name,
      health: this.health,
      readOnly: !info.live,
      channelStatus: info.channelStatus,
      dispatchPolicy: info.dispatchPolicy,
      activeTaskIds: this.runManager.activeTaskIdsForAdapter(this.id),
      lastProbeAt: this.lastProbeAt,
      lastProbedAt: this.lastProbeAt,
      summary: this.summary,
      detail: this.detail,
    };
  }
}

export interface DefaultAdaptersOptions {
  repoRoot?: string;
  runManager?: ExternalRunManager;
  enableLive?: boolean;
  /** Optional injectable process-list probe for deterministic unit testing. */
  processProbeFn?: ProcessListProbeFn;
}

const CODEX_PROCESS_NAMES = ["ChatGPT.exe", "codex.exe"] as const;
const AGY_PROCESS_NAMES = ["Antigravity.exe", "agy.exe"] as const;
const DSH_PROCESS_NAMES = ["dsh.exe", "deepseek-harness.exe"] as const;

export function createDefaultAdapters(
  env: NodeJS.ProcessEnv = process.env,
  options: DefaultAdaptersOptions = {},
): AgentAdapter[] {
  const enableLive = Boolean(options.enableLive && options.runManager && options.repoRoot);
  const processProbeFn: ProcessListProbeFn = options.processProbeFn ?? listRunningProcessNames;

  let cachedProcs: { at: number; names: Set<string> } | null = null;
  let inflightProcs: Promise<Set<string>> | null = null;

  const getRunningProcesses = async (): Promise<Set<string>> => {
    const now = Date.now();
    if (cachedProcs && now - cachedProcs.at < PROCESS_CACHE_TTL_MS) {
      return cachedProcs.names;
    }
    if (!inflightProcs) {
      inflightProcs = (async () => {
        try {
          const result = await processProbeFn();
          const normalized = new Set([...result].map((s) => String(s).trim().toLowerCase()).filter(Boolean));
          cachedProcs = { at: Date.now(), names: normalized };
          return normalized;
        } catch {
          return new Set<string>();
        } finally {
          inflightProcs = null;
        }
      })();
    }
    return inflightProcs;
  };

  const resolveCodexBin = (): string | null => {
    const configured = env.CODEX_BIN?.trim();
    if (configured && existsSync(configured)) return configured;
    return findBinaryOnPath(["codex"], env);
  };

  const resolveAgyBin = (): string | null => {
    const configured = env.ANTIGRAVITY_CLI?.trim();
    if (configured && existsSync(configured)) return configured;
    return findBinaryOnPath(["agy"], env);
  };

  const resolveDshBin = (): string | null => {
    const configured = env.DSH_BIN?.trim();
    if (configured && existsSync(configured)) return configured;
    return findBinaryOnPath(["dsh"], env);
  };

  const codexBoundary =
    "仅限当前独立工作区（或分配的 .worktrees/ 隔离分支）内操作；严禁触碰任何外部历史仓库、赛马目录、日常安装版数据目录与真实密钥/声纹；严禁自动 git push。";
  const agyBoundary =
    "仅限当前独立工作区（或分配的 .worktrees/ 隔离分支）内操作；严禁干扰其他正在运行的 Antigravity 会话；严禁触碰任何外部历史仓库、赛马目录、日常安装版数据目录与真实密钥/声纹；严禁自动 git push。";

  const codex: AgentAdapter = enableLive
    ? new LiveCliAdapter({
        id: "codex",
        name: "Codex",
        repoRoot: options.repoRoot!,
        runManager: options.runManager!,
        resolveBinary: resolveCodexBin,
        probeProcesses: async () => findMatchingProcesses(await getRunningProcesses(), CODEX_PROCESS_NAMES),
        targetBoundary: codexBoundary,
        fallbackProbeDetail: "只读探测：PATH 未检出 codex CLI（配置 CODEX_BIN 后可自动升级实连）",
        buildCommand: (binPath, ctx) => ({
          command: binPath,
          args: [
            "exec",
            "--json",
            ...(ctx.executionMode === "read-only" ? ["--sandbox", "read-only"] : []),
            "-C",
            ctx.workDir,
            ctx.prompt,
          ],
        }),
      })
    : new ReadOnlyProbeAdapter({
        id: "codex",
        name: "Codex",
        channelLabel: "dry-run / 待授权（未接入真实 Codex 通道）",
        targetBoundary:
          "目标：Codex 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），严禁后台自动向真实 Codex 线程或 CLI 发消息，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。",
        async probeFn() {
          const configured = env.CODEX_BIN?.trim();
          const binPath = configured && existsSync(configured) ? configured : findBinaryOnPath(["codex"], env);
          const running = findMatchingProcesses(await getRunningProcesses(), CODEX_PROCESS_NAMES);
          const procLabel = running.join(" / ");
          if (binPath && running.length > 0) {
            return {
              health: "ready",
              summary: "CLI 与桌面端就绪（只读）",
              detail: `只读探测：已检出 ${path.basename(binPath)}；运行中进程：${procLabel}（不主动派单）`,
            };
          }
          if (binPath) {
            const source = configured && configured === binPath ? "CODEX_BIN" : "PATH";
            return {
              health: "ready",
              summary: "CLI 就绪（只读）",
              detail: `只读探测：${source} 已检出 ${path.basename(binPath)}（未检出运行中桌面端进程，不主动派单）`,
            };
          }
          if (running.length > 0) {
            return {
              health: "ready",
              summary: "桌面端运行中（只读）",
              detail: `只读探测：检测到运行中进程 ${procLabel}（未检出 codex CLI，不主动派单）`,
            };
          }
          return {
            health: "standby",
            summary: "待命（未检出 CLI / 进程）",
            detail: "只读探测：PATH 未检出 codex CLI，且未检出 ChatGPT.exe / codex.exe",
          };
        },
      });

  const antigravity: AgentAdapter = enableLive
    ? new LiveCliAdapter({
        id: "antigravity",
        name: "Antigravity",
        repoRoot: options.repoRoot!,
        runManager: options.runManager!,
        resolveBinary: resolveAgyBin,
        probeProcesses: async () => findMatchingProcesses(await getRunningProcesses(), AGY_PROCESS_NAMES),
        targetBoundary: agyBoundary,
        fallbackProbeDetail: "只读探测：PATH 未检出 agy CLI",
        buildCommand: (binPath, ctx) => ({
          command: binPath,
          args: [
            "--output-format",
            "stream-json",
            "--mode",
            ctx.executionMode === "read-only" ? "plan" : "accept-edits",
            ...(ctx.executionMode === "read-only" ? [] : ["--disable-slash-commands"]),
            "--print-timeout",
            "180s",
            "--add-dir",
            ctx.workDir,
            "-p",
            ctx.prompt,
          ],
        }),
      })
    : new ReadOnlyProbeAdapter({
        id: "antigravity",
        name: "Antigravity",
        channelLabel: "dry-run / 待授权（未接入真实 Antigravity 通道）",
        targetBoundary:
          "目标：Antigravity 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），严禁后台自动向其他 Antigravity 线程发消息，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。",
        async probeFn() {
          const configured = env.ANTIGRAVITY_CLI?.trim();
          const binPath = configured && existsSync(configured) ? configured : findBinaryOnPath(["agy"], env);
          const running = findMatchingProcesses(await getRunningProcesses(), AGY_PROCESS_NAMES);
          const hasAgentEnv = Boolean(env.ANTIGRAVITY_AGENT?.trim());
          const procLabel = running.join(" / ");
          if (binPath && running.length > 0) {
            return {
              health: "ready",
              summary: "CLI 与桌面端就绪（只读）",
              detail: `只读探测：已检出 ${path.basename(binPath)}；运行中进程：${procLabel}（不干扰在线会话）`,
            };
          }
          if (binPath) {
            const source = configured && configured === binPath ? "ANTIGRAVITY_CLI" : "PATH";
            return {
              health: "ready",
              summary: "CLI 就绪（只读）",
              detail: `只读探测：${source} 已检出 ${path.basename(binPath)}（不干扰在线会话）`,
            };
          }
          if (running.length > 0) {
            return {
              health: "ready",
              summary: "桌面端运行中（只读）",
              detail: `只读探测：检测到运行中进程 ${procLabel}${hasAgentEnv ? " 及 ANTIGRAVITY_AGENT" : ""}（被动只读，不干扰在线会话）`,
            };
          }
          if (hasAgentEnv) {
            return {
              health: "ready",
              summary: "在线环境可见（只读）",
              detail: "只读探测：检测到当前 Antigravity 环境（被动只读，不干扰在线会话）",
            };
          }
          return {
            health: "standby",
            summary: "被动待命（只读）",
            detail: "只读探测：未检出 agy CLI 或 Antigravity.exe 进程（不干扰在线会话）",
          };
        },
      });

  const dsh = new ReadOnlyProbeAdapter({
    id: "dsh",
    name: "DSH",
    channelLabel: "dry-run / 待授权（未接入真实 DSH 通道）",
    targetBoundary:
      "目标：DSH 适配器 · 仅限当前独立工作区 F:\\新灵犀-新起跑\\ · 当前未接入真实通道（dry-run / 待授权），仅本地演练记录，不主动外联或拉起子进程，严禁触碰老仓、老赛马、日常安装版与真实密钥/声纹。",
    async probeFn() {
      const binPath = resolveDshBin();
      const endpoint = env.DSH_ENDPOINT?.trim();
      const running = findMatchingProcesses(await getRunningProcesses(), DSH_PROCESS_NAMES);
      const procLabel = running.join(" / ");
      const hints: string[] = [];
      if (binPath) {
        const source = env.DSH_BIN?.trim() === binPath ? "DSH_BIN" : "PATH";
        hints.push(`${source} 已检出 ${path.basename(binPath)}`);
      }
      if (endpoint) {
        hints.push("已配置 DSH_ENDPOINT");
      }
      if (running.length > 0) {
        hints.push(`运行中进程：${procLabel}`);
      }
      if (hints.length > 0) {
        let summary = "环境已检出（只读）";
        if (binPath && running.length > 0) summary = "CLI 与进程就绪（只读）";
        else if (binPath) summary = "CLI 就绪（只读）";
        else if (endpoint) summary = "端点已配置（只读）";
        else summary = "本地进程运行中（只读）";
        return {
          health: "ready",
          summary,
          detail: `只读探测：${hints.join("；")}（不主动外联或派单）`,
        };
      }
      return {
        health: "standby",
        summary: "待命（未配置）",
        detail: "只读探测：未配置 DSH_BIN / DSH_ENDPOINT，且未检出本地进程",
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
