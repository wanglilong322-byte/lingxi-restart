import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import type {
  ExecutionMode,
  OrchestratorRunRecord,
  UpdateTaskInput,
} from "./contract.ts";
import {
  createTaskWorktree,
  inspectWorktreeDiff,
  isGitRepository,
  removeTaskWorktree,
} from "./worktree.ts";

export interface StartExternalRunSpec {
  taskId: string;
  adapterId: string;
  adapterName: string;
  repoRoot: string;
  prompt: string;
  executionMode: ExecutionMode;
  timeoutMs?: number;
  buildCommand: (ctx: {
    workDir: string;
    prompt: string;
    executionMode: ExecutionMode;
  }) => { command: string; args: string[]; env?: NodeJS.ProcessEnv };
}

export interface ExternalRunManagerOptions {
  maxHistory?: number;
  defaultTimeoutMs?: number;
  onRunUpdate?: (run: OrchestratorRunRecord) => void;
  onTaskTransition?: (taskId: string, patch: UpdateTaskInput) => void;
}

const MAX_PROGRESS_EVENTS = 20;
const MAX_OUTPUT_EXCERPT = 1600;
const DEFAULT_TIMEOUT_MS = 180_000;
const STRIPPED_ENV_KEYS = [
  "DASHSCOPE_API_KEY",
  "OPENAI_API_KEY",
  "LINGXI_LLM_API_KEY",
  "LINGXI_REALTIME_API_KEY",
  "ELECTRON_RUN_AS_NODE",
];

export function buildSafeChildEnv(
  base: NodeJS.ProcessEnv = process.env,
  extra?: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...base };
  for (const key of STRIPPED_ENV_KEYS) {
    delete clean[key];
  }
  if (extra) {
    Object.assign(clean, extra);
  }
  return clean;
}

/**
 * Extracts concise progress/output text from NDJSON stream-json events
 * emitted by agy --output-format stream-json, codex exec --json, or plain stdout.
 */
export function parseStreamLine(rawLine: string): { text?: string; progress?: string; isResult?: boolean } {
  const line = rawLine.trim();
  if (!line) return {};

  if (!line.startsWith("{")) {
    const compact = line.slice(0, 220);
    return { text: compact, progress: compact };
  }

  try {
    const obj = JSON.parse(line) as Record<string, unknown>;
    const type = typeof obj.type === "string" ? obj.type : "";

    // agy --output-format stream-json: event=result / event=step_update
    if (obj.event === "result" && obj.result && typeof obj.result === "object") {
      const r = obj.result as Record<string, unknown>;
      if (typeof r.response === "string" && r.response.trim()) {
        return { text: r.response.trim(), progress: r.response.trim().slice(0, 140), isResult: true };
      }
      if (typeof r.status === "string") {
        return { progress: `[result:${r.status}]` };
      }
    }
    if (obj.event === "step_update" && obj.step_update && typeof obj.step_update === "object") {
      const su = obj.step_update as Record<string, unknown>;
      if (typeof su.text_delta === "string" && su.text_delta.trim()) {
        return { text: su.text_delta.trim(), progress: su.text_delta.trim().slice(0, 140) };
      }
      if (typeof su.step_type === "string" && typeof su.state === "string") {
        return { progress: `[${su.step_type}:${su.state}]` };
      }
    }

    // agy / Claude-like stream-json: result field
    if (typeof obj.result === "string" && obj.result.trim()) {
      return { text: obj.result.trim(), progress: obj.result.trim().slice(0, 140), isResult: true };
    }

    // codex exec --json: item.text / item.type
    if (obj.item && typeof obj.item === "object") {
      const item = obj.item as Record<string, unknown>;
      if (typeof item.text === "string" && item.text.trim()) {
        return { text: item.text.trim(), progress: item.text.trim().slice(0, 140) };
      }
      if (typeof item.type === "string") {
        return { progress: `[${item.type}]` };
      }
    }

    // assistant / message content array
    if (typeof obj.text === "string" && obj.text.trim()) {
      return { text: obj.text.trim(), progress: obj.text.trim().slice(0, 140) };
    }
    if (typeof obj.delta === "string" && obj.delta.trim()) {
      return { text: obj.delta };
    }
    if (obj.delta && typeof obj.delta === "object") {
      const delta = obj.delta as Record<string, unknown>;
      if (typeof delta.text === "string" && delta.text.length > 0) {
        return { text: delta.text };
      }
    }
    if (obj.message && typeof obj.message === "object") {
      const msg = obj.message as Record<string, unknown>;
      if (Array.isArray(msg.content)) {
        const parts = msg.content
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === "object"))
          .map((p) => (typeof p.text === "string" ? p.text : ""))
          .filter(Boolean);
        if (parts.length > 0) {
          const joined = parts.join("\n").trim();
          return { text: joined, progress: joined.slice(0, 140) };
        }
      }
    }
    if (typeof obj.content === "string" && obj.content.trim()) {
      return { text: obj.content.trim(), progress: obj.content.trim().slice(0, 140) };
    }

    if (type) {
      return { progress: `[${type}]` };
    }
  } catch {
    const compact = line.slice(0, 220);
    return { text: compact, progress: compact };
  }
  return {};
}

