const BUILD_STAMP = "lingxi-island v0.1+53348ab";
console.info(`[Lingxi] ${BUILD_STAMP}`);

const islandEl = document.getElementById("island");
const bodyEl = document.body;

const btnExpand = document.getElementById("btn-expand");
const btnIdleMic = document.getElementById("btn-idle-mic");
const btnActiveStop = document.getElementById("btn-active-stop");
const btnCollapse = document.getElementById("btn-collapse");

const activeStatusEl = document.getElementById("active-status");
const activeSubEl = document.getElementById("active-sub");

const utilTheme = document.getElementById("util-theme");
const utilSettings = document.getElementById("util-settings");
const utilProbe = document.getElementById("util-probe");
const btnEnterConsole = document.getElementById("btn-enter-console");
const utilPin = document.getElementById("util-pin");

const popoverTheme = document.getElementById("popover-theme");
const themeChips = Array.from(document.querySelectorAll(".theme-chip"));

const drawerMainView = document.getElementById("drawer-main-view");
const panelSettings = document.getElementById("panel-settings");
const panelHealth = document.getElementById("panel-health");
const btnSettingsBack = document.getElementById("btn-settings-back");
const btnHealthBack = document.getElementById("btn-health-back");
const btnHealthRefresh = document.getElementById("btn-health-refresh");
const healthListEl = document.getElementById("health-list");

const settingModelSelect = document.getElementById("setting-model-select");
const btnSettingMode = document.getElementById("btn-setting-mode");
const btnToggleDesktopControl = document.getElementById("btn-toggle-desktop-control");
const btnToggleAutohide = document.getElementById("btn-toggle-autohide");
const settingShellMode = document.getElementById("setting-shell-mode");

const toastEl = document.getElementById("island-toast");

const confirmCard = document.getElementById("island-confirm-card");
const confirmTitle = document.getElementById("confirm-title");
const confirmBadge = document.getElementById("confirm-badge");
const confirmBody = document.getElementById("confirm-body");
const btnConfirmReject = document.getElementById("btn-confirm-reject");
const btnConfirmAccept = document.getElementById("btn-confirm-accept");

const chatCard = document.getElementById("chat-card");
const chatQuiet = document.getElementById("chat-quiet");
const chatMessages = document.getElementById("chat-messages");
const chatReply = document.getElementById("chat-reply");
const btnChatToggle = document.getElementById("btn-chat-toggle");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const btnChatSend = document.getElementById("btn-chat-send");

const btnModeSilent = document.getElementById("btn-mode-silent");
const btnModeChat = document.getElementById("btn-mode-chat");
const btnBottomVoice = document.getElementById("btn-bottom-voice");

let currentState = "idle";
let currentDrawerView = "main"; // "main" | "settings" | "health"
let returnToState = "idle";
let idleShrinkTimer = null;
let toastTimer = null;
let llmConfigured = false;
let isPinned = true;
let workMode = loadPref("lingxi.workMode", "silent") === "chat" ? "chat" : "silent";
let autoHideEnabled = loadPref("lingxi.autoHide", "false") === "true";
let lastAdapters = [];
let pendingConfirm = null; // { kind: "dispatch" | "approval", id: string }

function loadPref(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function savePref(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage quota errors
  }
}

function showToast(text, durationMs = 2400) {
  if (!toastEl) return;
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, durationMs);
}

function closeThemePopover() {
  if (!popoverTheme) return;
  popoverTheme.hidden = true;
  utilTheme?.setAttribute("aria-expanded", "false");
  utilTheme?.classList.remove("is-active");
}

