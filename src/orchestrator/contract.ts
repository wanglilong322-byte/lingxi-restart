export const TASK_STATUSES = ["queued", "running", "blocked", "done"] as const;

export type BoardTaskStatus = (typeof TASK_STATUSES)[number];

export type AdapterHealth = "ready" | "standby" | "unavailable";

export type AdapterDispatchChannelStatus = "dry-run-unauthorized" | "live-authorized";

export interface BoardTask {
  id: string;
  title: string;
  projectId: string;
  assignee: string;
  status: BoardTaskStatus;
  summary: string;
  updatedAt: string;
}

export interface CreateTaskInput {
  title: string;
  projectId?: string;
  assignee?: string;
  status?: BoardTaskStatus;
  summary?: string;
}

export interface UpdateTaskInput {
  title?: string;
  projectId?: string;
  assignee?: string;
  status?: BoardTaskStatus;
  summary?: string;
}

export interface AdapterProbeResult {
  id: string;
  name: string;
  health: AdapterHealth;
  readOnly: boolean;
  mode: "probe-only" | "active";
  summary: string;
  detail: string;
  probedAt: string;
  lastProbedAt: string;
}

export interface AdapterDispatchRequest {
  taskId: string;
  title: string;
  projectId: string;
  summary?: string;
}

export interface AdapterDispatchDraftRequest {
  taskId: string;
  title: string;
  projectId: string;
  summary?: string;
  note?: string;
}

export interface AdapterDispatchDraft {
  draftId: string;
  adapterId: string;
  adapterName: string;
  taskId: string;
  projectId: string;
  title: string;
  summary: string;
  note: string;
  channelStatus: AdapterDispatchChannelStatus;
  channelLabel: string;
  readOnly: boolean;
  requiresConfirmation: true;
  targetBoundary: string;
  payloadText: string;
  createdAt: string;
  expiresAt: string;
}

export interface AdapterDispatchConfirmResult {
  ok: boolean;
  executed: boolean;
  dryRun: boolean;
  confirmed: boolean;
  readOnly: boolean;
  channelStatus: AdapterDispatchChannelStatus;
  channelLabel: string;
  adapterId: string;
  taskId: string;
  draftId: string;
  targetBoundary: string;
  payloadText: string;
  message: string;
  timestamp: string;
}

export interface AdapterDispatchResult {
  ok: boolean;
  accepted: boolean;
  readOnly: boolean;
  adapterId: string;
  taskId: string;
  message: string;
  timestamp: string;
}

export interface AdapterCancelResult {
  ok: boolean;
  adapterId: string;
  taskId: string;
  cancelled: boolean;
  message: string;
  timestamp: string;
}

export interface AdapterStatusSnapshot {
  id: string;
  name: string;
  health: AdapterHealth;
  readOnly: boolean;
  channelStatus?: AdapterDispatchChannelStatus;
  dispatchPolicy?: string;
  activeTaskIds: string[];
  lastProbeAt: string | null;
  lastProbedAt: string | null;
  summary: string;
  detail: string;
}

export interface AgentAdapter {
  readonly id: string;
  readonly name: string;
  probe(): Promise<AdapterProbeResult>;
  dispatch(req: AdapterDispatchRequest): Promise<AdapterDispatchResult>;
  prepareDispatch(req: AdapterDispatchDraftRequest): Promise<AdapterDispatchDraft>;
  confirmDispatch(draft: AdapterDispatchDraft, confirmed: boolean): Promise<AdapterDispatchConfirmResult>;
  cancel(taskId: string): Promise<AdapterCancelResult>;
  status(): AdapterStatusSnapshot;
}

export interface OrchestratorStateSnapshot {
  tasks: BoardTask[];
  counts: Record<BoardTaskStatus, number>;
  adapters: AdapterStatusSnapshot[];
  updatedAt: string;
}

const ALLOWED_TRANSITIONS: Record<BoardTaskStatus, readonly BoardTaskStatus[]> = {
  queued: ["queued", "running", "blocked", "done"],
  running: ["running", "blocked", "done", "queued"],
  blocked: ["blocked", "queued", "running", "done"],
  done: ["done", "queued"],
};

export function isBoardTaskStatus(value: unknown): value is BoardTaskStatus {
  return typeof value === "string" && (TASK_STATUSES as readonly string[]).includes(value);
}

export function canTransitionTaskStatus(from: BoardTaskStatus, to: BoardTaskStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}
