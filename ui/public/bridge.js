// Shared non-intrusive bridge between the 1:1 original Digital Life UIs and Lingxi Pi/Gate backend.
export const THEME_ID_BY_INDEX = [
  "deep-echo",
  "floating-garden",
  "city-pulse",
  "sound-sculpture",
];

export const THEME_INDEX_BY_ID = {
  "deep-echo": 0,
  "floating-garden": 1,
  "city-pulse": 2,
  "sound-sculpture": 3,
};

export const SHARED_PROJECTS_KEY = "lingxi.shared.projects.v1";
export const SHARED_LOGS_KEY = "lingxi.shared.logs.v1";

export const ORCH_STATUS_LABEL = {
  queued: "待办",
  running: "执行中",
  blocked: "阻塞",
  done: "已完成",
};

const ORCH_STATUS_LIST = ["queued", "running", "blocked", "done"];

const ORCH_ALLOWED_NEXT = {
  queued: ["queued", "running", "blocked", "done"],
  running: ["running", "blocked", "done", "queued"],
  blocked: ["blocked", "queued", "running", "done"],
  done: ["done", "queued"],
};

export const ORCH_ASSIGNEE_OPTIONS = [
  { id: "lingxi", label: "灵犀 (Pi)" },
  { id: "codex", label: "Codex (只读)" },
  { id: "antigravity", label: "Antigravity (只读)" },
  { id: "dsh", label: "DSH (只读)" },
];

export const ORCH_FILTER_OPTIONS = [
  { id: "all", label: "全部" },
  { id: "lingxi", label: "灵犀" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
  { id: "dsh", label: "DSH" },
];

const ORCH_ASSIGNEE_NAME = {
  lingxi: "灵犀 (Pi)",
  codex: "Codex",
  antigravity: "Antigravity",
  dsh: "DSH",
};

function formatProbeTime(iso) {
  if (!iso || typeof iso !== "string") return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatOrchestratorError(res) {
  const code = res?.error;
  if (code === "PROTECTED_OR_SECRET_BLOCKED") {
    return `已拦截受保护路径或密钥（${res.violation || "硬权限闸门"}）`;
  }
  if (code === "INVALID_TRANSITION") {
    return "非法状态流转：已完成任务需先切回「待办」";
  }
  if (code === "INVALID_TITLE") {
    return "请输入有效的任务标题";
  }
  if (code === "INVALID_STATUS") {
    return "无效的任务状态";
  }
  if (code === "TASK_NOT_FOUND") {
    return "未找到对应任务卡片";
  }
  if (code === "ADAPTER_NOT_FOUND") {
    return "仅 Codex / Antigravity / DSH 卡片支持外部派单预览（灵犀 Pi 任务为本地执行）";
  }
  if (code === "DRAFT_NOT_FOUND") {
    return "派单草案不存在或已消费，请重新发起预览";
  }
  if (code === "DRAFT_EXPIRED") {
    return "派单草案已过期，请重新发起预览";
  }
  return `操作失败：${code || "未知错误"}`;
}

function buildFilterChipsHtml(activeFilter, attr) {
  const filterAction = attr === "data-do" ? "orch-filter" : "orchFilter";
  return ORCH_FILTER_OPTIONS.map((opt) => {
    const active = opt.id === activeFilter;
    return (
      '<button type="button" class="lx-orch-filter-btn' + (active ? " active" : "") + '" ' +
      attr + '="' + filterAction + '" data-v="' + escHtml(opt.id) + '" ' +
      'aria-pressed="' + (active ? "true" : "false") + '">' + escHtml(opt.label) + '</button>'
    );
  }).join("");
}

function buildErrorInnerHtml(errorMsg, attr) {
  if (!errorMsg) return "";
  const clearAction = attr === "data-do" ? "orch-clear-error" : "orchClearError";
  return (
    '<span class="lx-orch-error-text">' + escHtml(errorMsg) + '</span>' +
    '<button type="button" class="lx-orch-error-close" ' + attr + '="' + clearAction + '" aria-label="关闭提示">×</button>'
  );
}

function escHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[ch]
  ));
}

function resolveProjectList(projects) {
  const fromArg = Array.isArray(projects)
    ? projects.filter((p) => p && !p.idle && Number.isInteger(p.id) && p.id > 0 && String(p.name || "").trim())
    : [];
  const source = fromArg.length > 0 ? fromArg : loadSharedProjects();
  return source
    .filter((p) => p && Number.isInteger(p.id) && p.id > 0 && String(p.name || "").trim())
    .map((p) => ({ id: p.id, name: String(p.name).trim() }));
}

function buildCountsText(counts) {
  const c = counts || { queued: 0, running: 0, blocked: 0, done: 0 };
  return `${c.queued || 0} 待办 · ${c.running || 0} 运行 · ${c.blocked || 0} 阻塞 · ${c.done || 0} 完成`;
}

function buildAdaptersHtml(adapters) {
  const piChip =
    '<span class="lx-orch-chip lx-orch-pi" data-health="ready" title="灵犀 Pi 主控：可读写并编排看板任务">' +
    '<i class="lx-orch-dot" aria-hidden="true"></i><b>灵犀 Pi</b><em>主控</em></span>';
  const rest = (Array.isArray(adapters) ? adapters : [])
    .map((a) => {
      const time = formatProbeTime(a.lastProbedAt || a.lastProbeAt);
      const header = [a.name || a.id, a.summary || "", time ? `探测于 ${time}` : ""].filter(Boolean).join(" · ");
      const tooltip = [header, a.detail || ""].filter(Boolean).join("\n");
      return (
        '<span class="lx-orch-chip" data-health="' + escHtml(a.health || "standby") + '" title="' + escHtml(tooltip) + '">' +
        '<i class="lx-orch-dot" aria-hidden="true"></i><b>' + escHtml(a.name || a.id) + '</b><em>' + (a.readOnly ? "只读" : "") + '</em></span>'
      );
    })
    .join("");
  return piChip + rest;
}

const DISPATCHABLE_ADAPTERS = new Set(["codex", "antigravity", "dsh"]);