function setDrawerView(nextView) {
  currentDrawerView = nextView;
  closeThemePopover();

  if (drawerMainView) drawerMainView.hidden = nextView !== "main";
  if (panelSettings) panelSettings.hidden = nextView !== "settings";
  if (panelHealth) panelHealth.hidden = nextView !== "health";

  utilSettings?.setAttribute("aria-expanded", String(nextView === "settings"));
  utilSettings?.classList.toggle("is-active", nextView === "settings");
  utilProbe?.setAttribute("aria-expanded", String(nextView === "health"));
  utilProbe?.classList.toggle("is-active", nextView === "health");

  if (nextView === "settings") {
    fetchModels();
  } else if (nextView === "health") {
    fetchAdapters(true);
  }

  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

function setState(nextState, opts = {}) {
  const { statusText, subText, autoReturn = false } = opts;
  clearTimeout(idleShrinkTimer);
  currentState = nextState;
  islandEl.dataset.state = nextState;
  bodyEl.dataset.state = nextState;

  if (nextState === "idle") {
    closeThemePopover();
  }

  if (statusText && activeStatusEl) activeStatusEl.textContent = statusText;
  if (subText && activeSubEl) activeSubEl.textContent = subText;

  if (nextState === "active" && autoReturn) {
    idleShrinkTimer = setTimeout(() => {
      if (currentState === "active") {
        setState(returnToState === "drawer" ? "drawer" : "idle");
      }
    }, 2000);
  }
}

function markActive(statusText, subText = "实时双工流运行中") {
  if (currentState !== "active") {
    returnToState = currentState;
  }
  setState("active", { statusText, subText, autoReturn: false });
}

function scheduleIdleShrink() {
  clearTimeout(idleShrinkTimer);
  if (currentState !== "active") return;
  idleShrinkTimer = setTimeout(() => {
    if (currentState === "active") {
      setState(returnToState === "drawer" ? "drawer" : "idle");
    }
  }, 2000);
}

function applyWorkMode(nextMode) {
  workMode = nextMode === "chat" ? "chat" : "silent";
  savePref("lingxi.workMode", workMode);
  if (chatCard) chatCard.dataset.mode = workMode;

  const isChat = workMode === "chat";
  btnModeSilent?.classList.toggle("is-active", !isChat);
  btnModeSilent?.setAttribute("aria-selected", String(!isChat));
  btnModeChat?.classList.toggle("is-active", isChat);
  btnModeChat?.setAttribute("aria-selected", String(isChat));

  if (btnSettingMode) {
    btnSettingMode.textContent = isChat ? "Chat 聊天" : "静默工作";
    btnSettingMode.setAttribute("aria-pressed", String(isChat));
  }

  if (chatMessages) {
    chatMessages.hidden = !isChat || chatMessages.children.length === 0;
  }
  if (chatReply && isChat) {
    chatReply.hidden = true;
  }
  if (chatQuiet) {
    chatQuiet.textContent = isChat ? "Chat 模式 · 记录同步指挥台" : "静默工作 · 随时吩咐";
  }
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

function applyAutoHide(enabled) {
  autoHideEnabled = Boolean(enabled);
  savePref("lingxi.autoHide", autoHideEnabled);
  if (btnToggleAutohide) {
    btnToggleAutohide.setAttribute("aria-pressed", String(autoHideEnabled));
    btnToggleAutohide.textContent = autoHideEnabled ? "已开启" : "关闭";
  }
}

function appendChatMessage(role, text) {
  if (!chatMessages) return;
  const item = document.createElement("div");
  item.className = `chat-msg ${role === "user" ? "user" : "assistant"}`;
  item.textContent = String(text ?? "").trim();
  chatMessages.appendChild(item);
  while (chatMessages.children.length > 40) {
    chatMessages.removeChild(chatMessages.firstChild);
  }
  if (workMode === "chat") {
    chatMessages.hidden = false;
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function applyThemeHighlight(themeId) {
  bodyEl.dataset.theme = themeId;
  for (const chip of themeChips) {
    chip.classList.toggle("is-active", chip.dataset.themeId === themeId);
  }
}

function updateAdapterDots(adapters) {
  if (!Array.isArray(adapters)) return;
  lastAdapters = adapters;
  const map = {
    codex: { id: "ad-codex", label: "Codex" },
    antigravity: { id: "ad-antigravity", label: "AGY" },
    dsh: { id: "ad-dsh", label: "DSH" },
  };
  for (const item of adapters) {
    const meta = map[item.id];
    if (!meta) continue;
    const el = document.getElementById(meta.id);
    if (!el) continue;
    const health = item.health || "standby";
    el.dataset.health = health;
    el.title = `${meta.label}：${item.summary || health}`;
  }
  if (currentDrawerView === "health") {
    renderHealthList(adapters);
  }
}

function getPairingGuide(adapter) {
  const id = adapter.id;
  const health = adapter.health || "standby";
  const channel = adapter.channelStatus || "";
  if (id === "antigravity") {
    if (channel === "live-authorized") {
      return "已实连本机 agy.exe：支持预览确认后在独立 worktree 分支执行。";
    }
    return "配对引导：确认 agy.exe 已加入 PATH，或设置环境变量 ANTIGRAVITY_CLI 后点「重检」。";
  }
  if (id === "codex") {
    if (channel === "live-authorized") {
      return "已实连本机 codex CLI：支持预览确认后自动派单执行。";
    }
    return "配对引导：安装 Codex CLI 加入 PATH 或设置 CODEX_BIN 后点「重检」；当前仅作只读演练。";
  }
  if (id === "dsh") {
    if (health === "ready") {
      return "本地 DSH 通道在线，可正常协同探测。";
    }
    return "配对引导：启动本地 DSH 服务或设置环境变量 DSH_ENDPOINT 后点「重检」。";
  }
  return "保持只读探测；安装对应 CLI 后点「重检」即可自动识别。";
}

function renderHealthList(adapters) {
  if (!healthListEl) return;
  healthListEl.innerHTML = "";
  if (!Array.isArray(adapters) || adapters.length === 0) {
    const empty = document.createElement("div");
    empty.className = "health-empty";
    empty.textContent = "暂未获取到适配器信息";
    healthListEl.appendChild(empty);
    return;
  }

  const labelMap = {
    codex: "Codex",
    antigravity: "Antigravity (AGY)",
    dsh: "DSH",
  };
  const badgeTextMap = {
    ready: "已就绪",
    busy: "运行中",
    error: "异常",
    standby: "待配对",
  };

  for (const item of adapters) {
    const card = document.createElement("div");
    card.className = "health-card";

    const top = document.createElement("div");
    top.className = "health-card-top";

    const name = document.createElement("span");
    name.className = "health-name";
    name.textContent = labelMap[item.id] || item.name || item.id;

    const health = item.health || "standby";
    const badge = document.createElement("span");
    badge.className = "health-badge";
    badge.dataset.health = health;
    badge.textContent = item.channelStatus === "live-authorized" ? "实连就绪" : (badgeTextMap[health] || health);

    top.appendChild(name);
    top.appendChild(badge);

    const summary = document.createElement("div");
    summary.className = "health-summary";
    summary.textContent = item.summary || "等待探测结果";

    const guide = document.createElement("div");
    guide.className = "health-guide";
    guide.textContent = getPairingGuide(item);

    card.appendChild(top);
    card.appendChild(summary);
    card.appendChild(guide);
    healthListEl.appendChild(card);
  }
}

function showConfirmCard({ kind, id, title, badge, body, acceptLabel }) {
  if (!confirmCard) return;
  pendingConfirm = { kind, id };
  if (confirmTitle) confirmTitle.textContent = title;
  if (confirmBadge) confirmBadge.textContent = badge;
  if (confirmBody) confirmBody.textContent = body;
  if (btnConfirmAccept) btnConfirmAccept.textContent = acceptLabel;
  confirmCard.hidden = false;
  setState("drawer");
  setDrawerView("main");
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

function hideConfirmCard() {
  pendingConfirm = null;
  if (confirmCard) confirmCard.hidden = true;
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

async function fetchStatus() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) return;
    const data = await res.json();
    llmConfigured = Boolean(data.llm?.configured);
    if (data.theme) applyThemeHighlight(data.theme);
  } catch {
    // Ignore transient fetch errors
  }
}

async function fetchModels() {
  if (!settingModelSelect) return;
  try {
    const res = await fetch("/api/llm/models");
    if (!res.ok) return;
    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models : [];
    const current = data.currentModel || "";
    settingModelSelect.innerHTML = "";
    if (models.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "未配置模型（离线 stub）";
      settingModelSelect.appendChild(opt);
      return;
    }
    for (const m of models) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.free ? `${m.name || m.id} (免费)` : (m.name || m.id);
      if (m.id === current) opt.selected = true;
      settingModelSelect.appendChild(opt);
    }
  } catch {
    // Ignore
  }
}

async function fetchTheme() {
  try {
    const res = await fetch("/api/ui/theme");
    if (!res.ok) return;
    const data = await res.json();
    if (data.theme) applyThemeHighlight(data.theme);
  } catch {
    // Ignore
  }
}

async function fetchPermissions() {
  try {
    const res = await fetch("/api/permissions");
    if (!res.ok) return;
    const data = await res.json();
    const enabled = Boolean(data.fullDesktopControl);
    if (btnToggleDesktopControl) {
      btnToggleDesktopControl.setAttribute("aria-pressed", String(enabled));
      btnToggleDesktopControl.textContent = enabled ? "已开启" : "白名单";
    }
  } catch {
    // Ignore
  }
}

async function fetchAdapters(refresh = false) {
  try {
    const url = refresh ? "/api/orchestrator/adapters?refresh=1" : "/api/orchestrator/adapters";
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    updateAdapterDots(data.adapters);
    if (refresh && Array.isArray(data.adapters)) {
      const readyCount = data.adapters.filter((a) => a.health === "ready").length;
      showToast(`体检完成：${readyCount}/${data.adapters.length} 个通道就绪`);
    }
  } catch {
    if (refresh) showToast("体检失败：请确认本地服务 18765 在线");
  }
}

function connectSse() {
  if (typeof EventSource === "undefined") return;
  const es = new EventSource("/api/events");

  es.addEventListener("theme_changed", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      if (payload.theme) applyThemeHighlight(payload.theme);
    } catch {
      // Ignore
    }
  });

  es.addEventListener("llm_updated", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      if (payload.model && settingModelSelect) {
        settingModelSelect.value = payload.model;
      }
    } catch {
      // Ignore
    }
  });

  es.addEventListener("orchestrator_updated", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      if (Array.isArray(payload.adapters)) updateAdapterDots(payload.adapters);
    } catch {
      // Ignore
    }
  });

  es.addEventListener("orchestrator_dispatch_draft", (ev) => {
    try {
      const draft = JSON.parse(ev.data);
      if (!draft?.draftId) return;
      const target = draft.adapterId || draft.assignee || "助手";
      const preview = [
        `目标通道：${target} (${draft.mode || "dry-run"})`,
        draft.title ? `任务：${draft.title}` : "",
        draft.payloadText ? `\n${draft.payloadText}` : "",
      ].filter(Boolean).join("\n");
      showConfirmCard({
        kind: "dispatch",
        id: draft.draftId,
        title: `派单确认 → ${target}`,
        badge: draft.mode === "live" ? "实连执行" : "预览确认",
        body: preview,
        acceptLabel: "确认派单",
      });
    } catch {
      // Ignore
    }
  });

  es.addEventListener("orchestrator_dispatch_result", (ev) => {
    try {
      const res = JSON.parse(ev.data);
      if (pendingConfirm?.kind === "dispatch" && (!res.draftId || res.draftId === pendingConfirm.id)) {
        hideConfirmCard();
      }
      if (res.confirmed) {
        showToast("已派发到后台通道执行");
      }
    } catch {
      // Ignore
    }
  });

  es.addEventListener("approval_required", (ev) => {
    try {
      const rec = JSON.parse(ev.data);
      if (!rec?.id) return;
      const detail = [
        `命令：${rec.command || ""}`,
        rec.targetWindow ? `窗口：${rec.targetWindow}` : "",
        rec.reason ? `原因：${rec.reason}` : "",
      ].filter(Boolean).join("\n");
      showConfirmCard({
        kind: "approval",
        id: rec.id,
        title: "高危操作确认",
        badge: "安全闸门",
        body: detail,
        acceptLabel: "确认放行",
      });
    } catch {
      // Ignore
    }
  });

  es.addEventListener("duplex_event", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      const phase = payload.event?.phase || payload.stats?.phase;
      if (phase === "thinking") {
        markActive("正在思考…", "处理当前指令");
      } else if (phase === "listening") {
        markActive("正在聆听…", "语音活动态");
      } else if (phase === "speaking") {
        markActive("正在回应…", "可随时打断");
      } else if (phase === "idle") {
        scheduleIdleShrink();
      }
    } catch {
      // Ignore
    }
  });

  es.addEventListener("duplex_keyframe", () => {
    markActive("正在看屏幕", "已捕获关键帧变化");
    scheduleIdleShrink();
  });

  es.addEventListener("permissions_updated", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      if (btnToggleDesktopControl) {
        const enabled = Boolean(payload.fullDesktopControl);
        btnToggleDesktopControl.setAttribute("aria-pressed", String(enabled));
        btnToggleDesktopControl.textContent = enabled ? "已开启" : "白名单";
      }
    } catch {
      // Ignore
    }
  });
}

