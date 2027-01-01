const BUILD_STAMP = "lingxi-island v0.1+479b6aa";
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
const btnToggleAlwaysListen = document.getElementById("btn-toggle-always-listen");
const btnTogglePreemptive = document.getElementById("btn-toggle-preemptive");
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
let alwaysListenEnabled = loadPref("lingxi.alwaysListen", "true") === "true";
let preemptiveEnabled = loadPref("lingxi.preemptive", "true") === "true";
let autoHideEnabled = loadPref("lingxi.autoHide", "false") === "true";
let lastAdapters = [];
let pendingConfirm = null; // { kind: "dispatch" | "approval", id: string }
let confirmTarget = "drawer"; // "bubble" | "drawer"

// Offline ASR (SenseVoice-Small + Silero VAD) & 7x24 continuous silent standby state
const AUTO_EXEC_DELAY_MS = 2500;
const PREEMPTIVE_SPECULATE_DELAY_MS = 800;
let voiceActive = false;
let userSpeaking = false;
let voiceEpoch = 0;
let voiceReady = false;
let voiceWs = null;
let voiceStream = null;
let voiceMicCtx = null;
let voiceMicSource = null;
let voiceMicNode = null;
let voicePreReadyQueue = [];
let voiceFinalSegments = [];
let voicePartialText = "";
let voiceAutoExecTimer = null;
let voiceSpeculateTimer = null;
let lastPrewarmAt = 0;
let lastPrewarmText = "";
let activeSpeculateText = "";
let subtitleHideTimer = null;
let autoHideTimer = null;
let lastEscAt = 0;
let isHoveringIsland = false;
let activePromptController = null;
let promptInFlight = false;
let serverTaskActive = false;
let takeoverCooldownUntil = 0;
let lastVoiceSubmittedText = "";
let lastVoiceSubmittedAt = 0;
const VOICE_STOP_RE = /^(?:停|停下|停止|别动|不要动|取消|算了|不要了|中止)[。！!.,\s]*$/;
const VOICE_DEDUP_WINDOW_MS = 10_000;

function getCombinedTranscript() {
  return [...voiceFinalSegments, voicePartialText].filter(Boolean).join("").trim();
}

function pushSubtitle(payload) {
  clearTimeout(subtitleHideTimer);
  nativeApi?.updateSubtitle?.(payload);
}

function hideSubtitleAfter(delayMs) {
  clearTimeout(subtitleHideTimer);
  subtitleHideTimer = setTimeout(() => {
    nativeApi?.updateSubtitle?.({ visible: false });
  }, delayMs);
}

function showVisibleDropNotice(
  reasonCode,
  message,
  { fromVoice = true, promptPreview = "", source = "ui:prompt_ignored" } = {},
) {
  const notice = String(message || `指令未执行：${reasonCode || "未知原因"}`).trim();
  if (chatQuiet) chatQuiet.textContent = notice;
  showToast(notice, 2600);
  if (workMode === "silent") {
    pushSubtitle({ visible: true, phase: "status", text: notice });
    hideSubtitleAfter(2400);
  }
  try {
    fetch("/api/audit/client-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        reason: String(reasonCode || "UNKNOWN"),
        message: notice,
        fromVoice: Boolean(fromVoice),
        promptPreview: String(promptPreview || "").slice(0, 160),
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Non-fatal
  }
}

function cancelAutoHide() {
  clearTimeout(autoHideTimer);
  autoHideTimer = null;
}

function scheduleAutoHideIfIdle() {
  cancelAutoHide();
  if (!nativeApi || !autoHideEnabled) return;
  if (currentState !== "idle" || voiceActive || pendingConfirm || isHoveringIsland) return;
  autoHideTimer = setTimeout(() => {
    if (autoHideEnabled && currentState === "idle" && !voiceActive && !pendingConfirm && !isHoveringIsland) {
      nativeApi.hideIsland?.();
    }
  }, 4000);
}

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
    fetchLlmConfig();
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
    scheduleAutoHideIfIdle();
  } else {
    cancelAutoHide();
    nativeApi?.wakeIsland?.();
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

function setMicVisualActive(active) {
  btnIdleMic?.classList.toggle("is-listening", Boolean(active));
  btnBottomVoice?.classList.toggle("is-listening", Boolean(active));
}

function applyAlwaysListen(enabled, { startNow = false } = {}) {
  alwaysListenEnabled = Boolean(enabled);
  savePref("lingxi.alwaysListen", alwaysListenEnabled);
  if (btnToggleAlwaysListen) {
    btnToggleAlwaysListen.setAttribute("aria-pressed", String(alwaysListenEnabled));
    btnToggleAlwaysListen.textContent = alwaysListenEnabled ? "已开启" : "关闭";
  }
  if (!startNow) return;
  if (alwaysListenEnabled && !voiceActive && workMode === "silent") {
    startVoiceRecording({ silentStart: true });
  } else if (!alwaysListenEnabled && voiceActive) {
    stopVoiceRecording({ keepSubtitle: false });
  }
}

function applyPreemptive(enabled) {
  preemptiveEnabled = Boolean(enabled);
  savePref("lingxi.preemptive", preemptiveEnabled);
  if (btnTogglePreemptive) {
    btnTogglePreemptive.setAttribute("aria-pressed", String(preemptiveEnabled));
    btnTogglePreemptive.textContent = preemptiveEnabled ? "已开启" : "仅 L1 预热";
  }
  if (!preemptiveEnabled) {
    cancelSpeculation("preemptive_disabled");
  }
}

function triggerL1Prewarm(text) {
  const clean = String(text ?? "").trim();
  if (clean.length < 2 || promptInFlight || serverTaskActive || Date.now() < takeoverCooldownUntil) return;
  const now = Date.now();
  if (clean === lastPrewarmText && now - lastPrewarmAt < 4000) return;
  if (now - lastPrewarmAt < 1500 && clean.length - lastPrewarmText.length < 4) return;
  lastPrewarmAt = now;
  lastPrewarmText = clean;
  fetch("/api/cua/prewarm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: clean }),
  }).catch(() => {});
}