function buildTasksHtml(tasks, projectMap, attr, activeFilter = "all") {
  const delAction = attr === "data-do" ? "orch-delete" : "orchDelete";
  const dispatchAction = attr === "data-do" ? "orch-dispatch" : "orchDispatch";
  const allTasks = Array.isArray(tasks) ? tasks : [];
  if (allTasks.length === 0) {
    return '<p class="lx-orch-empty">暂无编排卡片（灵犀 Pi 主控可建卡，Codex / Antigravity / DSH 默认只读探测）</p>';
  }
  const filtered = activeFilter && activeFilter !== "all"
    ? allTasks.filter((t) => String(t.assignee || "") === activeFilter)
    : allTasks;
  if (filtered.length === 0) {
    const label = ORCH_FILTER_OPTIONS.find((o) => o.id === activeFilter)?.label || activeFilter;
    return `<p class="lx-orch-empty">当前筛选（${escHtml(label)}）下暂无卡片</p>`;
  }
  const list = filtered.slice(0, 20);
  const rows = list.map((t) => {
    const status = ORCH_STATUS_LIST.includes(t.status) ? t.status : "queued";
    const allowed = ORCH_ALLOWED_NEXT[status] || ORCH_STATUS_LIST;
    const assigneeKey = String(t.assignee || "unassigned");
    const assigneeDisplay = ORCH_ASSIGNEE_NAME[assigneeKey] || assigneeKey;
    const projDisplay = t.projectId && t.projectId !== "default"
      ? (projectMap.get(t.projectId) || t.projectId)
      : "";
    const metaParts = [assigneeDisplay, projDisplay, t.summary || ""].filter(Boolean);
    const options = ORCH_STATUS_LIST.map((st) => {
      const sel = st === status ? " selected" : "";
      const dis = !allowed.includes(st) ? " disabled" : "";
      return '<option value="' + st + '"' + sel + dis + '>' + escHtml(ORCH_STATUS_LABEL[st] || st) + '</option>';
    }).join("");
    const dispatchBtn = DISPATCHABLE_ADAPTERS.has(assigneeKey)
      ? '<button type="button" class="lx-orch-dispatch" ' + attr + '="' + dispatchAction + '" data-v="' + escHtml(t.id) + '" title="预览派单原文（dry-run / 待授权）">派单</button>'
      : "";
    return (
      '<div class="lx-orch-task" data-task-id="' + escHtml(t.id) + '">' +
      '<span class="lx-orch-status" data-status="' + escHtml(status) + '">' + escHtml(ORCH_STATUS_LABEL[status] || status) + '</span>' +
      '<span class="lx-orch-task-copy"><b>' + escHtml(t.title) + '</b><small>' + escHtml(metaParts.join(" · ")) + '</small></span>' +
      '<span class="lx-orch-task-actions">' +
      '<select class="lx-orch-status-select" data-task-id="' + escHtml(t.id) + '" aria-label="流转状态">' + options + '</select>' +
      dispatchBtn +
      '<button type="button" class="lx-orch-del" ' + attr + '="' + delAction + '" data-v="' + escHtml(t.id) + '" aria-label="删除卡片" title="删除测试卡片">×</button>' +
      '</span></div>'
    );
  }).join("");
  return '<div class="lx-orch-tasks">' + rows + '</div>';
}

function toCorePhase(phase) {
  if (phase === "noted" || phase === "run" || phase === "pause" || phase === "hold" || phase === "done") return phase;
  if (phase === 2) return "done";
  if (phase === 1) return "pause";
  return "noted";
}

function normalizeProject(raw, idx) {
  if (!raw || typeof raw !== "object") return null;
  const name = String(raw.name || raw.brief || raw.original || "").trim();
  if (!name) return null;
  const original = String(raw.original || raw.brief || name);
  const brief = String(raw.brief || raw.original || name);
  const belongs = raw.belongs === "任务" || raw.kind === "任务" ? "任务" : "项目";
  const events = Array.isArray(raw.events)
    ? raw.events
        .filter((e) => e && typeof e === "object" && typeof e.msg === "string")
        .map((e) => ({
          when: String(e.when || ""),
          title: String(e.title || e.role || "记录"),
          msg: String(e.msg || ""),
        }))
    : [];
  const id = Number.isInteger(raw.id) && raw.id > 0 ? raw.id : idx + 1;
  return {
    id,
    name,
    original,
    brief,
    belongs,
    phase: toCorePhase(raw.phase),
    result: String(raw.result || ""),
    when: String(raw.when || events[0]?.when || ""),
    reef: Number.isInteger(raw.reef) ? raw.reef : idx % 3,
    events,
  };
}

export function loadSharedProjects() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SHARED_PROJECTS_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map((p, i) => normalizeProject(p, i)).filter(Boolean);
  } catch {
    return [];
  }
}

export function saveSharedProjects(list) {
  try {
    const clean = Array.isArray(list)
      ? list.map((p, i) => normalizeProject(p, i)).filter(Boolean)
      : [];
    localStorage.setItem(SHARED_PROJECTS_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSharedLogs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SHARED_LOGS_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && typeof r === "object" && typeof r.msg === "string")
      .slice(0, 250)
      .map((r) => ({
        msg: String(r.msg || ""),
        role: String(r.role || "user"),
        id: Number.isInteger(r.id) ? r.id : 0,
        when: String(r.when || ""),
      }));
  } catch {
    return [];
  }
}