// Event wiring
const nativeApi = window.lingxiDesktop?.isNative ? window.lingxiDesktop : null;
let suppressNextExpandClick = false;

btnExpand?.addEventListener("click", () => {
  if (suppressNextExpandClick) {
    suppressNextExpandClick = false;
    return;
  }
  setState("drawer");
});
btnCollapse?.addEventListener("click", () => setState("idle"));

function triggerVoicePreview() {
  markActive("正在看屏幕", "语音与实时状态已开启，点击右侧停止");
  scheduleIdleShrink();
}

btnIdleMic?.addEventListener("click", (e) => {
  e.stopPropagation();
  triggerVoicePreview();
});
btnBottomVoice?.addEventListener("click", triggerVoicePreview);

btnActiveStop?.addEventListener("click", async () => {
  try {
    await fetch("/api/duplex/interrupt", { method: "POST" });
  } catch {
    // Ignore
  }
  setState(returnToState === "drawer" ? "drawer" : "idle");
});

utilTheme?.addEventListener("click", () => {
  const willOpen = popoverTheme.hidden;
  if (willOpen && currentDrawerView !== "main") {
    setDrawerView("main");
  }
  popoverTheme.hidden = !willOpen;
  utilTheme.setAttribute("aria-expanded", String(willOpen));
  utilTheme.classList.toggle("is-active", willOpen);
});

