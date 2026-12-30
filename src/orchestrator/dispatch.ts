import { findSecretOrProtectedViolation } from "../gate/hard-gate.ts";
import type { AdapterRegistry } from "./adapters.ts";
import type {
  AdapterDispatchConfirmResult,
  AdapterDispatchDraft,
  ExecutionMode,
} from "./contract.ts";
import type { KanbanBoardStore } from "./store.ts";

export interface DispatchDraftManagerOptions {
  adapterRegistry: AdapterRegistry;
  boardStore: KanbanBoardStore;
  ttlMs?: number;
  onDraft?: (draft: AdapterDispatchDraft) => void;
  onResult?: (result: AdapterDispatchConfirmResult) => void;
}

export interface DispatchPreviewInput {
  taskId: string;
  adapterId?: string;
  note?: string;
  executionMode?: ExecutionMode;
}

export type DispatchPreviewOutcome =
  | { ok: true; draft: AdapterDispatchDraft }
  | {
      ok: false;
      error: "MISSING_TASK_ID" | "TASK_NOT_FOUND" | "ADAPTER_NOT_FOUND" | "PROTECTED_OR_SECRET_BLOCKED";
      violation?: string;
      allowed?: string[];
    };

export type DispatchConfirmOutcome =
  | { ok: true; result: AdapterDispatchConfirmResult }
  | {
      ok: false;
      error: "MISSING_DRAFT_ID" | "DRAFT_NOT_FOUND" | "DRAFT_EXPIRED" | "ADAPTER_NOT_FOUND";
    };

const DEFAULT_TTL_MS = 300_000;
const MAX_RECENT_RESULTS = 20;

/**
 * Two-phase safe dispatch manager:
 *   1. preview() builds a full plaintext draft with target boundary + dry-run status
 *   2. confirm() consumes the draft once; read-only adapters never send to real external threads
 */
export class DispatchDraftManager {
  private readonly adapterRegistry: AdapterRegistry;
  private readonly boardStore: KanbanBoardStore;
  private readonly ttlMs: number;
  private readonly onDraft?: DispatchDraftManagerOptions["onDraft"];
  private readonly onResult?: DispatchDraftManagerOptions["onResult"];
  private readonly pendingDrafts = new Map<string, AdapterDispatchDraft>();
  private recentResults: AdapterDispatchConfirmResult[] = [];

  constructor(options: DispatchDraftManagerOptions) {
    this.adapterRegistry = options.adapterRegistry;
    this.boardStore = options.boardStore;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.onDraft = options.onDraft;
    this.onResult = options.onResult;
  }

  private pruneExpired(nowMs = Date.now()): void {
    for (const [id, draft] of this.pendingDrafts) {
      if (Date.parse(draft.expiresAt) <= nowMs) {
        this.pendingDrafts.delete(id);
      }
    }
  }

  async preview(input: DispatchPreviewInput): Promise<DispatchPreviewOutcome> {
    this.pruneExpired();
    const taskId = typeof input.taskId === "string" ? input.taskId.trim() : "";
    if (!taskId) {
      return { ok: false, error: "MISSING_TASK_ID" };
    }
    const task = this.boardStore.get(taskId);
    if (!task) {
      return { ok: false, error: "TASK_NOT_FOUND" };
    }
    const adapterId =
      typeof input.adapterId === "string" && input.adapterId.trim()
        ? input.adapterId.trim()
        : task.assignee;
    const adapter = this.adapterRegistry.get(adapterId);
    if (!adapter) {
      return {
        ok: false,
        error: "ADAPTER_NOT_FOUND",
        allowed: this.adapterRegistry.list().map((a) => a.id),
      };
    }
    const note = typeof input.note === "string" ? input.note.trim() : "";
    const fieldsCombined = [task.title, task.projectId, task.summary, note]
      .filter((v) => v.length > 0)
      .join("\n");
    if (fieldsCombined) {
      const violation = findSecretOrProtectedViolation(fieldsCombined);
      if (violation) {
        return { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation };
      }
    }

    const rawDraft = await adapter.prepareDispatch({
      taskId: task.id,
      title: task.title,
      projectId: task.projectId,
      summary: task.summary,
      ...(note ? { note } : {}),
      ...(input.executionMode ? { executionMode: input.executionMode } : {}),
    });

    const payloadViolation = findSecretOrProtectedViolation(rawDraft.payloadText);
    if (payloadViolation) {
      return { ok: false, error: "PROTECTED_OR_SECRET_BLOCKED", violation: payloadViolation };
    }

    const createdMs = Date.parse(rawDraft.createdAt) || Date.now();
    const draft: AdapterDispatchDraft = {
      ...rawDraft,
      expiresAt: new Date(createdMs + this.ttlMs).toISOString(),
    };
    this.pendingDrafts.set(draft.draftId, draft);
    this.onDraft?.({ ...draft });
    return { ok: true, draft: { ...draft } };
  }

  async confirm(draftId: string, confirmed: boolean): Promise<DispatchConfirmOutcome> {
    const id = typeof draftId === "string" ? draftId.trim() : "";
    if (!id) {
      return { ok: false, error: "MISSING_DRAFT_ID" };
    }
    const draft = this.pendingDrafts.get(id);
    if (!draft) {
      return { ok: false, error: "DRAFT_NOT_FOUND" };
    }
    // Single-use draft consumption
    this.pendingDrafts.delete(id);
    if (Date.parse(draft.expiresAt) <= Date.now()) {
      return { ok: false, error: "DRAFT_EXPIRED" };
    }
    const adapter = this.adapterRegistry.get(draft.adapterId);
    if (!adapter) {
      return { ok: false, error: "ADAPTER_NOT_FOUND" };
    }
    const result = await adapter.confirmDispatch(draft, confirmed === true);
    this.recentResults = [...this.recentResults.slice(-(MAX_RECENT_RESULTS - 1)), { ...result }];
    this.onResult?.({ ...result });
    return { ok: true, result: { ...result } };
  }

  listPending(): AdapterDispatchDraft[] {
    this.pruneExpired();
    return [...this.pendingDrafts.values()].map((d) => ({ ...d }));
  }

  listRecent(): AdapterDispatchConfirmResult[] {
    return this.recentResults.map((r) => ({ ...r }));
  }
}
