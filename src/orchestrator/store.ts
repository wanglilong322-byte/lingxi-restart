import crypto from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  TASK_STATUSES,
  canTransitionTaskStatus,
  isBoardTaskStatus,
  type BoardTask,
  type BoardTaskStatus,
  type CreateTaskInput,
  type UpdateTaskInput,
} from "./contract.ts";

export const DEFAULT_BOARD_STORE_PATH = "F:\\新灵犀-新起跑\\data\\board.json";

export type BoardChangeAction = "created" | "updated" | "deleted";

export interface BoardChangeEvent {
  action: BoardChangeAction;
  taskId: string;
  task?: BoardTask;
  tasks: BoardTask[];
}

export interface KanbanBoardStoreOptions {
  storePath?: string;
  onChange?: (event: BoardChangeEvent) => void;
}

export interface BoardTaskFilter {
  status?: BoardTaskStatus;
  projectId?: string;
  assignee?: string;
}

interface PersistedBoardFile {
  version: 1;
  updatedAt: string;
  tasks: BoardTask[];
}

const KNOWN_ASSIGNEES = new Set(["lingxi", "codex", "antigravity", "dsh"]);

export function normalizeAssignee(raw: unknown): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return "unassigned";
  const lowered = trimmed.toLowerCase();
  return KNOWN_ASSIGNEES.has(lowered) ? lowered : trimmed;
}

function cloneTask(task: BoardTask): BoardTask {
  return { ...task };
}

function sanitizeLoadedTask(raw: unknown): BoardTask | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!id || !title) {
    return null;
  }
  const status: BoardTaskStatus = isBoardTaskStatus(obj.status) ? obj.status : "queued";
  const task: BoardTask = {
    id,
    title,
    projectId: typeof obj.projectId === "string" && obj.projectId.trim() ? obj.projectId.trim() : "default",
    assignee: normalizeAssignee(obj.assignee),
    status,
    summary: typeof obj.summary === "string" ? obj.summary : "",
    updatedAt: typeof obj.updatedAt === "string" && obj.updatedAt.trim() ? obj.updatedAt : new Date(0).toISOString(),
  };
  if (typeof obj.lastRunId === "string" && obj.lastRunId.trim()) {
    task.lastRunId = obj.lastRunId.trim();
  }
  if (typeof obj.worktreeBranch === "string" && obj.worktreeBranch.trim()) {
    task.worktreeBranch = obj.worktreeBranch.trim();
  }
  if (typeof obj.changedFilesCount === "number" && Number.isFinite(obj.changedFilesCount)) {
    task.changedFilesCount = Math.max(0, Math.floor(obj.changedFilesCount));
  }
  return task;
}

/**
 * Lightweight JSON-backed Kanban board store (data/board.json).
 */
export class KanbanBoardStore {
  readonly storePath: string;
  private readonly onChange?: KanbanBoardStoreOptions["onChange"];
  private tasks: BoardTask[] = [];

  constructor(options: KanbanBoardStoreOptions = {}) {
    this.storePath = options.storePath ?? DEFAULT_BOARD_STORE_PATH;
    this.onChange = options.onChange;
    this.tasks = this.loadFromDisk();
  }