utilSettings?.addEventListener("click", () => {
  setDrawerView(currentDrawerView === "settings" ? "main" : "settings");
});

utilProbe?.addEventListener("click", () => {
  setDrawerView(currentDrawerView === "health" ? "main" : "health");
});

btnSettingsBack?.addEventListener("click", () => setDrawerView("main"));
btnHealthBack?.addEventListener("click", () => setDrawerView("main"));
btnHealthRefresh?.addEventListener("click", () => fetchAdapters(true));

btnEnterConsole?.addEventListener("click", () => {
  if (nativeApi?.openConsole) {
    nativeApi.openConsole();
  } else {
    window.open("/", "_blank", "noopener");
  }
});

for (const chip of themeChips) {
  chip.addEventListener("click", async () => {
    const themeId = chip.dataset.themeId;
    if (!themeId) return;
    try {
      const res = await fetch("/api/ui/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: themeId }),
      });
      if (res.ok) {
        applyThemeHighlight(themeId);
        showToast(`已切换皮肤：${chip.textContent}`);
        closeThemePopover();
      }
    } catch {
      showToast("切换皮肤失败");
    }
  });
}

settingModelSelect?.addEventListener("change", async () => {
  const nextModel = settingModelSelect.value;
  if (!nextModel) return;
  try {
    const res = await fetch("/api/llm/model", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: nextModel }),
    });
    if (res.ok) {
      showToast(`已切换模型：${nextModel}`);
    } else {
      showToast("切换模型失败");
    }
  } catch {
    showToast("切换模型失败");
  }
});