function cloneRun(run: OrchestratorRunRecord): OrchestratorRunRecord {
  return {
    ...run,
    progressEvents: [...run.progressEvents],
    changedFiles: [...run.changedFiles],
  };
}

export class ExternalRunManager {
  private readonly maxHistory: number;
  private readonly defaultTimeoutMs: number;
  private readonly onRunUpdate?: ExternalRunManagerOptions["onRunUpdate"];
  private readonly onTaskTransition?: ExternalRunManagerOptions["onTaskTransition"];
  private readonly runs = new Map<string, OrchestratorRunRecord>();
  private readonly runOrder: string[] = [];
  private readonly activeChildren = new Map<string, { runId: string; child: ChildProcess; cancelled: boolean; timer: NodeJS.Timeout }>();
  private readonly repoRoots = new Map<string, string>(); // runId -> repoRoot

  constructor(options: ExternalRunManagerOptions = {}) {
    this.maxHistory = options.maxHistory ?? 30;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.onRunUpdate = options.onRunUpdate;
    this.onTaskTransition = options.onTaskTransition;
  }

  private saveRun(run: OrchestratorRunRecord): void {
    if (!this.runs.has(run.runId)) {
      this.runOrder.push(run.runId);
      while (this.runOrder.length > this.maxHistory) {
        const oldest = this.runOrder.shift();
        if (oldest) {
          this.runs.delete(oldest);
          this.repoRoots.delete(oldest);
        }
      }
    }
    this.runs.set(run.runId, run);
  }

  private emit(run: OrchestratorRunRecord): void {
    this.onRunUpdate?.(cloneRun(run));
  }

  activeTaskIdsForAdapter(adapterId: string): string[] {
    const ids: string[] = [];
    for (const [taskId, entry] of this.activeChildren.entries()) {
      const run = this.runs.get(entry.runId);
      if (run && run.adapterId === adapterId) {
        ids.push(taskId);
      }
    }
    return ids;
  }

  listRuns(taskId?: string): OrchestratorRunRecord[] {
    const list: OrchestratorRunRecord[] = [];
    for (let i = this.runOrder.length - 1; i >= 0; i -= 1) {
      const run = this.runs.get(this.runOrder[i]);
      if (!run) continue;
      if (taskId && run.taskId !== taskId) continue;
      list.push(cloneRun(run));
    }
    return list;
  }

  getRun(runId: string): OrchestratorRunRecord | undefined {
    const run = this.runs.get(runId);
    return run ? cloneRun(run) : undefined;
  }

