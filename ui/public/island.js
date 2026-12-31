const BUILD_STAMP = "lingxi-island v0.1+53348ab";
console.info(`[Lingxi] ${BUILD_STAMP}`);

const islandEl = document.getElementById("island");
const bodyEl = document.body;

const btnExpand = document.getElementById("btn-expand");
const btnIdleMic = document.getElementById("btn-idle-mic");
const btnActiveStop = document.getElementById("btn-active-stop");
const btnHdrMic = document.getElementById("btn-hdr-mic");
const btnCollapse = document.getElementById("btn-collapse");

const activeStatusEl = document.getElementById("active-status");
const activeSubEl = document.getElementById("active-sub");

const utilTheme = document.getElementById("util-theme");
const utilSettings = document.getElementById("util-settings");
const utilProbe = document.getElementById("util-probe");
const utilVoice = document.getElementById("util-voice");
const utilPin = document.getElementById("util-pin");

const popoverTheme = document.getElementById("popover-theme");
const popoverSettings = document.getElementById("popover-settings");
const themeChips = Array.from(document.querySelectorAll(".theme-chip"));

const btnToggleDesktopControl = document.getElementById("btn-toggle-desktop-control");
const settingModel = document.getElementById("setting-model");
const settingShellMode = document.getElementById("setting-shell-mode");

const toastEl = document.getElementById("island-toast");

const chatCard = document.getElementById("chat-card");
const chatQuiet = document.getElementById("chat-quiet");
const chatReply = document.getElementById("chat-reply");
const btnChatToggle = document.getElementById("btn-chat-toggle");
const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const btnChatSend = document.getElementById("btn-chat-send");

let currentState = "idle";
let returnToState = "idle";
let idleShrinkTimer = null;
let toastTimer = null;
let llmConfigured = false;
let isPinned = true;

function showToast(text, durationMs = 2400) {
  if (!toastEl) return;
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, durationMs);
}

function setState(nextState, opts = {}) {
  const { statusText, subText, autoReturn = false } = opts;
  clearTimeout(idleShrinkTimer);
  currentState = nextState;
  islandEl.dataset.state = nextState;
  bodyEl.dataset.state = nextState;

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

function togglePopover(targetBtn, targetPopover, otherBtn, otherPopover) {
  const willOpen = targetPopover.hidden;
  targetPopover.hidden = !willOpen;
  targetBtn.setAttribute("aria-expanded", String(willOpen));
  targetBtn.classList.toggle("is-active", willOpen);
  if (willOpen && otherPopover && otherBtn) {
    otherPopover.hidden = true;
    otherBtn.setAttribute("aria-expanded", "false");
    otherBtn.classList.remove("is-active");
  }
}

function applyThemeHighlight(themeId) {
  bodyEl.dataset.theme = themeId;
  for (const chip of themeChips) {
    chip.classList.toggle("is-active", chip.dataset.themeId === themeId);
  }
}

function updateAdapterDots(adapters) {
  if (!Array.isArray(adapters)) return;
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
}

async function fetchStatus() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) return;
    const data = await res.json();
    llmConfigured = Boolean(data.llm?.configured);
    if (settingModel) {
      settingModel.textContent = llmConfigured
        ? (data.llm?.model || "已连接")
        : "离线 stub";
    }
    if (data.theme) applyThemeHighlight(data.theme);
  } catch {
    // Ignore transient fetch errors on startup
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

  es.addEventListener("orchestrator_updated", (ev) => {
    try {
      const payload = JSON.parse(ev.data);
      if (Array.isArray(payload.adapters)) updateAdapterDots(payload.adapters);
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
  utilVoice?.classList.add("is-active");
  scheduleIdleShrink();
}

btnIdleMic?.addEventListener("click", (e) => {
  e.stopPropagation();
  triggerVoicePreview();
});
btnHdrMic?.addEventListener("click", triggerVoicePreview);
utilVoice?.addEventListener("click", triggerVoicePreview);

btnActiveStop?.addEventListener("click", async () => {
  utilVoice?.classList.remove("is-active");
  try {
    await fetch("/api/duplex/interrupt", { method: "POST" });
  } catch {
    // Ignore
  }
  setState(returnToState === "drawer" ? "drawer" : "idle");
});

utilTheme?.addEventListener("click", () => {
  togglePopover(utilTheme, popoverTheme, utilSettings, popoverSettings);
});

utilSettings?.addEventListener("click", () => {
  togglePopover(utilSettings, popoverSettings, utilTheme, popoverTheme);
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
      }
    } catch {
      showToast("切换皮肤失败");
    }
  });
}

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