btnSettingMode?.addEventListener("click", () => {
  applyWorkMode(workMode === "chat" ? "silent" : "chat");
  showToast(workMode === "chat" ? "已切换至 Chat 聊天模式" : "已切换至静默工作模式");
});

btnModeSilent?.addEventListener("click", () => applyWorkMode("silent"));
btnModeChat?.addEventListener("click", () => applyWorkMode("chat"));

btnToggleDesktopControl?.addEventListener("click", async () => {
  const currentlyOn = btnToggleDesktopControl.getAttribute("aria-pressed") === "true";
  const next = !currentlyOn;
  try {
    const res = await fetch("/api/permissions/desktop-control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    });
    if (res.ok) {
      btnToggleDesktopControl.setAttribute("aria-pressed", String(next));
      btnToggleDesktopControl.textContent = next ? "已开启" : "白名单";
      showToast(next ? "桌面总控制已开启" : "已切换为严格白名单模式");
    }
  } catch {
    showToast("更新权限开关失败");
  }
});

btnToggleAutohide?.addEventListener("click", () => {
  applyAutoHide(!autoHideEnabled);
  showToast(autoHideEnabled ? "已开启空闲自动隐藏偏好（下一步接入）" : "已关闭空闲自动隐藏");
});

utilPin?.addEventListener("click", () => {
  isPinned = !isPinned;
  utilPin.setAttribute("aria-pressed", String(isPinned));
  if (nativeApi?.setAlwaysOnTop) {
    nativeApi.setAlwaysOnTop(isPinned);
    showToast(isPinned ? "已开启窗口置顶" : "已取消窗口置顶");
  } else {
    showToast(isPinned ? "置顶偏好已开启（桌面壳启动时生效）" : "已取消置顶偏好");
  }
});

async function resolveConfirm(accepted) {
  if (!pendingConfirm) return;
  const { kind, id } = pendingConfirm;
  try {
    if (kind === "dispatch") {
      const res = await fetch("/api/orchestrator/dispatch/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId: id, confirmed: accepted }),
      });
      if (res.ok) {
        showToast(accepted ? "已确认派单，后台开始执行" : "已取消本次派单");
      } else {
        showToast("派单确认未生效或已过期");
      }
    } else if (kind === "approval") {
      const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved: accepted }),
      });
      if (res.ok) {
        showToast(accepted ? "已放行高危操作" : "已拒绝高危操作");
      }
    }
  } catch {
    showToast("确认请求发送失败");
  } finally {
    hideConfirmCard();
  }
}