  async startRun(spec: StartExternalRunSpec): Promise<OrchestratorRunRecord> {
    // Cancel any previous active run for the same task
    if (this.activeChildren.has(spec.taskId)) {
      this.cancelTask(spec.taskId);
    }

    const runId = crypto.randomUUID();
    const startedAtMs = Date.now();
    let workDir = spec.repoRoot;
    let worktreePath: string | undefined;
    let worktreeBranch: string | undefined;
    let baseCommit: string | undefined;

    if (spec.executionMode === "worktree-edit" && (await isGitRepository(spec.repoRoot))) {
      const wt = await createTaskWorktree(spec.repoRoot, spec.taskId);
      workDir = wt.worktreePath;
      worktreePath = wt.worktreePath;
      worktreeBranch = wt.branch;
      baseCommit = wt.baseCommit;
    }

    const run: OrchestratorRunRecord = {
      runId,
      taskId: spec.taskId,
      adapterId: spec.adapterId,
      adapterName: spec.adapterName,
      status: "running",
      executionMode: spec.executionMode,
      startedAt: new Date(startedAtMs).toISOString(),
      ...(worktreePath ? { worktreePath } : {}),
      ...(worktreeBranch ? { worktreeBranch } : {}),
      ...(baseCommit ? { baseCommit } : {}),
      prompt: spec.prompt,
      outputExcerpt: "",
      progressEvents: [worktreeBranch ? `已创建隔离分支 ${worktreeBranch}` : `启动只读执行 (${spec.adapterName})`],
      changedFiles: [],
      diffStat: "",
    };

    this.saveRun(run);
    this.repoRoots.set(runId, spec.repoRoot);
    this.onTaskTransition?.(spec.taskId, {
      status: "running",
      lastRunId: runId,
      ...(worktreeBranch ? { worktreeBranch } : {}),
      summary: `${spec.adapterName} 执行中${worktreeBranch ? ` (${worktreeBranch})` : ""}`,
    });
    this.emit(run);

    const cmdSpec = spec.buildCommand({
      workDir,
      prompt: spec.prompt,
      executionMode: spec.executionMode,
    });
    const timeoutMs = spec.timeoutMs ?? this.defaultTimeoutMs;
    const child = spawn(cmdSpec.command, cmdSpec.args, {
      cwd: workDir,
      env: buildSafeChildEnv(process.env, cmdSpec.env),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      const active = this.activeChildren.get(spec.taskId);
      if (active && active.runId === runId && !active.cancelled) {
        active.cancelled = true;
        run.error = `TIMEOUT_AFTER_${timeoutMs}MS`;
        run.progressEvents = [...run.progressEvents.slice(-(MAX_PROGRESS_EVENTS - 1)), `超时中断 (${timeoutMs}ms)`];
        try {
          child.kill();
        } catch {
          // ignore kill error
        }
      }
    }, timeoutMs);

    const activeEntry = { runId, child, cancelled: false, timer };
    this.activeChildren.set(spec.taskId, activeEntry);

    let lastEmitAt = 0;
    const maybeEmit = (force = false) => {
      const now = Date.now();
      if (force || now - lastEmitAt >= 200) {
        lastEmitAt = now;
        this.emit(run);
      }
    };

    const appendLine = (line: string, isStderr = false) => {
      const parsed = parseStreamLine(line);
      if (parsed.progress) {
        const label = isStderr ? `stderr: ${parsed.progress}` : parsed.progress;
        run.progressEvents = [...run.progressEvents.slice(-(MAX_PROGRESS_EVENTS - 1)), label];
      }
      if (parsed.text) {
        const next = parsed.isResult
          ? parsed.text
          : run.outputExcerpt
            ? `${run.outputExcerpt}\n${parsed.text}`
            : parsed.text;
        run.outputExcerpt = next.slice(-MAX_OUTPUT_EXCERPT);
      }
      maybeEmit(false);
    };

    const wireStream = (stream: NodeJS.ReadableStream | null, isStderr: boolean) => {
      if (!stream) return;
      let buf = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? "";
        for (const l of lines) {
          appendLine(l, isStderr);
        }
      });
      stream.on("end", () => {
        if (buf.trim()) {
          appendLine(buf, isStderr);
        }
      });
    };

    wireStream(child.stdout, false);
    wireStream(child.stderr, true);

    let finalized = false;
    const finalize = async (exitCode: number | null, spawnErr?: Error) => {
      if (finalized) return;
      finalized = true;
      clearTimeout(timer);
      const current = this.activeChildren.get(spec.taskId);
      if (current && current.runId === runId) {
        this.activeChildren.delete(spec.taskId);
      }

      run.finishedAt = new Date().toISOString();
      run.durationMs = Date.now() - startedAtMs;
      run.exitCode = exitCode;
      if (spawnErr) {
        run.error = spawnErr.message;
      }

      if (activeEntry.cancelled && !run.error?.startsWith("TIMEOUT_")) {
        run.status = "cancelled";
        run.progressEvents = [...run.progressEvents.slice(-(MAX_PROGRESS_EVENTS - 1)), "已人工取消"];
        this.onTaskTransition?.(spec.taskId, {
          status: "queued",
          lastRunId: runId,
          summary: `${spec.adapterName} 运行已取消`,
        });
        this.emit(run);
        return;
      }

      if (worktreePath) {
        try {
          const diff = await inspectWorktreeDiff(worktreePath, baseCommit);
          run.changedFiles = diff.changedFiles;
          run.diffStat = diff.diffStat;
        } catch {
          // non-fatal diff inspection error
        }
      }

      if (exitCode === 0 && !spawnErr && !run.error) {
        run.status = "review";
        const fileSummary = run.changedFiles.length > 0 ? `改动 ${run.changedFiles.length} 个文件` : "无文件改动";
        this.onTaskTransition?.(spec.taskId, {
          status: "review",
          lastRunId: runId,
          ...(worktreeBranch ? { worktreeBranch } : {}),
          changedFilesCount: run.changedFiles.length,
          summary: `${spec.adapterName} 完成，待验收（${fileSummary}，${Math.round(run.durationMs / 1000)}s）`,
        });
      } else {
        run.status = "blocked";
        const reason = run.error || `exit=${exitCode ?? "null"}`;
        this.onTaskTransition?.(spec.taskId, {
          status: "blocked",
          lastRunId: runId,
          ...(worktreeBranch ? { worktreeBranch } : {}),
          changedFilesCount: run.changedFiles.length,
          summary: `${spec.adapterName} 阻塞（${reason}）`,
        });
      }
      maybeEmit(true);
    };

    child.once("error", (err) => {
      void finalize(null, err);
    });
    child.once("close", (code) => {
      void finalize(code);
    });

    return cloneRun(run);
  }

  cancelTask(taskId: string): boolean {
    const active = this.activeChildren.get(taskId);
    if (!active) return false;
    active.cancelled = true;
    clearTimeout(active.timer);
    try {
      active.child.kill();
    } catch {
      // ignore
    }
    return true;
  }

  async cleanupRunWorktree(runId: string) {
    const run = this.runs.get(runId);
    const repoRoot = this.repoRoots.get(runId);
    if (!run || !repoRoot || !run.worktreePath) {
      return { ok: false, removedWorktree: false, removedBranch: false, error: "NO_WORKTREE_FOR_RUN" };
    }
    return removeTaskWorktree(repoRoot, run.worktreePath, run.worktreeBranch);
  }

  dispose(): void {
    for (const [taskId, entry] of this.activeChildren.entries()) {
      entry.cancelled = true;
      clearTimeout(entry.timer);
      try {
        entry.child.kill();
      } catch {
        // ignore
      }
      this.activeChildren.delete(taskId);
    }
  }
}
