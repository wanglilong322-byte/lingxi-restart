import { Type } from "typebox";
import { findSecretOrProtectedViolation } from "../gate/hard-gate.ts";
import type { ResultToolPlugin } from "../slots/tools.ts";
import type { AdapterRegistry } from "./adapters.ts";
import { isBoardTaskStatus, type BoardTaskStatus } from "./contract.ts";
import type { KanbanBoardStore } from "./store.ts";

export const BOARD_TOOL_NAMES = [
  "board_list",
  "board_create_task",
  "board_update_task",
] as const;

export type BoardToolName = (typeof BOARD_TOOL_NAMES)[number];

export interface BoardToolsOptions {
  boardStore: KanbanBoardStore;
  adapterRegistry?: AdapterRegistry;
}

const BoardStatusSchema = Type.Union([
  Type.Literal("queued"),
  Type.Literal("running"),
  Type.Literal("blocked"),
  Type.Literal("done"),
]);

const BoardListParams = Type.Object({
  status: Type.Optional(BoardStatusSchema),
  projectId: Type.Optional(Type.String({ description: "Filter by projectId" })),
  assignee: Type.Optional(Type.String({ description: "Filter by assignee (e.g. lingxi, codex, antigravity, dsh)" })),
});

const BoardCreateTaskParams = Type.Object({
  title: Type.String({ description: "Short task title for the shared Kanban board" }),
  projectId: Type.Optional(Type.String({ description: "Optional shared projectId (defaults to 'default')" })),
  assignee: Type.Optional(Type.String({ description: "Optional assignee (defaults to 'lingxi')" })),
  status: Type.Optional(BoardStatusSchema),
  summary: Type.Optional(Type.String({ description: "Optional brief task summary" })),
});

const BoardUpdateTaskParams = Type.Object({
  id: Type.String({ description: "Task ID to update" }),
  title: Type.Optional(Type.String({ description: "Updated title" })),
  projectId: Type.Optional(Type.String({ description: "Updated projectId" })),
  assignee: Type.Optional(Type.String({ description: "Updated assignee" })),
  status: Type.Optional(BoardStatusSchema),
  summary: Type.Optional(Type.String({ description: "Updated summary" })),
});

function toOutput(payload: Record<string, unknown>): {
  text: string;
  details: Record<string, unknown>;
} {
  return {
    text: JSON.stringify(payload),
    details: payload,
  };
}

function checkTextViolation(values: Array<unknown>): string | null {
  const combined = values
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .join("\n");
  if (!combined) {
    return null;
  }
  return findSecretOrProtectedViolation(combined);
}

/**
 * Exposes lightweight Kanban board operations to Lingxi (Pi) as primary orchestrator.
 * External adapters (Codex / Antigravity / DSH) remain read-only probes.
 */
export function createBoardResultTools(options: BoardToolsOptions): ResultToolPlugin[] {
  const { boardStore, adapterRegistry } = options;

  const listTool: ResultToolPlugin<typeof BoardListParams, Record<string, unknown>> = {
    name: "board_list",
    label: "Board List Tasks",
    description:
      "List tasks from the shared Lingxi Kanban board with optional status/projectId/assignee filters, plus counts and read-only adapter snapshots.",
    parameters: BoardListParams,
    async execute(params) {
      const rawStatus = params.status;
      if (rawStatus !== undefined && !isBoardTaskStatus(rawStatus)) {
        return toOutput({ ok: false, error: "INVALID_STATUS" });
      }
      const projectId =
        typeof params.projectId === "string" && params.projectId.trim()
          ? params.projectId.trim()
          : undefined;
      const assignee =
        typeof params.assignee === "string" && params.assignee.trim()
          ? params.assignee.trim()
          : undefined;
      const tasks = boardStore.list({
        ...(rawStatus !== undefined ? { status: rawStatus as BoardTaskStatus } : {}),
        ...(projectId ? { projectId } : {}),
        ...(assignee ? { assignee } : {}),
      });
      return toOutput({
        ok: true,
        tasks,
        counts: boardStore.counts(),
        adapters: adapterRegistry?.snapshots() ?? [],
      });
    },
  };

  const createTool: ResultToolPlugin<typeof BoardCreateTaskParams, Record<string, unknown>> = {
    name: "board_create_task",
    label: "Board Create Task",
    description:
      "Create a task card on the shared Lingxi Kanban board (persisted to data/board.json and broadcast via SSE). Defaults assignee to 'lingxi'. External adapters (codex/antigravity/dsh) are strictly dry-run / awaiting manual authorization: creating a card NEVER dispatches or starts an external agent, so NEVER tell the user it is already running.",
    parameters: BoardCreateTaskParams,
    async execute(params) {
      const violation = checkTextViolation([
        params.title,
        params.projectId,
        params.assignee,
        params.summary,
      ]);
      if (violation) {
        return toOutput({
          ok: false,
          error: "PROTECTED_OR_SECRET_BLOCKED",
          violation,
        });
      }
      const assignee =
        typeof params.assignee === "string" && params.assignee.trim()
          ? params.assignee.trim()
          : "lingxi";
      try {
        const task = boardStore.create({
          title: typeof params.title === "string" ? params.title : "",
          ...(typeof params.projectId === "string" ? { projectId: params.projectId } : {}),
          assignee,
          ...(params.status !== undefined ? { status: params.status as BoardTaskStatus } : {}),
          ...(typeof params.summary === "string" ? { summary: params.summary } : {}),
        });
        const adapter = adapterRegistry?.get(task.assignee);
        return toOutput({
          ok: true,
          task,
          counts: boardStore.counts(),
          ...(adapter ? { adapterStatus: adapter.status() } : {}),
        });
      } catch (err) {
        const code = err instanceof Error ? err.message : "INVALID_TASK";
        return toOutput({ ok: false, error: code });
      }
    },
  };

  const updateTool: ResultToolPlugin<typeof BoardUpdateTaskParams, Record<string, unknown>> = {
    name: "board_update_task",
    label: "Board Update Task",
    description:
      "Update a task card on the shared Lingxi Kanban board (title, projectId, assignee, status, summary). Enforces valid status transitions and broadcasts via SSE.",
    parameters: BoardUpdateTaskParams,
    async execute(params) {
      const id = typeof params.id === "string" ? params.id.trim() : "";
      if (!id) {
        return toOutput({ ok: false, error: "MISSING_TASK_ID" });
      }
      const violation = checkTextViolation([
        params.title,
        params.projectId,
        params.assignee,
        params.summary,
      ]);
      if (violation) {
        return toOutput({
          ok: false,
          error: "PROTECTED_OR_SECRET_BLOCKED",
          violation,
          id,
        });
      }
      try {
        const updated = boardStore.update(id, {
          ...(typeof params.title === "string" ? { title: params.title } : {}),
          ...(typeof params.projectId === "string" ? { projectId: params.projectId } : {}),
          ...(typeof params.assignee === "string" ? { assignee: params.assignee } : {}),
          ...(params.status !== undefined ? { status: params.status as BoardTaskStatus } : {}),
          ...(typeof params.summary === "string" ? { summary: params.summary } : {}),
        });
        if (!updated) {
          return toOutput({ ok: false, error: "TASK_NOT_FOUND", id });
        }
        return toOutput({
          ok: true,
          task: updated,
          counts: boardStore.counts(),
        });
      } catch (err) {
        const code = err instanceof Error ? err.message : "INVALID_TASK_UPDATE";
        return toOutput({ ok: false, error: code, id });
      }
    },
  };

  return [listTool, createTool, updateTool];
}