btnConfirmAccept?.addEventListener("click", () => resolveConfirm(true));
btnConfirmReject?.addEventListener("click", () => resolveConfirm(false));

// Close floating theme popover on outside click; Escape returns to main view
document.addEventListener("click", (e) => {
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (popoverTheme && !popoverTheme.hidden && !target.closest("#popover-theme, #util-theme")) {
    closeThemePopover();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (popoverTheme && !popoverTheme.hidden) {
      closeThemePopover();
      return;
    }
    if (currentDrawerView !== "main") {
      setDrawerView("main");
      return;
    }
  }
  // Allow bare Space to trigger voice only when drawer is open and NOT typing in an input
  if (e.code === "Space" && currentState === "drawer" && currentDrawerView === "main") {
    const tag = document.activeElement?.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && tag !== "BUTTON") {
      e.preventDefault();
      triggerVoicePreview();
    }
  }
});

btnChatToggle?.addEventListener("click", () => {
  const collapsed = chatCard.classList.toggle("is-collapsed");
  btnChatToggle.setAttribute("aria-expanded", String(!collapsed));
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
});

chatForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = chatInput.value.trim();
  if (!prompt) return;

  btnChatSend.disabled = true;
  if (workMode === "chat") {
    appendChatMessage("user", prompt);
  }
  chatQuiet.textContent = "思考中…";
  chatInput.value = "";
  markActive("正在思考…", prompt);

  try {
    const mode = llmConfigured ? "live" : "stub";
    const res = await fetch("/api/session/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, mode }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      const replyText = String(data.assistantText || "已执行完成。").trim();
      if (workMode === "chat") {
        appendChatMessage("assistant", replyText);
        if (chatReply) chatReply.hidden = true;
      } else if (chatReply) {
        chatReply.textContent = replyText;
        chatReply.hidden = false;
      }
      chatQuiet.textContent = mode === "live" ? "已回复" : "已回复（离线 stub）";
      returnToState = "drawer";
    } else {
      const errMsg = `发送失败：${data.error || res.status}`;
      if (workMode === "chat") {
        appendChatMessage("assistant", errMsg);
      } else if (chatReply) {
        chatReply.textContent = errMsg;
        chatReply.hidden = false;
      }
      chatQuiet.textContent = "请求未完成";
    }
  } catch (err) {
    const errMsg = `网络错误：${err instanceof Error ? err.message : String(err)}`;
    if (workMode === "chat") {
      appendChatMessage("assistant", errMsg);
    } else if (chatReply) {
      chatReply.textContent = errMsg;
      chatReply.hidden = false;
    }
    chatQuiet.textContent = "连接异常";
  } finally {
    btnChatSend.disabled = false;
    scheduleIdleShrink();
  }
});

