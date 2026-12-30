import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export interface WorktreeInfo {
  worktreePath: string;
  branch: string;
  baseCommit: string;
}

export interface WorktreeDiffReport {
  changedFiles: string[];
  diffStat: string;
  hasChanges: boolean;
}

export interface WorktreeRemoveResult {
  ok: boolean;
  removedWorktree: boolean;
  removedBranch: boolean;
  error?: string;
}

function execGit(
  cwd: string,
  args: string[],
  timeoutMs = 20_000,
): Promise<{ ok: boolean; stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-c", "core.quotepath=false", ...args],
      {
        cwd,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        encoding: "utf8",
      },
      (err, stdout, stderr) => {
        const out = typeof stdout === "string" ? stdout : String(stdout ?? "");
        const errText = typeof stderr === "string" ? stderr : String(stderr ?? "");
        if (err) {
          const code = (err as { code?: unknown }).code;
          resolve({
            ok: false,
            stdout: out,
            stderr: errText || err.message,
            exitCode: typeof code === "number" ? code : null,
          });
          return;
        }
        resolve({ ok: true, stdout: out, stderr: errText, exitCode: 0 });
      },
    );
  });
}

function isStrictlyInside(parentDir: string, candidatePath: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export async function isGitRepository(repoRoot: string): Promise<boolean> {
  if (!repoRoot || !existsSync(repoRoot)) return false;
  const res = await execGit(repoRoot, ["rev-parse", "--is-inside-work-tree"], 5_000);
  return res.ok && res.stdout.trim() === "true";
}

export async function createTaskWorktree(
  repoRoot: string,
  taskId: string,
): Promise<WorktreeInfo> {
  const worktreesRoot = path.join(repoRoot, ".worktrees");
  mkdirSync(worktreesRoot, { recursive: true });

  const shortId = taskId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "task";
  let suffix = shortId;
  let worktreePath = path.join(worktreesRoot, `task-${suffix}`);
  let branch = `lx/task-${suffix}`;

  if (existsSync(worktreePath)) {
    const uniq = `${shortId}-${Date.now().toString(36).slice(-4)}`;
    suffix = uniq;
    worktreePath = path.join(worktreesRoot, `task-${suffix}`);
    branch = `lx/task-${suffix}`;
  }

  const branchCheck = await execGit(repoRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], 5_000);
  if (branchCheck.ok) {
    const uniq = `${suffix}-${Math.random().toString(36).slice(2, 6)}`;
    worktreePath = path.join(worktreesRoot, `task-${uniq}`);
    branch = `lx/task-${uniq}`;
  }

  const headRes = await execGit(repoRoot, ["rev-parse", "--short", "HEAD"], 5_000);
  const baseCommit = headRes.ok ? headRes.stdout.trim() : "HEAD";

  const addRes = await execGit(repoRoot, ["worktree", "add", "-b", branch, worktreePath, "HEAD"], 30_000);
  if (!addRes.ok) {
    throw new Error(`GIT_WORKTREE_ADD_FAILED: ${addRes.stderr.trim() || addRes.stdout.trim()}`);
  }

  return { worktreePath, branch, baseCommit };
}

export async function inspectWorktreeDiff(
  worktreePath: string,
  baseCommit?: string,
): Promise<WorktreeDiffReport> {
  if (!worktreePath || !existsSync(worktreePath)) {
    return { changedFiles: [], diffStat: "", hasChanges: false };
  }

  const statusRes = await execGit(worktreePath, ["status", "--porcelain"], 10_000);
  const statusLines = statusRes.ok
    ? statusRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter((l) => l.length > 3)
    : [];

  const fileSet = new Set<string>();
  for (const line of statusLines) {
    const filePart = line.slice(3).trim();
    if (filePart) fileSet.add(filePart);
  }

  // Also capture files committed inside the worktree relative to baseCommit
  if (baseCommit && /^[0-9a-f]{4,40}$/i.test(baseCommit)) {
    const nameOnly = await execGit(worktreePath, ["diff", "--name-only", `${baseCommit}..HEAD`], 10_000);
    if (nameOnly.ok) {
      for (const line of nameOnly.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) fileSet.add(trimmed);
      }
    }
  }

  const changedFiles = [...fileSet].slice(0, 50);

  let diffStat = "";
  const wtDiff = await execGit(worktreePath, ["diff", "--stat"], 10_000);
  if (wtDiff.ok && wtDiff.stdout.trim()) {
    diffStat = wtDiff.stdout.trim();
  } else if (baseCommit && /^[0-9a-f]{4,40}$/i.test(baseCommit)) {
    const committedDiff = await execGit(worktreePath, ["diff", "--stat", `${baseCommit}..HEAD`], 10_000);
    if (committedDiff.ok) {
      diffStat = committedDiff.stdout.trim();
    }
  }

  if (!diffStat && changedFiles.length > 0) {
    diffStat = `${changedFiles.length} file(s) changed: ${changedFiles.slice(0, 5).join(", ")}`;
  }

  return {
    changedFiles,
    diffStat: diffStat.slice(0, 1200),
    hasChanges: changedFiles.length > 0,
  };
}

export async function removeTaskWorktree(
  repoRoot: string,
  worktreePath: string,
  branch?: string,
): Promise<WorktreeRemoveResult> {
  const worktreesRoot = path.join(repoRoot, ".worktrees");
  if (!isStrictlyInside(worktreesRoot, worktreePath)) {
    return {
      ok: false,
      removedWorktree: false,
      removedBranch: false,
      error: "PATH_OUTSIDE_WORKTREES_ROOT",
    };
  }

  let removedWorktree = false;
  let removedBranch = false;
  let error: string | undefined;

  if (existsSync(worktreePath)) {
    const rmRes = await execGit(repoRoot, ["worktree", "remove", "--force", worktreePath], 20_000);
    if (rmRes.ok) {
      removedWorktree = true;
    } else {
      error = rmRes.stderr.trim() || rmRes.stdout.trim() || "WORKTREE_REMOVE_FAILED";
    }
  }

  if (branch && branch.startsWith("lx/task-")) {
    const brRes = await execGit(repoRoot, ["branch", "-D", branch], 10_000);
    if (brRes.ok) {
      removedBranch = true;
    } else if (!error && brRes.stderr.trim()) {
      error = brRes.stderr.trim();
    }
  }

  await execGit(repoRoot, ["worktree", "prune"], 10_000);

  return {
    ok: !error,
    removedWorktree,
    removedBranch,
    ...(error ? { error } : {}),
  };
}
