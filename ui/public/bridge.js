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

export function createLingxiBridge(hooks = {}) {
  let cachedStatus = null;
  let cachedOrchestrator = {
    tasks: [],
    counts: { queued: 0, running: 0, blocked: 0, done: 0 },
    adapters: [],
    updatedAt: null,
  };
  let pendingApprovalId = null;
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
    if (res.ok) await refreshOrchestrator();
    return data;
  }

  async function updateOrchestratorTask(id, patch) {
    const res = await fetch(`/api/orchestrator/tasks/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch || {}),
    });
    const data = await res.json();
    if (res.ok) await refreshOrchestrator();
    return data;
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

  refreshStatus();
  refreshOrchestrator();

  return {
    getStatus: () => cachedStatus,
    getOrchestratorState: () => cachedOrchestrator,
    isPromptActive: () => activePromptCount > 0,
    refreshStatus,
    refreshOrchestrator,
    probeOrchestratorAdapters,
    createOrchestratorTask,
    updateOrchestratorTask,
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