utilProbe?.addEventListener("click", async () => {
  utilProbe.classList.add("is-active");
  await fetchAdapters(true);
  setTimeout(() => utilProbe.classList.remove("is-active"), 550);
});

utilPin?.addEventListener("click", () => {
  isPinned = !isPinned;
  utilPin.setAttribute("aria-pressed", String(isPinned));
  if (window.lingxiDesktop?.setAlwaysOnTop) {
    window.lingxiDesktop.setAlwaysOnTop(isPinned);
    showToast(isPinned ? "已开启窗口置顶" : "已取消窗口置顶");
  } else {
    showToast(isPinned ? "置顶偏好已开启（桌面壳启动时生效）" : "已取消置顶偏好");
  }
});

// Close floating theme/settings popovers on outside click or Escape
document.addEventListener("click", (e) => {
  const target = e.target;
  if (!(target instanceof Element)) return;
  if (popoverTheme && !popoverTheme.hidden && !target.closest("#popover-theme, #util-theme")) {
    popoverTheme.hidden = true;
    utilTheme?.setAttribute("aria-expanded", "false");
    utilTheme?.classList.remove("is-active");
  }
  if (popoverSettings && !popoverSettings.hidden && !target.closest("#popover-settings, #util-settings")) {
    popoverSettings.hidden = true;
    utilSettings?.setAttribute("aria-expanded", "false");
    utilSettings?.classList.remove("is-active");
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (popoverTheme && !popoverTheme.hidden) {
    popoverTheme.hidden = true;
    utilTheme?.setAttribute("aria-expanded", "false");
    utilTheme?.classList.remove("is-active");
  }
  if (popoverSettings && !popoverSettings.hidden) {
    popoverSettings.hidden = true;
    utilSettings?.setAttribute("aria-expanded", "false");
    utilSettings?.classList.remove("is-active");
  }
});

btnChatToggle?.addEventListener("click", () => {
  const collapsed = chatCard.classList.toggle("is-collapsed");
  btnChatToggle.setAttribute("aria-expanded", String(!collapsed));
});

chatForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = chatInput.value.trim();
  if (!prompt) return;

  btnChatSend.disabled = true;
  chatQuiet.textContent = "思考中…";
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
      chatReply.textContent = replyText;
      chatReply.hidden = false;
      chatQuiet.textContent = mode === "live" ? "已回复" : "已回复（离线 stub）";
      chatInput.value = "";
      returnToState = "drawer";
    } else {
      chatReply.textContent = `发送失败：${data.error || res.status}`;
      chatReply.hidden = false;
      chatQuiet.textContent = "请求未完成";
    }
  } catch (err) {
    chatReply.textContent = `网络错误：${err instanceof Error ? err.message : String(err)}`;
    chatReply.hidden = false;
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

  // Start click-through outside the capsule immediately and sync exact DIP hit-rect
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
    const onButton = inHeader && Boolean(target.closest("button, a, input"));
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

  // Open console in default browser
  const btnEnterConsole = document.getElementById("btn-enter-console");
  btnEnterConsole?.addEventListener("click", (e) => {
    e.preventDefault();
    nativeApi.openConsole();
  });

  // Tray & host command listener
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
fetchStatus();
fetchTheme();
fetchPermissions();
fetchAdapters(false);
connectSse();