function triggerL2Speculation(text) {
  const clean = String(text ?? "").trim();
  if (
    !preemptiveEnabled ||
    promptInFlight ||
    serverTaskActive ||
    Date.now() < takeoverCooldownUntil ||
    clean.length < 4 ||
    VOICE_STOP_RE.test(clean)
  ) {
    return;
  }
  activeSpeculateText = clean;
  fetch("/api/cua/speculate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: clean }),
  }).catch(() => {});
}

function cancelSpeculation(reason = "client_cancel") {
  clearTimeout(voiceSpeculateTimer);
  voiceSpeculateTimer = null;
  if (activeSpeculateText) {
    activeSpeculateText = "";
    fetch("/api/cua/speculate/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }).catch(() => {});
  }
}

function applyAutoHide(enabled) {
  autoHideEnabled = Boolean(enabled);
  savePref("lingxi.autoHide", autoHideEnabled);
  if (btnToggleAutohide) {
    btnToggleAutohide.setAttribute("aria-pressed", String(autoHideEnabled));
    btnToggleAutohide.textContent = autoHideEnabled ? "已开启" : "关闭";
  }
  nativeApi?.setAutoHide?.(autoHideEnabled);
  if (autoHideEnabled) {
    scheduleAutoHideIfIdle();
  } else {
    cancelAutoHide();
    nativeApi?.wakeIsland?.();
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

function showConfirmCard({ kind, id, title, badge, body, acceptLabel, briefText }) {
  pendingConfirm = { kind, id };
  if (workMode === "silent" && currentState !== "drawer" && nativeApi) {
    confirmTarget = "bubble";
    pushSubtitle({
      visible: true,
      phase: "confirm",
      text: briefText || title,
      confirm: {
        acceptLabel: acceptLabel || "确认",
        rejectLabel: "取消",
      },
    });
    return;
  }
  if (!confirmCard) return;
  confirmTarget = "drawer";
  cancelAutoHide();
  nativeApi?.wakeIsland?.();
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
  const prevTarget = confirmTarget;
  pendingConfirm = null;
  confirmTarget = "drawer";
  if (confirmCard) confirmCard.hidden = true;
  if (prevTarget === "bubble") {
    pushSubtitle({ visible: false });
  }
  scheduleAutoHideIfIdle();
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

async function fetchStatus() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) return;
    const data = await res.json();
    llmConfigured = Boolean(data.llm?.configured);
    if (data.theme) applyThemeHighlight(data.theme);
    if (nativeApi && data.localAsr?.available && alwaysListenEnabled && !voiceActive && workMode === "silent") {
      startVoiceRecording({ silentStart: true });
    }
  } catch {
    // Ignore transient fetch errors
  }
}

const btnChannelMagpie = document.getElementById("btn-channel-magpie");
const btnChannelCustom = document.getElementById("btn-channel-custom");
const settingsMagpieBox = document.getElementById("settings-magpie-box");
const settingsCustomBox = document.getElementById("settings-custom-box");
const settingCustomProtocol = document.getElementById("setting-custom-protocol");
const settingProtocolGuide = document.getElementById("setting-protocol-guide");
const settingCustomUrl = document.getElementById("setting-custom-url");
const settingCustomKey = document.getElementById("setting-custom-key");
const settingKeyStatus = document.getElementById("setting-key-status");
const settingCustomModel = document.getElementById("setting-custom-model");
const customModelDatalist = document.getElementById("custom-model-datalist");
const customModelChips = document.getElementById("custom-model-chips");
const btnCustomFetchModels = document.getElementById("btn-custom-fetch-models");
const btnCustomTest = document.getElementById("btn-custom-test");
const btnCustomSave = document.getElementById("btn-custom-save");
const settingCustomFeedback = document.getElementById("setting-custom-feedback");

const PROTOCOL_GUIDES = {
  openai: {
    urlPlaceholder: "https://api.openai.com/v1",
    modelPlaceholder: "gpt-4o-mini / qwen-vl-max",
    tip: "填带 /v1 的地址（如 OpenAI、硅基流动、OneAPI、NewAPI 等）。控屏请选择带视觉/看图能力的模型。",
  },
  anthropic: {
    urlPlaceholder: "https://api.anthropic.com",
    modelPlaceholder: "claude-sonnet-4-5",
    tip: "填 Anthropic 官方或兼容代理地址（自动补 /v1/messages，使用 x-api-key）。推荐 Claude Sonnet 系列。",
  },
  gemini: {
    urlPlaceholder: "https://generativelanguage.googleapis.com/v1beta",
    modelPlaceholder: "gemini-2.5-flash",
    tip: "填 Google Gemini / 反重力标准协议地址（含 /v1beta，使用 x-goog-api-key）。Gemini Flash 速度快、看屏准。",
  },
};

let activeChannelMode = "magpie";
let savedCustomHasKey = false;
let savedCustomKeyMasked = "";

function updateProtocolGuide(protocol) {
  const guide = PROTOCOL_GUIDES[protocol] || PROTOCOL_GUIDES.openai;
  if (settingProtocolGuide) settingProtocolGuide.textContent = guide.tip;
  if (settingCustomUrl) settingCustomUrl.placeholder = guide.urlPlaceholder;
  if (settingCustomModel) settingCustomModel.placeholder = guide.modelPlaceholder;
}

function setChannelTab(channel) {
  activeChannelMode = channel === "custom" ? "custom" : "magpie";
  const isCustom = activeChannelMode === "custom";
  btnChannelMagpie?.classList.toggle("is-active", !isCustom);
  btnChannelCustom?.classList.toggle("is-active", isCustom);
  btnChannelMagpie?.setAttribute("aria-selected", String(!isCustom));
  btnChannelCustom?.setAttribute("aria-selected", String(isCustom));
  if (settingsMagpieBox) settingsMagpieBox.hidden = isCustom;
  if (settingsCustomBox) settingsCustomBox.hidden = !isCustom;
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

function setCustomFeedback(text, ok) {
  if (!settingCustomFeedback) return;
  if (!text) {
    settingCustomFeedback.hidden = true;
    settingCustomFeedback.textContent = "";
    return;
  }
  settingCustomFeedback.hidden = false;
  settingCustomFeedback.textContent = text;
  settingCustomFeedback.classList.toggle("is-ok", Boolean(ok));
  settingCustomFeedback.classList.toggle("is-err", !ok);
}

async function fetchLlmConfig() {
  try {
    const res = await fetch("/api/llm/config");
    if (!res.ok) return;
    const data = await res.json();
    setChannelTab(data.channel === "custom" ? "custom" : "magpie");
    const custom = data.custom || {};
    const protocol = custom.protocol || "openai";
    if (settingCustomProtocol) settingCustomProtocol.value = protocol;
    updateProtocolGuide(protocol);
    if (settingCustomUrl && !settingCustomUrl.matches(":focus")) {
      settingCustomUrl.value = custom.baseUrl || "";
    }
    if (settingCustomModel && !settingCustomModel.matches(":focus")) {
      settingCustomModel.value = custom.model || "";
    }
    savedCustomHasKey = Boolean(custom.hasApiKey);
    savedCustomKeyMasked = custom.apiKeyMasked || "";
    if (settingKeyStatus) {
      settingKeyStatus.textContent = savedCustomHasKey
        ? `已保存 (${savedCustomKeyMasked})`
        : "未保存";
      settingKeyStatus.classList.toggle("is-saved", savedCustomHasKey);
    }
  } catch {
    // Ignore transient errors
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

  es.addEventListener("ai_task_state", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      serverTaskActive = Boolean(payload.active);
      nativeApi?.setAiTaskState?.(serverTaskActive);
    } catch {
      // Ignore
    }
  });

  es.addEventListener("ai_cursor_action", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      nativeApi?.notifyAiCursorAction?.(payload);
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
        briefText: `派单确认 → ${target}：${draft.title || "执行任务"}`,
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
        briefText: `权限确认 · ${rec.command || "高危操作"}${rec.targetWindow ? ` (${rec.targetWindow})` : ""}${rec.reason ? ` — ${rec.reason}` : ""}`,
      });
    } catch {
      // Ignore
    }
  });

  es.addEventListener("approvals_cleared", () => {
    if (pendingConfirm?.kind === "approval") {
      hideConfirmCard();
    }
  });

  es.addEventListener("duplex_event", (ev) => {
    if (workMode === "silent") return;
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
    if (workMode === "silent") return;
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

function stopVoiceRecording({ keepSubtitle = false } = {}) {
  voiceEpoch += 1;
  voiceActive = false;
  userSpeaking = false;
  voiceReady = false;
  voicePreReadyQueue = [];
  clearTimeout(voiceAutoExecTimer);
  voiceAutoExecTimer = null;
  clearTimeout(voiceSpeculateTimer);
  voiceSpeculateTimer = null;
  setMicVisualActive(false);

  if (voiceMicNode) {
    try {
      voiceMicNode.port.onmessage = null;
      voiceMicNode.disconnect();
    } catch {
      // Ignore
    }
    voiceMicNode = null;
  }
  if (voiceMicSource) {
    try {
      voiceMicSource.disconnect();
    } catch {
      // Ignore
    }
    voiceMicSource = null;
  }
  if (voiceMicCtx) {
    try {
      voiceMicCtx.close();
    } catch {
      // Ignore
    }
    voiceMicCtx = null;
  }
  if (voiceStream) {
    try {
      for (const track of voiceStream.getTracks()) track.stop();
    } catch {
      // Ignore
    }
    voiceStream = null;
  }
  if (voiceWs) {
    try {
      if (voiceWs.readyState === WebSocket.OPEN || voiceWs.readyState === WebSocket.CONNECTING) {
        voiceWs.close(1000, "client_stop");
      }
    } catch {
      // Ignore
    }
    voiceWs = null;
  }

  if (!keepSubtitle) {
    pushSubtitle({ visible: false });
  }
}

async function commitVoiceTranscript({ stopMic = false } = {}) {
  clearTimeout(voiceAutoExecTimer);
  voiceAutoExecTimer = null;
  clearTimeout(voiceSpeculateTimer);
  voiceSpeculateTimer = null;
  const text = getCombinedTranscript();
  voiceFinalSegments = [];
  voicePartialText = "";
  userSpeaking = false;
  pushSubtitle({ visible: false });
  if (stopMic) {
    stopVoiceRecording({ keepSubtitle: false });
  }
  if (!text) {
    cancelSpeculation("empty_transcript");
    if (workMode === "chat") {
      setState(returnToState === "drawer" ? "drawer" : "idle");
    }
    return;
  }
  if (VOICE_STOP_RE.test(text)) {
    cancelSpeculation("voice_stop_word");
    await emergencyStop("voice_stop_word");
    return;
  }
  const now = Date.now();
  // Yield right after user moved the mouse to take over control — always surface visible hint + audit
  if (now < takeoverCooldownUntil) {
    cancelSpeculation("takeover_cooldown");
    const remainSec = Math.max(1, Math.ceil((takeoverCooldownUntil - now) / 1000));
    showVisibleDropNotice(
      "TAKEOVER_COOLDOWN",
      `刚手动接管鼠标（剩余 ${remainSec} 秒冷却），已拦截本次语音。`,
      { fromVoice: true, promptPreview: text, source: "ui:prompt_ignored" },
    );
    if (workMode === "chat") setState(returnToState === "drawer" ? "drawer" : "idle");
    return;
  }
  // Do NOT let ambient speech abort or restart an already-running desktop task — always surface visible hint + audit
  if (promptInFlight || serverTaskActive) {
    cancelSpeculation("prompt_in_flight");
    showVisibleDropNotice(
      "TASK_IN_FLIGHT",
      "上一条任务执行中，已拦截本次语音。",
      { fromVoice: true, promptPreview: text, source: "ui:prompt_ignored" },
    );
    return;
  }
  // Deduplicate identical repeated voice transcripts within 10s — always surface visible hint + audit
  if (text === lastVoiceSubmittedText && now - lastVoiceSubmittedAt < VOICE_DEDUP_WINDOW_MS) {
    cancelSpeculation("duplicate_voice_prompt");
    showVisibleDropNotice(
      "DUPLICATE_VOICE_PROMPT",
      "10秒内重复语音指令，已拦截。",
      { fromVoice: true, promptPreview: text, source: "ui:prompt_ignored" },
    );
    if (workMode === "chat") setState(returnToState === "drawer" ? "drawer" : "idle");
    return;
  }
  lastVoiceSubmittedText = text;
  lastVoiceSubmittedAt = now;
  // Clear client speculation tracker so server consumes the in-flight/ready plan without cancel
  activeSpeculateText = "";
  // Keep mic armed in 7x24 silent standby across commands
  await submitPrompt(text, { fromVoice: true });
}

function scheduleVoiceAutoExec() {
  clearTimeout(voiceAutoExecTimer);
  clearTimeout(voiceSpeculateTimer);
  voiceSpeculateTimer = null;
  if (userSpeaking) return;
  const text = getCombinedTranscript();
  if (!text) {
    cancelSpeculation("empty_transcript");
    pushSubtitle({ visible: false });
    return;
  }
  pushSubtitle({
    visible: true,
    phase: "transcript",
    text,
    countdownMs: AUTO_EXEC_DELAY_MS,
  });
  if (workMode === "chat") {
    if (activeStatusEl) activeStatusEl.textContent = text;
    if (activeSubEl) activeSubEl.textContent = "停顿 2.5 秒后自动执行（继续说话自动续听）";
  }
  if (
    preemptiveEnabled &&
    !promptInFlight &&
    !serverTaskActive &&
    Date.now() >= takeoverCooldownUntil &&
    !VOICE_STOP_RE.test(text) &&
    text.length >= 4
  ) {
    voiceSpeculateTimer = setTimeout(() => {
      voiceSpeculateTimer = null;
      triggerL2Speculation(text);
    }, PREEMPTIVE_SPECULATE_DELAY_MS);
  }
  voiceAutoExecTimer = setTimeout(() => {
    commitVoiceTranscript({ stopMic: false });
  }, AUTO_EXEC_DELAY_MS);
}

async function startVoiceRecording({ silentStart = false } = {}) {
  if (voiceActive) return;
  stopVoiceRecording({ keepSubtitle: false });

  const epoch = voiceEpoch;
  voiceActive = true;
  userSpeaking = false;
  voiceReady = false;
  voicePreReadyQueue = [];
  voiceFinalSegments = [];
  voicePartialText = "";
  setMicVisualActive(true);

  if (workMode === "silent") {
    returnToState = "idle";
    if (currentState !== "idle") {
      setState("idle");
    }
    if (!silentStart) {
      pushSubtitle({
        visible: true,
        phase: "listening",
        text: "静默收音已开启，直接说话",
      });
      hideSubtitleAfter(1200);
    }
  } else {
    cancelAutoHide();
    nativeApi?.wakeIsland?.();
    markActive("正在聆听…", "离线语音就绪后直接说话，停顿 2.5 秒自动执行");
    pushSubtitle({
      visible: true,
      phase: "listening",
      text: "正在聆听…",
    });
  }

  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("当前环境不支持麦克风录音");
    }
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/asr/ws`);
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
        for (const chunk of voicePreReadyQueue) {
          if (ws.readyState === WebSocket.OPEN) ws.send(chunk);
        }
        voicePreReadyQueue = [];
        if (workMode === "chat" && activeSubEl) {
          activeSubEl.textContent = "本机 SenseVoice 离线语音已就绪";
        }
      } else if (msg.type === "speech_started") {
        userSpeaking = true;
        clearTimeout(voiceAutoExecTimer);
        voiceAutoExecTimer = null;
        cancelSpeculation("user_resumed_speaking");
        clearTimeout(subtitleHideTimer);
        const cur = getCombinedTranscript();
        pushSubtitle({
          visible: true,
          phase: cur ? "transcript" : "listening",
          text: cur || "正在聆听…",
        });
      } else if (msg.type === "user_transcript" && msg.text) {
        if (msg.isFinal) {
          voiceFinalSegments.push(String(msg.text));
          voicePartialText = "";
        } else {
          voicePartialText = String(msg.text);
        }
        const combined = getCombinedTranscript();
        if (combined) {
          if (activeSpeculateText && combined !== activeSpeculateText) {
            cancelSpeculation("transcript_changed");
          }
          triggerL1Prewarm(combined);
          clearTimeout(subtitleHideTimer);
          pushSubtitle({
            visible: true,
            phase: "transcript",
            text: combined,
          });
          if (!userSpeaking) {
            scheduleVoiceAutoExec();
          }
        }
      } else if (msg.type === "speech_stopped") {
        userSpeaking = false;
        if (getCombinedTranscript()) {
          scheduleVoiceAutoExec();
        } else {
          pushSubtitle({ visible: false });
        }
      } else if (msg.type === "error") {
        const errText = msg.message || msg.code || "本机离线语音异常";
        pushSubtitle({ visible: true, phase: "error", text: errText });
        hideSubtitleAfter(2600);
        stopVoiceRecording({ keepSubtitle: true });
        setState(returnToState === "drawer" ? "drawer" : "idle");
      }
    });

    ws.addEventListener("close", () => {
      if (epoch === voiceEpoch && voiceActive) {
        const droppedDraft = getCombinedTranscript();
        stopVoiceRecording({ keepSubtitle: Boolean(droppedDraft) });
        if (droppedDraft) {
          voiceFinalSegments = [];
          voicePartialText = "";
          showVisibleDropNotice(
            "ASR_WS_CLOSED",
            "离线语音连接断开，请重试。",
            { fromVoice: true, promptPreview: droppedDraft, source: "ui:prompt_dropped" },
          );
        } else {
          setState(returnToState === "drawer" ? "drawer" : "idle");
        }
      }
    });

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
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    voiceStream = stream;

    const micCtx = new AudioCtx({ sampleRate: 16000, latencyHint: "interactive" });
    voiceMicCtx = micCtx;
    await micCtx.audioWorklet.addModule("/duplex-mic-worklet.js");
    if (epoch !== voiceEpoch) {
      stopVoiceRecording({ keepSubtitle: false });
      return;
    }
    voiceMicSource = micCtx.createMediaStreamSource(stream);
    voiceMicNode = new AudioWorkletNode(micCtx, "lingxi-duplex-mic");
    voiceMicNode.port.onmessage = (e) => {
      if (epoch !== voiceEpoch || !voiceActive) return;
      const pcm = e.data?.pcm;
      if (!pcm) return;
      const buf = pcm.buffer;
      if (voiceReady && ws.readyState === WebSocket.OPEN) {
        ws.send(buf);
      } else if (voicePreReadyQueue.length < 40) {
        voicePreReadyQueue.push(buf);
      }
    };
    voiceMicSource.connect(voiceMicNode);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const friendly = /NotFound|Requested device/i.test(detail)
      ? "未检测到麦克风，请检查系统录音设备"
      : /NotAllowed|Permission/i.test(detail)
        ? "麦克风权限被拒绝，请在系统设置中允许"
        : `语音启动失败：${detail}`;
    if (!silentStart) {
      pushSubtitle({ visible: true, phase: "error", text: friendly });
      hideSubtitleAfter(2800);
      showToast(friendly, 2800);
    }
    stopVoiceRecording({ keepSubtitle: !silentStart });
    if (workMode === "chat") {
      setState(returnToState === "drawer" ? "drawer" : "idle");
    }
  }
}

function toggleVoiceRecording() {
  if (voiceActive) {
    const taskRunning = Boolean(promptInFlight || serverTaskActive || activePromptController || pendingConfirm);
    const pendingDraft = getCombinedTranscript();
    if (!taskRunning && pendingDraft) {
      // Manual stop-mic with pending draft: submit immediately instead of discarding!
      void commitVoiceTranscript({ stopMic: true });
      return;
    }
    clearTimeout(voiceAutoExecTimer);
    voiceAutoExecTimer = null;
    clearTimeout(voiceSpeculateTimer);
    voiceSpeculateTimer = null;
    voiceFinalSegments = [];
    voicePartialText = "";
    cancelSpeculation("user_voice_off");

    if (taskRunning) {
      if (pendingDraft) {
        showVisibleDropNotice(
          "USER_STOP_MIC_DURING_TASK",
          "已停止当前任务并关闭语音（草稿未提交）。",
          { fromVoice: true, promptPreview: pendingDraft, source: "ui:prompt_dropped" },
        );
      }
      emergencyStop("user_voice_off");
    } else {
      stopVoiceRecording({ keepSubtitle: false });
      if (workMode === "silent") {
        pushSubtitle({ visible: true, phase: "idle", text: "已关闭语音" });
        hideSubtitleAfter(1000);
      } else {
        setState(returnToState === "drawer" ? "drawer" : "idle");
      }
    }
  } else {
    startVoiceRecording({ silentStart: false });
  }
}

async function emergencyStop(reason = "user_emergency_stop") {
  const stopReason = typeof reason === "string" ? reason : "user_emergency_stop";
  const hadWork = Boolean(
    voiceActive || promptInFlight || activePromptController || pendingConfirm || currentState === "active",
  );
  voiceFinalSegments = [];
  voicePartialText = "";
  lastVoiceSubmittedText = "";
  lastVoiceSubmittedAt = 0;
  cancelSpeculation(stopReason);
  if (pendingConfirm) {
    hideConfirmCard();
  }
  if (activePromptController) {
    try {
      activePromptController.abort();
    } catch {
      // Ignore
    }
    activePromptController = null;
  }
  promptInFlight = false;
  stopVoiceRecording({ keepSubtitle: false });
  try {
    await fetch("/api/duplex/interrupt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: stopReason }),
    });
  } catch {
    // Ignore
  }
  if (workMode === "silent") {
    if (currentState !== "idle") {
      setState("idle");
    }
    if (hadWork) {
      pushSubtitle({ visible: true, phase: "error", text: "已停止" });
      hideSubtitleAfter(1100);
    }
  } else {
    setState(returnToState === "drawer" ? "drawer" : "idle");
  }
}

btnIdleMic?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleVoiceRecording();
});
btnBottomVoice?.addEventListener("click", toggleVoiceRecording);
btnActiveStop?.addEventListener("click", emergencyStop);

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
      setChannelTab("magpie");
      showToast(`已切换号池模型：${nextModel}`);
    } else {
      showToast("切换模型失败");
    }
  } catch {
    showToast("切换模型失败");
  }
});

btnChannelMagpie?.addEventListener("click", async () => {
  setChannelTab("magpie");
  setCustomFeedback("", true);
  try {
    const res = await fetch("/api/llm/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "magpie" }),
    });
    if (res.ok) {
      showToast("已切换至 Magpie 号池通道");
    }
  } catch {
    // Ignore
  }
});

btnChannelCustom?.addEventListener("click", () => {
  setChannelTab("custom");
  updateProtocolGuide(settingCustomProtocol?.value || "openai");
});

function clearCustomModelChips() {
  if (!customModelChips) return;
  customModelChips.innerHTML = "";
  customModelChips.hidden = true;
}

function renderCustomModelChips(list) {
  if (!customModelChips) return;
  customModelChips.innerHTML = "";
  if (!Array.isArray(list) || list.length === 0) {
    customModelChips.hidden = true;
    return;
  }
  const current = (settingCustomModel?.value || "").trim();
  for (const m of list) {
    const id = String(m?.id || "").trim();
    if (!id) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "custom-model-chip";
    btn.textContent = m?.name && m.name !== id ? `${id}` : id;
    btn.title = m?.name || id;
    btn.classList.toggle("is-selected", id === current);
    btn.addEventListener("click", () => {
      if (settingCustomModel) settingCustomModel.value = id;
      for (const el of customModelChips.querySelectorAll(".custom-model-chip")) {
        el.classList.toggle("is-selected", el === btn);
      }
      setCustomFeedback(`已选择模型：${id}（点击「测试连通」或「保存并切换」）`, true);
    });
    customModelChips.appendChild(btn);
  }
  customModelChips.hidden = customModelChips.children.length === 0;
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
}

settingCustomProtocol?.addEventListener("change", () => {
  const p = settingCustomProtocol.value || "openai";
  updateProtocolGuide(p);
  clearCustomModelChips();
  setCustomFeedback("", true);
});

btnCustomFetchModels?.addEventListener("click", async () => {
  const protocol = settingCustomProtocol?.value || "openai";
  const baseUrl = (settingCustomUrl?.value || "").trim();
  const apiKey = (settingCustomKey?.value || "").trim();
  if (!/^https?:\/\//i.test(baseUrl)) {
    setCustomFeedback("请先填写正确的 http/https API 地址。", false);
    return;
  }
  btnCustomFetchModels.disabled = true;
  setCustomFeedback("正在拉取模型列表…", true);
  try {
    const res = await fetch("/api/llm/fetch-models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ protocol, baseUrl, ...(apiKey ? { apiKey } : {}) }),
    });
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok || data.ok === false) {
      clearCustomModelChips();
      const parts = [data.error, data.violation, data.message]
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean);
      const reason =
        parts.length > 0
          ? parts.join(" - ")
          : `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`;
      setCustomFeedback(`拉取失败：${reason}`, false);
      return;
    }
    const list = Array.isArray(data.models) ? data.models : [];
    if (customModelDatalist) {
      customModelDatalist.innerHTML = "";
      for (const m of list) {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.label = m.name || m.id;
        customModelDatalist.appendChild(opt);
      }
    }
    if (list.length > 0) {
      const currentVal = (settingCustomModel?.value || "").trim();
      const shouldAutoFill =
        list.length === 1 || !currentVal || !list.some((m) => m.id === currentVal);
      if (shouldAutoFill && settingCustomModel) {
        settingCustomModel.value = list[0].id;
      }
      renderCustomModelChips(list);
      if (list.length === 1) {
        setCustomFeedback(`已拉取 1 个模型并自动填入：${list[0].id}（可直接点「测试连通」或「保存并切换」）`, true);
      } else {
        setCustomFeedback(
          shouldAutoFill
            ? `已拉取 ${list.length} 个模型，已自动填入 ${list[0].id}（可点下方标签切换）`
            : `已拉取 ${list.length} 个模型（可点下方标签切换）`,
          true,
        );
      }
    } else {
      clearCustomModelChips();
      setCustomFeedback("未拉到模型列表（该代理可能未开放 /models），可直接手填模型名。", false);
    }
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : "";
    setCustomFeedback(detail ? `拉取失败：${detail}` : "拉取失败，请检查网络或 API 地址。", false);
  } finally {
    btnCustomFetchModels.disabled = false;
  }
});

btnCustomTest?.addEventListener("click", async () => {
  const protocol = settingCustomProtocol?.value || "openai";
  const baseUrl = (settingCustomUrl?.value || "").trim();
  const model = (settingCustomModel?.value || "").trim();
  const apiKey = (settingCustomKey?.value || "").trim();
  if (!/^https?:\/\//i.test(baseUrl) || !model) {
    setCustomFeedback("请先填写 API 地址和模型名。", false);
    return;
  }
  btnCustomTest.disabled = true;
  setCustomFeedback("正在测试连通性…", true);
  try {
    const res = await fetch("/api/llm/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel: "custom", protocol, baseUrl, model, ...(apiKey ? { apiKey } : {}) }),
    });
    const data = await res.json();
    if (data.ok) {
      setCustomFeedback(`连通成功！延迟 ${data.latencyMs} ms（回复：${data.reply || "OK"}）`, true);
    } else {
      setCustomFeedback(`测试失败：${data.error || "未知错误"}`, false);
    }
  } catch {
    setCustomFeedback("测试请求失败，请检查服务是否在线。", false);
  } finally {
    btnCustomTest.disabled = false;
  }
});

btnCustomSave?.addEventListener("click", async () => {
  const protocol = settingCustomProtocol?.value || "openai";
  const baseUrl = (settingCustomUrl?.value || "").trim();
  const model = (settingCustomModel?.value || "").trim();
  const apiKey = (settingCustomKey?.value || "").trim();
  if (!/^https?:\/\//i.test(baseUrl) || !model) {
    setCustomFeedback("请填写有效的 API 地址和模型名。", false);
    return;
  }
  btnCustomSave.disabled = true;
  try {
    const res = await fetch("/api/llm/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        channel: "custom",
        protocol,
        baseUrl,
        model,
        ...(apiKey ? { apiKey } : {}),
      }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const msg = data.error === "API_KEY_REQUIRED" ? "首次配置请填写 API Key。" : (data.error || "保存失败");
      setCustomFeedback(`保存失败：${msg}`, false);
      return;
    }
    if (settingCustomKey) settingCustomKey.value = "";
    savedCustomHasKey = Boolean(data.custom?.hasApiKey);
    savedCustomKeyMasked = data.custom?.apiKeyMasked || "";
    if (settingKeyStatus) {
      settingKeyStatus.textContent = savedCustomHasKey ? `已保存 (${savedCustomKeyMasked})` : "未保存";
      settingKeyStatus.classList.toggle("is-saved", savedCustomHasKey);
    }
    setCustomFeedback(`已保存并启用指定 API：${model}`, true);
    showToast(`已切换指定 API：${model}`);
  } catch {
    setCustomFeedback("保存请求失败，请检查服务是否在线。", false);
  } finally {
    btnCustomSave.disabled = false;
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

btnToggleAlwaysListen?.addEventListener("click", () => {
  applyAlwaysListen(!alwaysListenEnabled, { startNow: true });
  showToast(
    alwaysListenEnabled
      ? "已开启常驻静默收音（开口即说，停顿 2.5s 自动执行）"
      : "已关闭常驻静默收音（按 Alt+Space 手动开关）",
  );
});

btnTogglePreemptive?.addEventListener("click", () => {
  applyPreemptive(!preemptiveEnabled);
  showToast(
    preemptiveEnabled
      ? "已开启说话提前预判 (L2)（停顿 0.8s 先算不动手）"
      : "已切换为仅 L1 静默预热（0 额外 Token）",
  );
});

btnToggleAutohide?.addEventListener("click", () => {
  applyAutoHide(!autoHideEnabled);
  showToast(autoHideEnabled ? "已开启空闲 4s 自动隐藏（按 Ctrl+Shift+L 或 Alt+Space 唤醒）" : "已关闭空闲自动隐藏");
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
    const now = Date.now();
    if (now - lastEscAt < 450 && (voiceActive || currentState === "active")) {
      lastEscAt = 0;
      emergencyStop();
      return;
    }
    lastEscAt = now;
    if (popoverTheme && !popoverTheme.hidden) {
      closeThemePopover();
      return;
    }
    if (currentDrawerView !== "main") {
      setDrawerView("main");
      return;
    }
  }
  // Allow bare Space to toggle voice only when drawer is open and NOT typing in an input
  if (e.code === "Space" && currentState === "drawer" && currentDrawerView === "main") {
    const tag = document.activeElement?.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && tag !== "BUTTON") {
      e.preventDefault();
      toggleVoiceRecording();
    }
  }
});

btnChatToggle?.addEventListener("click", () => {
  const collapsed = chatCard.classList.toggle("is-collapsed");
  btnChatToggle.setAttribute("aria-expanded", String(!collapsed));
  requestAnimationFrame(() => window.__lingxiReportHitRect?.());
});

async function submitPrompt(prompt, { fromVoice = false } = {}) {
  const cleanPrompt = String(prompt ?? "").trim();
  if (!cleanPrompt) return;

  if (activePromptController) {
    try {
      activePromptController.abort();
    } catch {
      // Ignore
    }
  }
  const controller = new AbortController();
  activePromptController = controller;
  promptInFlight = true;
  nativeApi?.setAiTaskState?.(true);

  if (btnChatSend) btnChatSend.disabled = true;
  if (workMode === "chat") {
    appendChatMessage("user", cleanPrompt);
    if (fromVoice) pushSubtitle({ visible: false });
    if (chatQuiet) chatQuiet.textContent = "思考中…";
    if (chatInput) chatInput.value = "";
    markActive("正在思考…", cleanPrompt);
  } else {
    // Silent Mode: hide subtitle immediately after speech ends; execute silently in background
    pushSubtitle({ visible: false });
    if (chatInput) chatInput.value = "";
    if (chatQuiet) chatQuiet.textContent = "后台执行中…";
    returnToState = "idle";
  }

  try {
    const mode = llmConfigured ? "live" : "stub";
    const res = await fetch("/api/session/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: cleanPrompt, mode, fromVoice: Boolean(fromVoice) }),
      signal: controller.signal,
    });
    const data = await res.json();
    if (data.ignored) {
      const reasonMap = {
        TASK_IN_FLIGHT: "上一条任务执行中，已忽略本次语音。",
        TAKEOVER_COOLDOWN: "刚手动接管鼠标（4秒冷却），已忽略本次语音。",
        DUPLICATE_VOICE_PROMPT: "10秒内重复语音指令，已忽略。",
      };
      const ignoredMsg = String(data.assistantText || reasonMap[data.error] || `指令已忽略：${data.error || "未知原因"}`).trim();
      if (chatQuiet) chatQuiet.textContent = ignoredMsg;
      showToast(ignoredMsg);
      if (workMode === "silent") {
        pushSubtitle({ visible: true, phase: "status", text: ignoredMsg });
        hideSubtitleAfter(2400);
      }
      return;
    }
    if (data.aborted) {
      if (chatQuiet) chatQuiet.textContent = "已停止";
      showToast("任务已中止", 2000);
      if (workMode === "silent") {
        pushSubtitle({ visible: true, phase: "status", text: "任务已中止" });
        hideSubtitleAfter(1800);
      }
      return;
    }
    if (res.ok && data.ok) {
      const replyText = String(data.assistantText || "已执行完成。").trim();
      if (workMode === "chat") {
        appendChatMessage("assistant", replyText);
        if (chatReply) chatReply.hidden = true;
        if (chatQuiet) chatQuiet.textContent = mode === "live" ? "已回复" : "已回复（离线 stub）";
        returnToState = "drawer";
      } else {
        if (chatReply) chatReply.hidden = true;
        if (chatQuiet) chatQuiet.textContent = "静默工作 · 随时吩咐";
      }
    } else {
      const errMsg = `发送失败：${data.error || res.status}`;
      if (workMode === "chat") {
        appendChatMessage("assistant", errMsg);
        if (chatQuiet) chatQuiet.textContent = "请求未完成";
      } else {
        if (chatReply) chatReply.hidden = true;
        if (chatQuiet) chatQuiet.textContent = "后台任务未完成";
        showToast(errMsg, 2600);
        pushSubtitle({ visible: true, phase: "error", text: errMsg });
        hideSubtitleAfter(2600);
      }
    }
  } catch (err) {
    if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
      if (chatQuiet) chatQuiet.textContent = "已停止";
      return;
    }
    const errMsg = `网络错误：${err instanceof Error ? err.message : String(err)}`;
    if (workMode === "chat") {
      appendChatMessage("assistant", errMsg);
      if (chatQuiet) chatQuiet.textContent = "连接异常";
    } else {
      if (chatReply) chatReply.hidden = true;
      if (chatQuiet) chatQuiet.textContent = "静默工作 · 连接异常";
    }
  } finally {
    if (activePromptController === controller) {
      activePromptController = null;
      promptInFlight = false;
      nativeApi?.setAiTaskState?.(false);
    }
    if (btnChatSend) btnChatSend.disabled = false;
    if (workMode === "chat") {
      scheduleIdleShrink();
    }
  }
}

chatForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = chatInput.value.trim();
  if (!prompt) return;
  await submitPrompt(prompt, { fromVoice: false });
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
    isHoveringIsland = false;
    if (!isDragging && !pointerActive) {
      syncIgnoreMouse(true);
      scheduleAutoHideIfIdle();
    }
  });

  islandEl.addEventListener("mouseenter", () => {
    isHoveringIsland = true;
    cancelAutoHide();
  });

  islandEl.addEventListener("mouseleave", () => {
    isHoveringIsland = false;
    scheduleAutoHideIfIdle();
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
    } else if (cmd.type === "toggle-voice") {
      toggleVoiceRecording();
    } else if (cmd.type === "emergency-stop") {
      emergencyStop();
    } else if (cmd.type === "mouse-takeover") {
      const taskActuallyRunning = Boolean(promptInFlight || serverTaskActive || activePromptController);
      if (!taskActuallyRunning) {
        // Idle or waiting to submit a spoken draft: moving the mouse must NEVER clear the draft or set cooldown.
        return;
      }
      const droppedDraft = getCombinedTranscript();
      clearTimeout(voiceAutoExecTimer);
      voiceAutoExecTimer = null;
      voiceFinalSegments = [];
      voicePartialText = "";
      cancelSpeculation("user_mouse_takeover");
      if (pendingConfirm) {
        hideConfirmCard();
      }
      takeoverCooldownUntil = Date.now() + 4000;
      if (activePromptController) {
        try {
          activePromptController.abort();
        } catch {
          // Ignore
        }
        activePromptController = null;
      }
      promptInFlight = false;
      serverTaskActive = false;
      nativeApi?.setAiTaskState?.(false);
      if (workMode === "silent" && currentState !== "idle") {
        setState("idle");
      }
      showVisibleDropNotice(
        "USER_MOUSE_TAKEOVER",
        "已检测鼠标接管，任务已中止（4秒冷却）。",
        { fromVoice: false, promptPreview: droppedDraft, source: "ui:task_aborted" },
      );
    } else if (cmd.type === "pin-changed") {
      isPinned = Boolean(cmd.value);
      utilPin?.setAttribute("aria-pressed", String(isPinned));
    }
  });

  nativeApi.onSubtitleConfirmAction?.((accepted) => {
    resolveConfirm(Boolean(accepted));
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
applyAlwaysListen(alwaysListenEnabled);
applyPreemptive(preemptiveEnabled);
applyAutoHide(autoHideEnabled);
fetchStatus();
fetchTheme();
fetchPermissions();
fetchModels();
fetchAdapters(false);
connectSse();