export function saveSharedLogs(list) {
  try {
    const clean = Array.isArray(list)
      ? list
          .filter((r) => r && typeof r === "object" && typeof r.msg === "string")
          .slice(0, 250)
          .map((r) => ({
            msg: String(r.msg || ""),
            role: String(r.role || "user"),
            id: Number.isInteger(r.id) ? r.id : 0,
            when: String(r.when || ""),
          }))
      : [];
    localStorage.setItem(SHARED_LOGS_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

function ensureApprovalModal(onResolve) {
  let modal = document.getElementById("approval-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "approval-modal";
  modal.className = "lx-modal-backdrop hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "approval-title");

  const card = document.createElement("div");
  card.className = "lx-modal-card";

  const title = document.createElement("h3");
  title.id = "approval-title";
  title.textContent = "硬权限闸门：高危动作确认";

  const grid = document.createElement("div");
  grid.className = "lx-modal-grid";

  const addRow = (label, id) => {
    const row = document.createElement("div");
    row.className = "lx-modal-row";
    const span = document.createElement("span");
    span.textContent = label;
    const b = document.createElement("b");
    b.id = id;
    b.textContent = "-";
    row.append(span, b);
    grid.append(row);
  };
  addRow("命令", "modal-command");
  addRow("目标窗口", "modal-window");
  addRow("原因", "modal-reason");

  const actions = document.createElement("div");
  actions.className = "lx-modal-actions";

  const denyBtn = document.createElement("button");
  denyBtn.id = "btn-approve-deny";
  denyBtn.type = "button";
  denyBtn.className = "lx-btn";
  denyBtn.textContent = "拒绝（默认）";
  denyBtn.addEventListener("click", () => onResolve(false));

  const allowBtn = document.createElement("button");
  allowBtn.id = "btn-approve-allow";
  allowBtn.type = "button";
  allowBtn.className = "lx-btn lx-btn-danger";
  allowBtn.textContent = "确认放行";
  allowBtn.addEventListener("click", () => onResolve(true));

  actions.append(denyBtn, allowBtn);
  card.append(title, grid, actions);
  modal.append(card);
  document.body.append(modal);
  return modal;
}

function ensureDispatchModal(onDecide) {
  let modal = document.getElementById("dispatch-preview-modal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "dispatch-preview-modal";
  modal.className = "lx-modal-backdrop hidden";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "dispatch-modal-title");

  const card = document.createElement("div");
  card.className = "lx-modal-card lx-modal-card-wide";

  const head = document.createElement("div");
  head.className = "lx-dispatch-head";
  const title = document.createElement("h3");
  title.id = "dispatch-modal-title";
  title.textContent = "多代理派单预览确认";
  const badge = document.createElement("span");
  badge.id = "dispatch-channel-badge";
  badge.className = "lx-dispatch-badge";
  badge.textContent = "dry-run / 待授权";
  head.append(title, badge);

  const grid = document.createElement("div");
  grid.className = "lx-modal-grid";

  const addRow = (label, id) => {
    const row = document.createElement("div");
    row.className = "lx-modal-row";
    const span = document.createElement("span");
    span.textContent = label;
    const b = document.createElement("b");
    b.id = id;
    b.textContent = "-";
    row.append(span, b);
    grid.append(row);
  };
  addRow("目标适配器", "dispatch-adapter");
  addRow("通道状态", "dispatch-channel");
  addRow("目标边界", "dispatch-boundary");

  const payloadRow = document.createElement("div");
  payloadRow.className = "lx-modal-row";
  const payloadLabel = document.createElement("span");
  payloadLabel.textContent = "将要发送的完整原文";
  const payloadPre = document.createElement("pre");
  payloadPre.id = "dispatch-payload";
  payloadPre.className = "lx-dispatch-pre";
  payloadPre.textContent = "-";
  payloadRow.append(payloadLabel, payloadPre);
  grid.append(payloadRow);

  const actions = document.createElement("div");
  actions.className = "lx-modal-actions";

  const cancelBtn = document.createElement("button");
  cancelBtn.id = "btn-dispatch-cancel";
  cancelBtn.type = "button";
  cancelBtn.className = "lx-btn";
  cancelBtn.textContent = "取消（不触发）";
  cancelBtn.addEventListener("click", () => onDecide(false));

  const confirmBtn = document.createElement("button");
  confirmBtn.id = "btn-dispatch-confirm";
  confirmBtn.type = "button";
  confirmBtn.className = "lx-btn lx-btn-amber";
  confirmBtn.textContent = "确认 dry-run 派单";
  confirmBtn.addEventListener("click", () => onDecide(true));

  actions.append(cancelBtn, confirmBtn);
  card.append(head, grid, actions);
  modal.append(card);
  document.body.append(modal);
  return modal;
}

export function createLingxiBridge(hooks = {}) {
  let cachedStatus = null;
  let cachedOrchestrator = {
    tasks: [],
    counts: { queued: 0, running: 0, blocked: 0, done: 0 },
    adapters: [],
    updatedAt: null,
  };
  let activeAssigneeFilter = "all";
  let lastOrchestratorError = "";
  let pendingApprovalId = null;
  let pendingDispatchDraft = null;
  let activePromptCount = 0;
  let lastLocalTheme = null;
  let lastLocalThemeAt = 0;

  async function resolveApproval(approved) {
    const id = pendingApprovalId;
    if (!id) return;
    hideApprovalModal();
    try {
      await fetch(`/api/approvals/${encodeURIComponent(id)}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved }),
      });
    } catch {
      // ignore network errors during shutdown
    }
  }

  function showApprovalModal(approval) {
    const modal = ensureApprovalModal(resolveApproval);
    pendingApprovalId = approval.id;
    document.getElementById("modal-command").textContent = `${approval.command} ${(approval.args || []).join(" ")}`.trim();
    document.getElementById("modal-window").textContent = approval.targetWindow || approval.targetApp || "-";
    document.getElementById("modal-reason").textContent = approval.reason || "Tier 2 high-risk action";
    modal.classList.remove("hidden");
  }

  function hideApprovalModal() {
    pendingApprovalId = null;
    const modal = document.getElementById("approval-modal");
    if (modal) modal.classList.add("hidden");
  }

  async function confirmOrchestratorDispatch(draftId, confirmed) {
    const res = await fetch("/api/orchestrator/dispatch/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftId, confirmed: confirmed === true }),
    });
    const data = await res.json();
    if (res.ok && data?.ok !== false) {
      lastOrchestratorError = "";
      hooks.onDispatchResult?.(data.result);
    } else {
      lastOrchestratorError = formatOrchestratorError(data);
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    }
    return data;
  }

  function closeOrchestratorDispatchModal() {
    pendingDispatchDraft = null;
    const modal = document.getElementById("dispatch-preview-modal");
    if (modal) modal.classList.add("hidden");
  }

  async function handleDispatchDecision(confirmed) {
    const draft = pendingDispatchDraft;
    if (!draft) {
      closeOrchestratorDispatchModal();
      return;
    }
    closeOrchestratorDispatchModal();
    try {
      await confirmOrchestratorDispatch(draft.draftId, confirmed);
    } catch {
      lastOrchestratorError = "派单确认请求失败，请稍后重试";
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    }
  }

  function showDispatchPreviewModal(draft) {
    const modal = ensureDispatchModal(handleDispatchDecision);
    pendingDispatchDraft = draft;
    const isDryRun = draft.channelStatus !== "live-authorized";
    document.getElementById("dispatch-channel-badge").textContent = isDryRun ? "dry-run / 待授权" : "已授权通道";
    document.getElementById("dispatch-adapter").textContent = `${draft.adapterName || draft.adapterId} (${draft.adapterId})`;
    document.getElementById("dispatch-channel").textContent = draft.channelLabel || (isDryRun ? "dry-run / 待授权" : "已授权");
    document.getElementById("dispatch-boundary").textContent = draft.targetBoundary || "-";
    document.getElementById("dispatch-payload").textContent = draft.payloadText || "-";
    document.getElementById("btn-dispatch-confirm").textContent = isDryRun ? "确认 dry-run 派单" : "确认派单";
    modal.classList.remove("hidden");
  }

  async function previewOrchestratorDispatch(taskId, opts = {}) {
    const res = await fetch("/api/orchestrator/dispatch/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskId,
        ...(opts.adapterId ? { adapterId: opts.adapterId } : {}),
        ...(opts.note ? { note: opts.note } : {}),
      }),
    });
    const data = await res.json();
    if (res.ok && data?.ok !== false && data?.draft) {
      lastOrchestratorError = "";
    } else {
      lastOrchestratorError = formatOrchestratorError(data);
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    }
    return data;
  }

  async function openOrchestratorDispatchPreview(taskId, opts = {}) {
    const data = await previewOrchestratorDispatch(taskId, opts);
    if (data?.ok && data?.draft) {
      showDispatchPreviewModal(data.draft);
    }
    return data;
  }

  async function refreshStatus() {
    try {
      const res = await fetch("/api/status");
      if (!res.ok) return cachedStatus;
      cachedStatus = await res.json();
      hooks.onStatusChange?.(cachedStatus);
    } catch {
      // stay quiet when offline
    }
    return cachedStatus;
  }

  async function refreshOrchestrator() {
    try {
      const res = await fetch("/api/orchestrator/state");
      if (!res.ok) return cachedOrchestrator;
      const data = await res.json();
      cachedOrchestrator = {
        tasks: Array.isArray(data.tasks) ? data.tasks : [],
        counts: data.counts || { queued: 0, running: 0, blocked: 0, done: 0 },
        adapters: Array.isArray(data.adapters) ? data.adapters : [],
        updatedAt: data.updatedAt || null,
      };
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    } catch {
      // stay quiet when offline
    }
    return cachedOrchestrator;
  }

  async function probeOrchestratorAdapters() {
    try {
      const res = await fetch("/api/orchestrator/adapters?refresh=1");
      if (!res.ok) return cachedOrchestrator.adapters;
      const data = await res.json();
      cachedOrchestrator = {
        ...cachedOrchestrator,
        adapters: Array.isArray(data.adapters) ? data.adapters : [],
      };
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    } catch {
      // stay quiet when offline
    }
    return cachedOrchestrator.adapters;
  }

  async function createOrchestratorTask(input) {
    const res = await fetch("/api/orchestrator/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input || {}),
    });
    const data = await res.json();
    if (res.ok && data?.ok !== false) {
      lastOrchestratorError = "";
      await refreshOrchestrator();
    } else {
      lastOrchestratorError = formatOrchestratorError(data);
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    }
    return data;
  }

  async function updateOrchestratorTask(id, patch) {
    const res = await fetch(`/api/orchestrator/tasks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch || {}),
    });
    const data = await res.json();
    if (res.ok && data?.ok !== false) {
      lastOrchestratorError = "";
      await refreshOrchestrator();
    } else {
      lastOrchestratorError = formatOrchestratorError(data);
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    }
    return data;
  }

  async function deleteOrchestratorTask(id) {
    const res = await fetch(`/api/orchestrator/tasks/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    const data = await res.json();
    if (res.ok && data?.ok !== false) {
      lastOrchestratorError = "";
      await refreshOrchestrator();
    } else {
      lastOrchestratorError = formatOrchestratorError(data);
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    }
    return data;
  }

  function setOrchestratorFilter(assignee) {
    const next = ORCH_FILTER_OPTIONS.some((o) => o.id === assignee) ? assignee : "all";
    activeAssigneeFilter = next;
    hooks.onOrchestratorChange?.(cachedOrchestrator);
    return next;
  }

  function clearOrchestratorError() {
    lastOrchestratorError = "";
    hooks.onOrchestratorChange?.(cachedOrchestrator);
  }

  function getProjectBoardStats(projectId, projectName = "") {
    const pid = String(projectId || "");
    const rawNum = pid.startsWith("project-") ? pid.slice(8) : "";
    const pname = String(projectName || "").trim();
    const matched = (Array.isArray(cachedOrchestrator.tasks) ? cachedOrchestrator.tasks : []).filter((t) => {
      const tp = String(t.projectId || "");
      if (!tp) return false;
      if (pid && tp === pid) return true;
      if (rawNum && tp === rawNum) return true;
      if (pname && tp === pname) return true;
      return false;
    });
    const counts = { queued: 0, running: 0, blocked: 0, done: 0 };
    for (const t of matched) {
      if (t.status in counts) counts[t.status] += 1;
    }
    return { tasks: matched, counts, total: matched.length };
  }

  function buildProjectBoardInnerHtml(projectId, projectName) {
    const { tasks, counts: c, total } = getProjectBoardStats(projectId, projectName);
    const head = `<div class="lx-proj-board-head"><strong>关联编排看板</strong><span>${total} 项</span></div>`;
    const countsLine = `<div class="lx-proj-board-counts"><span>待办 ${c.queued}</span><i>·</i><span>运行 ${c.running}</span><i>·</i><span>阻塞 ${c.blocked}</span><i>·</i><span>完成 ${c.done}</span></div>`;
    if (total === 0) {
      return head + countsLine + '<p class="lx-proj-board-empty">暂无关联编排卡片（可在「工作进展」新建并关联本项目）</p>';
    }
    const items = tasks.slice(0, 3).map((t) => {
      const st = ORCH_STATUS_LIST.includes(t.status) ? t.status : "queued";
      const assigneeDisplay = ORCH_ASSIGNEE_NAME[t.assignee] || t.assignee || "unassigned";
      return (
        '<div class="lx-proj-board-item">' +
        `<span class="lx-orch-status" data-status="${escHtml(st)}">${escHtml(ORCH_STATUS_LABEL[st] || st)}</span>` +
        `<b>${escHtml(t.title)}</b><em>${escHtml(assigneeDisplay)}</em></div>`
      );
    }).join("");
    const more = total > 3 ? `<small class="lx-proj-board-more">其余 ${total - 3} 项请在「工作进展」查看</small>` : "";
    return head + countsLine + `<div class="lx-proj-board-list">${items}</div>` + more;
  }

  function renderProjectBoardSummaryHtml(project) {
    if (!project || project.idle || !(Number.isInteger(project.id) && project.id > 0)) return "";
    const projectId = `project-${project.id}`;
    const projectName = String(project.name || "").trim();
    return (
      `<div class="lx-proj-board" data-project-id="${escHtml(projectId)}" data-project-name="${escHtml(projectName)}">` +
      buildProjectBoardInnerHtml(projectId, projectName) +
      '</div>'
    );
  }

  function renderProjectBoardBadgeHtml(project) {
    if (!project || project.idle || !(Number.isInteger(project.id) && project.id > 0)) return "";
    const projectId = `project-${project.id}`;
    const projectName = String(project.name || "").trim();
    const { counts: c, total } = getProjectBoardStats(projectId, projectName);
    const hidden = total === 0 ? " hidden" : "";
    return (
      `<span class="lx-proj-board-badge" data-project-id="${escHtml(projectId)}" data-project-name="${escHtml(projectName)}"${hidden}>` +
      `编排 ${total}（待办 ${c.queued} · 运行 ${c.running} · 阻 ${c.blocked} · 完 ${c.done}）</span>`
    );
  }

  function patchProjectBoardSummaries(rootEl = document) {
    if (!rootEl?.querySelectorAll) return;
    for (const el of rootEl.querySelectorAll(".lx-proj-board")) {
      const pid = el.dataset.projectId || "";
      const pname = el.dataset.projectName || "";
      el.innerHTML = buildProjectBoardInnerHtml(pid, pname);
    }
    for (const el of rootEl.querySelectorAll(".lx-proj-board-badge")) {
      const pid = el.dataset.projectId || "";
      const pname = el.dataset.projectName || "";
      const { counts: c, total } = getProjectBoardStats(pid, pname);
      el.hidden = total === 0;
      el.textContent = `编排 ${total}（待办 ${c.queued} · 运行 ${c.running} · 阻 ${c.blocked} · 完 ${c.done}）`;
    }
  }

  function renderOrchestratorPanelHtml({ projects = [], attr = "data-a" } = {}) {
    const probeAction = attr === "data-do" ? "orch-probe" : "orchProbe";
    const resolvedProjects = resolveProjectList(projects);
    const projectMap = new Map(resolvedProjects.map((p) => [`project-${p.id}`, p.name]));
    const assigneeOpts = ORCH_ASSIGNEE_OPTIONS
      .map((opt) => `<option value="${escHtml(opt.id)}">${escHtml(opt.label)}</option>`)
      .join("");
    const projectOpts = [
      '<option value="default">项目：默认看板</option>',
      ...resolvedProjects.map((p) => `<option value="project-${p.id}">项目：${escHtml(p.name)}</option>`),
    ].join("");
    return (
      '<section class="lx-orch-panel" aria-label="多代理编排看板">' +
      '<div class="lx-orch-head"><strong>多代理编排</strong>' +
      `<span class="lx-orch-counts">${escHtml(buildCountsText(cachedOrchestrator.counts))}</span>` +
      `<button type="button" class="lx-orch-probe" ${attr}="${probeAction}">探测</button></div>` +
      `<div class="lx-orch-adapters">${buildAdaptersHtml(cachedOrchestrator.adapters)}</div>` +
      '<form class="lx-orch-form">' +
      '<div class="lx-orch-form-row">' +
      '<input type="text" name="title" class="lx-orch-input" placeholder="新建编排任务标题…" maxlength="120" autocomplete="off" required aria-label="新建编排任务标题">' +
      '<button type="submit" class="lx-orch-add">建卡</button></div>' +
      '<div class="lx-orch-form-meta">' +
      `<select name="assignee" class="lx-orch-select" aria-label="指派对象">${assigneeOpts}</select>` +
      `<select name="projectId" class="lx-orch-select" aria-label="关联共享项目">${projectOpts}</select>` +
      '</div></form>' +
      `<div class="lx-orch-error" role="alert"${lastOrchestratorError ? "" : " hidden"}>${buildErrorInnerHtml(lastOrchestratorError, attr)}</div>` +
      `<div class="lx-orch-filters" role="group" aria-label="按指派筛选">${buildFilterChipsHtml(activeAssigneeFilter, attr)}</div>` +
      `<div class="lx-orch-tasks-wrap">${buildTasksHtml(cachedOrchestrator.tasks, projectMap, attr, activeAssigneeFilter)}</div>` +
      '</section>'
    );
  }

  function patchOrchestratorPanel(rootEl, { projects = [], attr = "data-a" } = {}) {
    const panel = rootEl?.querySelector?.(".lx-orch-panel");
    if (!panel) return false;
    const resolvedProjects = resolveProjectList(projects);
    const projectMap = new Map(resolvedProjects.map((p) => [`project-${p.id}`, p.name]));
    const countsEl = panel.querySelector(".lx-orch-counts");
    if (countsEl) countsEl.textContent = buildCountsText(cachedOrchestrator.counts);
    const adaptersEl = panel.querySelector(".lx-orch-adapters");
    if (adaptersEl) adaptersEl.innerHTML = buildAdaptersHtml(cachedOrchestrator.adapters);
    const errorEl = panel.querySelector(".lx-orch-error");
    if (errorEl) {
      errorEl.hidden = !lastOrchestratorError;
      errorEl.innerHTML = buildErrorInnerHtml(lastOrchestratorError, attr);
    }
    const filtersEl = panel.querySelector(".lx-orch-filters");
    if (filtersEl) filtersEl.innerHTML = buildFilterChipsHtml(activeAssigneeFilter, attr);
    const tasksWrap = panel.querySelector(".lx-orch-tasks-wrap");
    if (tasksWrap) tasksWrap.innerHTML = buildTasksHtml(cachedOrchestrator.tasks, projectMap, attr, activeAssigneeFilter);
    return true;
  }

  async function setTheme(themeId) {
    if (!THEME_ID_BY_INDEX.includes(themeId)) return { ok: false, theme: themeId };
    lastLocalTheme = themeId;
    lastLocalThemeAt = Date.now();
    try {
      localStorage.setItem("lingxi.theme", themeId);
    } catch {
      // ignore storage quota errors
    }
    try {
      const res = await fetch("/api/ui/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: themeId }),
      });
      return { ok: res.ok, theme: themeId };
    } catch {
      // keep localStorage state even if offline
      return { ok: false, theme: themeId };
    }
  }

  async function sendPrompt(promptText) {
    const text = String(promptText || "").trim();
    if (!text) return { ok: false, error: "EMPTY_PROMPT" };
    if (!cachedStatus) await refreshStatus();
    const mode = cachedStatus?.llm?.configured ? "live" : "stub";
    activePromptCount += 1;
    try {
      const res = await fetch("/api/session/prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, mode }),
      });
      const data = await res.json();
      await refreshStatus();
      return { ...data, mode };
    } catch (err) {
      return { ok: false, mode, error: err instanceof Error ? err.message : String(err) };
    } finally {
      activePromptCount = Math.max(0, activePromptCount - 1);
    }
  }

  async function interrupt(reason = "ui_barge_in") {
    try {
      const res = await fetch("/api/duplex/interrupt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      return await res.json();
    } catch {
      return { ok: false };
    }
  }

  async function observe(command, args = [], targetWindow) {
    const res = await fetch("/api/desktop/observe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        command,
        args,
        ...(targetWindow ? { targetWindow } : {}),
      }),
    });
    return await res.json();
  }

  async function act(command, args = [], targetWindow, targetRef) {
    const res = await fetch("/api/desktop/act", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        command,
        args,
        ...(targetWindow ? { targetWindow } : {}),
        ...(targetRef ? { targetRef } : {}),
      }),
    });
    return await res.json();
  }

  async function proposeHabit(key, summary, category = "interaction") {
    const res = await fetch("/api/memory/propose", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, summary, category }),
    });
    return await res.json();
  }

  async function confirmHabit(id, approved) {
    const res = await fetch(`/api/memory/${encodeURIComponent(id)}/confirm`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approved: Boolean(approved) }),
    });
    return await res.json();
  }

  async function deleteHabit(key) {
    const res = await fetch(`/api/memory/${encodeURIComponent(key)}`, {
      method: "DELETE",
    });
    return await res.json();
  }

  // Ensure modal exists quietly and connect SSE
  ensureApprovalModal(resolveApproval);
  try {
    const es = new EventSource("/api/events");
    es.addEventListener("approval_required", (e) => showApprovalModal(JSON.parse(e.data)));
    es.addEventListener("approval_resolved", (e) => {
      if (pendingApprovalId === JSON.parse(e.data).id) hideApprovalModal();
    });
    es.addEventListener("audit_entry", (e) => {
      if (cachedStatus) {
        const entry = JSON.parse(e.data);
        const list = Array.isArray(cachedStatus.recentAudit) ? cachedStatus.recentAudit : [];
        cachedStatus.recentAudit = [...list.slice(-49), entry];
        hooks.onStatusChange?.(cachedStatus);
      }
    });
    es.addEventListener("memory_updated", (e) => {
      if (cachedStatus) {
        cachedStatus.memory = JSON.parse(e.data);
        hooks.onStatusChange?.(cachedStatus);
      }
    });
    es.addEventListener("duplex_event", (e) => {
      if (cachedStatus) {
        const payload = JSON.parse(e.data);
        if (payload?.stats) cachedStatus.duplex = payload.stats;
        hooks.onStatusChange?.(cachedStatus);
      }
    });
    es.addEventListener("theme_changed", (e) => {
      const payload = JSON.parse(e.data);
      const nextTheme = payload?.theme;
      if (!nextTheme) return;
      if (nextTheme === lastLocalTheme && Date.now() - lastLocalThemeAt < 2000) {
        return;
      }
      hooks.onThemeChanged?.(nextTheme);
    });
    es.addEventListener("orchestrator_updated", (e) => {
      const data = JSON.parse(e.data);
      cachedOrchestrator = {
        tasks: Array.isArray(data.tasks) ? data.tasks : [],
        counts: data.counts || { queued: 0, running: 0, blocked: 0, done: 0 },
        adapters: Array.isArray(data.adapters) ? data.adapters : [],
        updatedAt: data.updatedAt || null,
      };
      hooks.onOrchestratorChange?.(cachedOrchestrator);
    });
  } catch {
    // ignore SSE init errors
  }

  // Realtime duplex voice controller (qwen3.8-omni-flash-realtime via backend /api/duplex/ws relay).
  let voiceWs = null;
  let voiceReady = false;
  let voiceActive = false;
  let voicePhase = "idle";
  let voiceGeneration = 0;
  let voiceLevel = 0;
  let voiceMicStream = null;
  let voiceMicCtx = null;
  let voiceMicNode = null;
  let voiceMicSource = null;
  let voicePlayCtx = null;
  let voiceNextPlayTime = 0;
  let voicePlaySources = [];
  let voicePreReadyQueue = [];
  let voiceAssistantBuf = "";
  let voiceEpoch = 0;

  function getVoiceState() {
    return {
      active: voiceActive,
      ready: voiceReady,
      phase: voicePhase,
      generation: voiceGeneration,
      level: voiceLevel,
      configured: Boolean(cachedStatus?.realtime?.configured),
      model: cachedStatus?.realtime?.model || null,
      voice: cachedStatus?.realtime?.voice || null,
    };
  }

  function emitVoiceState(extra = {}) {
    hooks.onVoiceStateChange?.({ ...getVoiceState(), ...extra });
  }

  function flushVoicePlayback() {
    for (const src of voicePlaySources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore stopped node
      }
    }
    voicePlaySources = [];
    voiceNextPlayTime = 0;
  }

  function decodeBase64Pcm24(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i += 1) {
      float32[i] = int16[i] / 32768;
    }
    return float32;
  }

  function playPcm24Base64(base64, generation) {
    if (!voicePlayCtx || voicePlayCtx.state === "closed") return;
    if (typeof generation === "number" && generation < voiceGeneration) return;
    const samples = decodeBase64Pcm24(base64);
    if (samples.length === 0) return;
    const buf = voicePlayCtx.createBuffer(1, samples.length, 24000);
    buf.getChannelData(0).set(samples);
    const src = voicePlayCtx.createBufferSource();
    src.buffer = buf;
    src.connect(voicePlayCtx.destination);
    const startAt = Math.max(voicePlayCtx.currentTime + 0.02, voiceNextPlayTime);
    voiceNextPlayTime = startAt + buf.duration;
    voicePlaySources.push(src);
    src.onended = () => {
      voicePlaySources = voicePlaySources.filter((n) => n !== src);
    };
    src.start(startAt);
  }

  // Realtime screen-share keyframe controller (getDisplayMedia -> 16x9 luma dedup -> /api/duplex/ws image).
  let screenActive = false;
  let screenStream = null;
  let screenVideo = null;
  let screenTimer = null;
  let screenCaptureCanvas = null;
  let screenSampleCanvas = null;
  let screenLastSamples = null;
  let screenLastSentTs = 0;
  let screenPendingFirstFrame = false;
  let screenStats = { accepted: 0, dropped: 0, lastDiffRatio: 0 };

  function getScreenState() {
    return {
      active: screenActive,
      accepted: screenStats.accepted,
      dropped: screenStats.dropped,
      lastDiffRatio: screenStats.lastDiffRatio,
    };
  }

  function emitScreenState(extra = {}) {
    hooks.onScreenStateChange?.({ ...getScreenState(), ...extra });
  }

  function computeSamplesAndDiff(video) {
    if (!screenSampleCanvas) {
      screenSampleCanvas = document.createElement("canvas");
      screenSampleCanvas.width = 16;
      screenSampleCanvas.height = 9;
    }
    const ctx = screenSampleCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { samples: null, diffRatio: 1 };
    ctx.drawImage(video, 0, 0, 16, 9);
    const data = ctx.getImageData(0, 0, 16, 9).data;
    const samples = new Array(144);
    let totalDiff = 0;
    for (let i = 0; i < 144; i += 1) {
      const idx = i * 4;
      const lum = Math.round(data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114);
      samples[i] = lum;
      if (screenLastSamples) {
        totalDiff += Math.abs(lum - screenLastSamples[i]) / 255;
      }
    }
    const diffRatio = screenLastSamples ? Number((totalDiff / 144).toFixed(4)) : 1;
    return { samples, diffRatio };
  }

  function captureAndSendScreenFrame(force = false) {
    if (!screenActive || !screenVideo) return false;
    if (screenVideo.readyState < 2 || !screenVideo.videoWidth || !screenVideo.videoHeight) return false;
    if (!voiceReady || !voiceWs || voiceWs.readyState !== WebSocket.OPEN) {
      if (force) screenPendingFirstFrame = true;
      return false;
    }
    const now = Date.now();
    const { samples, diffRatio } = computeSamplesAndDiff(screenVideo);
    const keepaliveDue = now - screenLastSentTs >= 10000;
    if (!force && screenLastSamples && diffRatio < 0.06 && !keepaliveDue) {
      screenStats.dropped += 1;
      screenStats.lastDiffRatio = diffRatio;
      emitScreenState({ event: "frame_dropped" });
      return false;
    }
    const maxW = 1024;
    const maxH = 640;
    const scale = Math.min(1, maxW / screenVideo.videoWidth, maxH / screenVideo.videoHeight);
    const w = Math.max(1, Math.round(screenVideo.videoWidth * scale));
    const h = Math.max(1, Math.round(screenVideo.videoHeight * scale));
    if (!screenCaptureCanvas) screenCaptureCanvas = document.createElement("canvas");
    if (screenCaptureCanvas.width !== w || screenCaptureCanvas.height !== h) {
      screenCaptureCanvas.width = w;
      screenCaptureCanvas.height = h;
    }
    const ctx = screenCaptureCanvas.getContext("2d", { alpha: false });
    if (!ctx) return false;
    ctx.drawImage(screenVideo, 0, 0, w, h);
    const dataUrl = screenCaptureCanvas.toDataURL("image/jpeg", 0.72);
    const b64 = dataUrl.replace(/^data:image\/[^;]+;base64,/i, "");
    screenLastSamples = samples;
    screenLastSentTs = now;
    screenPendingFirstFrame = false;
    screenStats.lastDiffRatio = diffRatio;
    voiceWs.send(
      JSON.stringify({
        type: "image",
        data: b64,
        ...(samples ? { samples } : {}),
        width: w,
        height: h,
        timestampMs: now,
        force: Boolean(force),
        source: "browser_screen",
      }),
    );
    return true;
  }

  function stopScreenShare(reason = "") {
    const wasActive = screenActive;
    screenActive = false;
    screenPendingFirstFrame = false;
    if (screenTimer) {
      clearInterval(screenTimer);
      screenTimer = null;
    }
    if (screenStream) {
      for (const track of screenStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      screenStream = null;
    }
    if (screenVideo) {
      screenVideo.pause();
      screenVideo.srcObject = null;
      screenVideo = null;
    }
    screenLastSamples = null;
    screenLastSentTs = 0;
    if (wasActive) {
      emitScreenState({ event: "stopped", ...(reason ? { reason } : {}) });
    }
  }

  async function startScreenShare(opts = {}) {
    if (screenActive) return { ok: true, alreadyActive: true };
    if (!navigator.mediaDevices?.getDisplayMedia) {
      const msg = "当前环境不支持屏幕共享（getDisplayMedia）";
      emitScreenState({ event: "error", message: msg });
      return { ok: false, error: "UNSUPPORTED", message: msg };
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        audio: false,
        video: { frameRate: { max: 4 }, width: { max: 1280 }, height: { max: 720 } },
      });
      screenStream = stream;
      screenActive = true;
      screenStats = { accepted: 0, dropped: 0, lastDiffRatio: 0 };
      screenLastSamples = null;
      screenLastSentTs = 0;

      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      screenVideo = video;
      await video.play().catch(() => {});

      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          if (screenActive) stopScreenShare("track_ended");
        };
      }

      if (!voiceActive) {
        await startVoice({ skipMic: Boolean(opts.skipMic) });
      }

      screenPendingFirstFrame = true;
      captureAndSendScreenFrame(true);
      screenTimer = setInterval(() => {
        if (screenActive) captureAndSendScreenFrame(screenPendingFirstFrame);
      }, 800);

      emitScreenState({ event: "started" });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stopScreenShare("start_failed");
      emitScreenState({ event: "error", message: msg });
      return { ok: false, error: msg };
    }
  }

  function stopVoice(reason = "") {
    if (screenActive) stopScreenShare("voice_stopped");
    voiceEpoch += 1;
    voiceActive = false;
    voiceReady = false;
    voicePhase = "idle";
    voiceLevel = 0;
    voicePreReadyQueue = [];
    voiceAssistantBuf = "";
    flushVoicePlayback();
    if (voiceMicStream) {
      for (const track of voiceMicStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      voiceMicStream = null;
    }
    if (voiceMicNode) {
      try { voiceMicNode.disconnect(); } catch {}
      voiceMicNode = null;
    }
    if (voiceMicSource) {
      try { voiceMicSource.disconnect(); } catch {}
      voiceMicSource = null;
    }
    if (voiceMicCtx && voiceMicCtx.state !== "closed") {
      voiceMicCtx.close().catch(() => {});
    }
    voiceMicCtx = null;
    if (voicePlayCtx && voicePlayCtx.state !== "closed") {
      voicePlayCtx.close().catch(() => {});
    }
    voicePlayCtx = null;
    if (voiceWs) {
      const ws = voiceWs;
      voiceWs = null;
      try { ws.close(1000, "client_stop"); } catch {}
    }
    emitVoiceState({ event: "stopped", ...(reason ? { reason } : {}) });
  }

  async function startVoice(opts = {}) {
    if (voiceActive) return { ok: true, alreadyActive: true };
    if (!cachedStatus) await refreshStatus();
    if (!cachedStatus?.realtime?.configured) {
      const errMsg = "实时双工语音模型未配置";
      emitVoiceState({ event: "error", message: errMsg });
      return { ok: false, error: "REALTIME_UNCONFIGURED", message: errMsg };
    }
    const epoch = ++voiceEpoch;
    voiceActive = true;
    voiceReady = false;
    voicePhase = "connecting";
    voiceAssistantBuf = "";
    voicePreReadyQueue = [];
    emitVoiceState({ event: "connecting" });

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      voicePlayCtx = new AudioCtx({ sampleRate: 24000, latencyHint: "interactive" });
      await voicePlayCtx.resume().catch(() => {});
      if (epoch !== voiceEpoch) {
        stopVoice();
        return { ok: false, error: "CANCELLED" };
      }

      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${location.host}/api/duplex/ws`);
      ws.binaryType = "arraybuffer";
      voiceWs = ws;

      ws.addEventListener("message", (ev) => {
        if (epoch !== voiceEpoch) return;
        let msg;
        try {
          msg = JSON.parse(String(ev.data || "{}"));
        } catch {
          return;
        }
        if (msg.type === "ready") {
          voiceReady = true;
          voicePhase = "listening";
          if (typeof msg.generation === "number") voiceGeneration = msg.generation;
          for (const chunk of voicePreReadyQueue) {
            if (ws.readyState === WebSocket.OPEN) ws.send(chunk);
          }
          voicePreReadyQueue = [];
          emitVoiceState({ event: "ready", model: msg.model, voice: msg.voice });
          if (screenActive) captureAndSendScreenFrame(true);
        } else if (msg.type === "frame_decision") {
          const d = msg.decision;
          if (d) {
            if (d.accepted) screenStats.accepted += 1;
            else screenStats.dropped += 1;
            if (typeof d.diffRatio === "number") screenStats.lastDiffRatio = d.diffRatio;
            emitScreenState({ event: "frame_decision", decision: d });
          }
        } else if (msg.type === "tool_call_start") {
          emitVoiceState({ event: "tool_call_start", name: msg.name, callId: msg.callId, args: msg.args });
        } else if (msg.type === "tool_call_end") {
          emitVoiceState({
            event: "tool_call_end",
            name: msg.name,
            callId: msg.callId,
            blocked: Boolean(msg.blocked),
            isError: Boolean(msg.isError),
            summary: msg.summary || "",
          });
        } else if (msg.type === "barge_in" || msg.type === "interrupt") {
          if (typeof msg.generation === "number") voiceGeneration = msg.generation;
          else voiceGeneration += 1;
          voiceAssistantBuf = "";
          voicePhase = "listening";
          flushVoicePlayback();
          emitVoiceState({ event: "interrupt", reason: msg.reason });
        } else if (msg.type === "speech_stopped") {
          voicePhase = "thinking";
          emitVoiceState({ event: "speech_stopped" });
        } else if (msg.type === "user_transcript") {
          emitVoiceState({ event: "user_transcript", text: msg.text, isFinal: Boolean(msg.isFinal) });
        } else if (msg.type === "assistant_transcript_delta") {
          voiceAssistantBuf += msg.delta || "";
          emitVoiceState({ event: "assistant_transcript_delta", delta: msg.delta || "", text: voiceAssistantBuf });
        } else if (msg.type === "assistant_transcript_done") {
          const text = msg.text || voiceAssistantBuf;
          voiceAssistantBuf = "";
          emitVoiceState({ event: "assistant_transcript_done", text });
        } else if (msg.type === "audio_delta") {
          voicePhase = "speaking";
          playPcm24Base64(msg.audio, msg.generation);
          emitVoiceState({ event: "audio_delta" });
        } else if (msg.type === "response_done") {
          voicePhase = "listening";
          emitVoiceState({ event: "response_done", status: msg.status });
        } else if (msg.type === "error") {
          emitVoiceState({ event: "error", message: msg.message || msg.code || "实时语音错误" });
        }
      });

      ws.addEventListener("close", () => {
        if (epoch === voiceEpoch && voiceActive) {
          stopVoice("closed");
        }
      });

      ws.addEventListener("error", () => {
        if (epoch === voiceEpoch) {
          emitVoiceState({ event: "error", message: "实时双工 WebSocket 连接失败" });
        }
      });

      if (!opts.skipMic && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        if (epoch !== voiceEpoch) {
          for (const t of stream.getTracks()) t.stop();
          return { ok: false, error: "CANCELLED" };
        }
        voiceMicStream = stream;
        const micCtx = new AudioCtx({ sampleRate: 16000, latencyHint: "interactive" });
        voiceMicCtx = micCtx;
        await micCtx.audioWorklet.addModule("/duplex-mic-worklet.js");
        if (epoch !== voiceEpoch) {
          stopVoice();
          return { ok: false, error: "CANCELLED" };
        }
        voiceMicSource = micCtx.createMediaStreamSource(stream);
        voiceMicNode = new AudioWorkletNode(micCtx, "lingxi-duplex-mic");
        voiceMicNode.port.onmessage = (e) => {
          if (epoch !== voiceEpoch || !voiceActive) return;
          const payload = e.data;
          if (!payload?.pcm) return;
          voiceLevel = payload.level || 0;
          const buf = payload.pcm.buffer;
          if (voiceReady && ws.readyState === WebSocket.OPEN) {
            ws.send(buf);
          } else if (voicePreReadyQueue.length < 30) {
            voicePreReadyQueue.push(buf);
          }
        };
        const silent = micCtx.createGain();
        silent.gain.value = 0;
        voiceMicSource.connect(voiceMicNode).connect(silent).connect(micCtx.destination);
        await micCtx.resume().catch(() => {});
        const track = stream.getAudioTracks()[0];
        if (track) {
          track.onended = () => {
            if (epoch === voiceEpoch) {
              emitVoiceState({ event: "error", message: "麦克风已断开" });
              stopVoice("mic_ended");
            }
          };
        }
      }

      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      stopVoice("start_failed");
      emitVoiceState({ event: "error", message: msg });
      return { ok: false, error: msg };
    }
  }

  function interruptVoice(reason = "ui_barge_in") {
    voiceGeneration += 1;
    voiceAssistantBuf = "";
    flushVoicePlayback();
    if (voiceWs && voiceWs.readyState === WebSocket.OPEN) {
      voiceWs.send(JSON.stringify({ type: "interrupt", reason }));
      emitVoiceState({ event: "interrupt", reason });
      return Promise.resolve({ ok: true, via: "ws" });
    }
    return interrupt(reason);
  }

  function sendVoiceText(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || !voiceWs || voiceWs.readyState !== WebSocket.OPEN) return false;
    voiceWs.send(JSON.stringify({ type: "text", text: trimmed }));
    return true;
  }

  refreshStatus();
  refreshOrchestrator();

  return {
    getStatus: () => cachedStatus,
    getOrchestratorState: () => cachedOrchestrator,
    isPromptActive: () => activePromptCount > 0,
    isRealtimeConfigured: () => Boolean(cachedStatus?.realtime?.configured),
    isVoiceActive: () => voiceActive,
    getVoiceState,
    startVoice,
    stopVoice,
    interruptVoice,
    sendVoiceText,
    isScreenActive: () => screenActive,
    getScreenState,
    startScreenShare,
    stopScreenShare,
    refreshStatus,
    refreshOrchestrator,
    probeOrchestratorAdapters,
    createOrchestratorTask,
    updateOrchestratorTask,
    deleteOrchestratorTask,
    previewOrchestratorDispatch,
    confirmOrchestratorDispatch,
    openOrchestratorDispatchPreview,
    closeOrchestratorDispatchModal,
    setOrchestratorFilter,
    getOrchestratorFilter: () => activeAssigneeFilter,
    clearOrchestratorError,
    formatOrchestratorError,
    getProjectBoardStats,
    renderProjectBoardSummaryHtml,
    renderProjectBoardBadgeHtml,
    patchProjectBoardSummaries,
    renderOrchestratorPanelHtml,
    patchOrchestratorPanel,
    setTheme,
    sendPrompt,
    interrupt,
    observe,
    act,
    proposeHabit,
    confirmHabit,
    deleteHabit,
    loadSharedProjects,
    saveSharedProjects,
    loadSharedLogs,
    saveSharedLogs,
  };
}