// Detect shell mode hint & wire native Electron transparency / click-through / drag
if (nativeApi) {
  document.documentElement.classList.add("is-native-island");
  document.body.classList.add("is-native-island");

  let ignoringMouse = true;
  let isDragging = false;
  let pointerActive = false;
  let dragMoved = false;
  let startScreenX = 0;
  let startScreenY = 0;
  let lastScreenX = 0;
  let lastScreenY = 0;

  const syncIgnoreMouse = (nextIgnore) => {
    const val = Boolean(nextIgnore);
    if (val === ignoringMouse) return;
    ignoringMouse = val;
    nativeApi.setIgnoreMouseEvents(val);
  };

  const reportHitRect = () => {
    const r = islandEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      nativeApi.setHitRect?.({
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      });
    }
  };
  window.__lingxiReportHitRect = reportHitRect;

  nativeApi.setIgnoreMouseEvents(true);
  reportHitRect();
  requestAnimationFrame(reportHitRect);
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => reportHitRect());
    ro.observe(islandEl);
  }
  islandEl.addEventListener("transitionend", reportHitRect);

  document.addEventListener(
    "mousemove",
    (e) => {
      if (isDragging || pointerActive) {
        syncIgnoreMouse(false);
        return;
      }
      const rect = islandEl.getBoundingClientRect();
      const pad = 6;
      const inside =
        e.clientX >= rect.left - pad &&
        e.clientX <= rect.right + pad &&
        e.clientY >= rect.top - pad &&
        e.clientY <= rect.bottom + pad;
      syncIgnoreMouse(!inside);
    },
    { passive: true },
  );

  document.addEventListener("mouseleave", () => {
    if (!isDragging && !pointerActive) {
      syncIgnoreMouse(true);
    }
  });

  // Smooth JS delta drag (never uses -webkit-app-region: drag, preserving click-through)
  islandEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    const inHeader = Boolean(target.closest(".drawer-header"));
    const inIdleMain = Boolean(target.closest(".idle-main"));
    const onButton = inHeader && Boolean(target.closest("button, a, input, select"));
    if ((!inHeader && !inIdleMain) || onButton) return;

    pointerActive = true;
    dragMoved = false;
    startScreenX = e.screenX;
    startScreenY = e.screenY;
    lastScreenX = e.screenX;
    lastScreenY = e.screenY;
    nativeApi.setDragging?.(true);
    syncIgnoreMouse(false);
  });

  window.addEventListener("pointermove", (e) => {
    if (!pointerActive) return;
    if (!dragMoved && Math.hypot(e.screenX - startScreenX, e.screenY - startScreenY) > 4) {
      dragMoved = true;
      isDragging = true;
      bodyEl.classList.add("is-dragging");
    }
    if (dragMoved) {
      const dx = e.screenX - lastScreenX;
      const dy = e.screenY - lastScreenY;
      lastScreenX = e.screenX;
      lastScreenY = e.screenY;
      if (dx !== 0 || dy !== 0) {
        nativeApi.moveBy(dx, dy);
      }
    }
  });

  const endDrag = () => {
    if (!pointerActive) return;
    const didMove = dragMoved;
    pointerActive = false;
    isDragging = false;
    dragMoved = false;
    bodyEl.classList.remove("is-dragging");
    nativeApi.setDragging?.(false);
    reportHitRect();
    if (didMove) {
      suppressNextExpandClick = true;
      setTimeout(() => {
        suppressNextExpandClick = false;
      }, 0);
    }
  };
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);

  nativeApi.onHostCommand?.((cmd) => {
    if (!cmd || typeof cmd !== "object") return;
    if (cmd.type === "set-state" && (cmd.value === "idle" || cmd.value === "drawer")) {
      setState(cmd.value);
    } else if (cmd.type === "toggle-drawer") {
      setState(currentState === "drawer" ? "idle" : "drawer");
    } else if (cmd.type === "pin-changed") {
      isPinned = Boolean(cmd.value);
      utilPin?.setAttribute("aria-pressed", String(isPinned));
    }
  });

  if (settingShellMode) {
    settingShellMode.textContent = "Native Host";
    nativeApi
      .getEnv?.()
      .then((env) => {
        if (env && settingShellMode) {
          const pct = Math.round((Number(env.scaleFactor) || 1) * 100);
          settingShellMode.textContent = `Native (DPI ${pct}%)`;
        }
      })
      .catch(() => {});
  }
} else if (settingShellMode) {
  const isStandalone = window.matchMedia?.("(display-mode: standalone)")?.matches || !window.menubar?.visible;
  settingShellMode.textContent = isStandalone ? "App 悬浮窗" : "Web 预览";
}

// Initial hydration
applyWorkMode(workMode);
applyAutoHide(autoHideEnabled);
fetchStatus();
fetchTheme();
fetchPermissions();
fetchModels();
fetchAdapters(false);
connectSse();