  private loadFromDisk(): BoardTask[] {
    if (!existsSync(this.storePath)) {
      return [];
    }
    try {
      const parsed = JSON.parse(readFileSync(this.storePath, "utf8")) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { tasks?: unknown }).tasks)
          ? (parsed as { tasks: unknown[] }).tasks
          : [];
      return list.map((item) => sanitizeLoadedTask(item)).filter((item): item is BoardTask => item !== null);
    } catch {
      return [];
    }
  }

  private saveToDisk(): void {
    mkdirSync(path.dirname(this.storePath), { recursive: true });
    const payload: PersistedBoardFile = {
      version: 1,
      updatedAt: new Date().toISOString(),
      tasks: this.tasks,
    };
    writeFileSync(this.storePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  }

  private emit(action: BoardChangeAction, taskId: string, task?: BoardTask): void {
    this.onChange?.({
      action,
      taskId,
      ...(task ? { task: cloneTask(task) } : {}),
      tasks: this.list(),
    });
  }

  list(filter: BoardTaskFilter = {}): BoardTask[] {
    const normalizedFilterAssignee = filter.assignee ? normalizeAssignee(filter.assignee) : undefined;
    return this.tasks
      .filter((t) => {
        if (filter.status && t.status !== filter.status) return false;
        if (filter.projectId && t.projectId !== filter.projectId) return false;
        if (normalizedFilterAssignee && normalizeAssignee(t.assignee) !== normalizedFilterAssignee) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(cloneTask);
  }

  get(id: string): BoardTask | undefined {
    const found = this.tasks.find((t) => t.id === id);
    return found ? cloneTask(found) : undefined;
  }

  create(input: CreateTaskInput): BoardTask {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) {
      throw new Error("INVALID_TITLE");
    }
    const status = input.status ?? "queued";
    if (!isBoardTaskStatus(status)) {
      throw new Error("INVALID_STATUS");
    }
    const now = new Date().toISOString();
    const task: BoardTask = {
      id: crypto.randomUUID(),
      title,
      projectId: input.projectId?.trim() || "default",
      assignee: normalizeAssignee(input.assignee),
      status,
      summary: input.summary?.trim() || "",
      updatedAt: now,
    };
    this.tasks.push(task);
    this.saveToDisk();
    this.emit("created", task.id, task);
    return cloneTask(task);
  }

  update(id: string, patch: UpdateTaskInput): BoardTask | null {
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx < 0) {
      return null;
    }
    const current = this.tasks[idx];
    let nextTitle = current.title;
    if (patch.title !== undefined) {
      const trimmed = patch.title.trim();
      if (!trimmed) {
        throw new Error("INVALID_TITLE");
      }
      nextTitle = trimmed;
    }
    let nextStatus = current.status;
    if (patch.status !== undefined) {
      if (!isBoardTaskStatus(patch.status)) {
        throw new Error("INVALID_STATUS");
      }
      if (!canTransitionTaskStatus(current.status, patch.status)) {
        throw new Error("INVALID_TRANSITION");
      }
      nextStatus = patch.status;
    }
    const updated: BoardTask = {
      ...current,
      title: nextTitle,
      projectId: patch.projectId !== undefined ? patch.projectId.trim() || "default" : current.projectId,
      assignee: patch.assignee !== undefined ? normalizeAssignee(patch.assignee) : current.assignee,
      status: nextStatus,
      summary: patch.summary !== undefined ? patch.summary.trim() : current.summary,
      updatedAt: new Date().toISOString(),
      ...(patch.lastRunId !== undefined
        ? patch.lastRunId
          ? { lastRunId: patch.lastRunId }
          : {}
        : current.lastRunId
          ? { lastRunId: current.lastRunId }
          : {}),
      ...(patch.worktreeBranch !== undefined
        ? patch.worktreeBranch
          ? { worktreeBranch: patch.worktreeBranch }
          : {}
        : current.worktreeBranch
          ? { worktreeBranch: current.worktreeBranch }
          : {}),
      ...(patch.changedFilesCount !== undefined
        ? { changedFilesCount: Math.max(0, Math.floor(patch.changedFilesCount)) }
        : current.changedFilesCount !== undefined
          ? { changedFilesCount: current.changedFilesCount }
          : {}),
    };
    this.tasks[idx] = updated;
    this.saveToDisk();
    this.emit("updated", updated.id, updated);
    return cloneTask(updated);
  }

  remove(id: string): boolean {
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((t) => t.id !== id);
    if (this.tasks.length !== before) {
      this.saveToDisk();
      this.emit("deleted", id);
      return true;
    }
    return false;
  }

  counts(): Record<BoardTaskStatus, number> {
    const result: Record<BoardTaskStatus, number> = {
      queued: 0,
      running: 0,
      review: 0,
      blocked: 0,
      done: 0,
    };
    for (const task of this.tasks) {
      if ((TASK_STATUSES as readonly string[]).includes(task.status)) {
        result[task.status] += 1;
      }
    }
    return result;
  }
}
