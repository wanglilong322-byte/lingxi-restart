import { mountOrbit } from "/orbit.js";
import {
  THEME_IDS,
  THEMES,
  applyTheme,
  createAmbientRenderer,
  renderThemePreview,
} from "/themes.js";

const THEME_STORAGE_KEY = "lingxi.theme";
const el = (id) => document.getElementById(id);
const orbit = mountOrbit(el("orbit-canvas"));
const ambient = createAmbientRenderer(el("ambient-canvas"));

const state = {
  theme: "deep-echo",
  themeBeforePicker: "deep-echo",
  selectedWindow: null,
  lastSnapshotId: null,
  lastRefs: [],
  pendingApprovalId: null,
  auditEntries: [],
  resultTools: [],
  screenStream: null,
  screenTimer: null,
  recognition: null,
};

const phaseLabels = {
  idle: "待命",
  listening: "在听",
  thinking: "思考中",
  speaking: "播报中",
  interrupted: "已打断",
};

function setRibbon(text) {
  el("prompt-output").textContent = text;
}

function updateThemeUI(id) {
  const theme = THEMES[id];
  if (!theme) return;
  const logo = el("brand-logo");
  logo.src = theme.logo;
  logo.dataset.shape = theme.logoShape;
  el("greeting-text").textContent = theme.greeting;
  el("current-theme-badge").textContent = theme.name;
  el("theme-name").textContent = theme.name;
  el("theme-badge").textContent = theme.badge;
  for (const btn of el("theme-grid").querySelectorAll("[data-theme-option]")) {
    const active = btn.getAttribute("data-theme-option") === id;
    btn.setAttribute("aria-checked", String(active));
  }
}

async function selectTheme(id, { persist = true } = {}) {
  if (!THEME_IDS.includes(id)) return false;
  applyTheme(id);
  ambient.setTheme(id);
  state.theme = id;
  updateThemeUI(id);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, id);
  } catch {
    // ignore storage quota errors
  }
  if (persist) {
    el("theme-save-status").textContent = `已切换并保存：${THEMES[id].name}`;
    try {
      await fetch("/api/ui/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: id }),
      });
    } catch {
      // keep localStorage state even if offline
    }
  }
  return true;
}

function buildThemePicker() {
  const grid = el("theme-grid");
  grid.innerHTML = "";
  for (const id of THEME_IDS) {
    const theme = THEMES[id];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-option";
    btn.setAttribute("role", "radio");
    btn.setAttribute("data-theme-option", id);
    btn.setAttribute("aria-checked", String(id === state.theme));

    const previewWrap = document.createElement("div");
    previewWrap.className = "theme-preview-wrap";

    const canvas = document.createElement("canvas");
    canvas.className = "theme-preview-canvas";
    canvas.width = 280;
    canvas.height = 158;
    renderThemePreview(id, canvas, 2.4);

    const miniLogo = document.createElement("img");
    miniLogo.className = "theme-mini-logo";
    miniLogo.src = theme.logo;
    miniLogo.alt = theme.name;
    previewWrap.append(canvas, miniLogo);

    const meta = document.createElement("div");
    meta.className = "theme-option-meta";
    const copy = document.createElement("div");
    const title = document.createElement("b");
    title.textContent = theme.name;
    const sub = document.createElement("small");
    sub.textContent = theme.subtitle;
    copy.append(title, sub);
    const radio = document.createElement("i");
    radio.className = "theme-radio";
    meta.append(copy, radio);

    btn.append(previewWrap, meta);
    btn.addEventListener("click", () => {
      selectTheme(id, { persist: true });
    });
    grid.append(btn);
  }
}

function toggleThemePicker(forceOpen) {
  const picker = el("theme-picker");
  const btn = el("btn-toggle-themes");
  const open = typeof forceOpen === "boolean" ? forceOpen : picker.classList.contains("hidden");
  if (open) {
    state.themeBeforePicker = state.theme;
    picker.classList.remove("hidden");
    el("theme-save-status").textContent = "点击切换即时生效并持久化至本项目";
  } else {
    picker.classList.add("hidden");
  }
  btn.setAttribute("aria-expanded", String(open));
}

function toggleEdgeFold() {
  const drawer = el("island-drawer");
  const folded = drawer.classList.toggle("drawer-folded");
  el("edge-strip").setAttribute("aria-expanded", String(!folded));
}

function updateDuplexUI(stats) {
  if (!stats) return;
  const phase = stats.phase || "idle";
  const energy = phase === "listening" ? 0.55 : phase === "thinking" ? 0.72 : phase === "interrupted" ? 0.8 : 0.14;
  el("phase-label").textContent = phaseLabels[phase] || phase;
  el("duplex-phase-badge").textContent = phase;
  el("duplex-gen").textContent = String(stats.generation ?? 0);
  el("duplex-frames").textContent = `${stats.totalFrames ?? 0} / ${stats.keyframesAccepted ?? 0}`;
  el("duplex-dedup").textContent = `${Math.round((stats.dedupRatio ?? 0) * 100)}%`;
  orbit.setState(phase, energy);
  ambient.setState(phase, energy);
}

function renderAudit() {
  const list = el("audit-list");
  el("audit-count").textContent = String(state.auditEntries.length);
  if (state.auditEntries.length === 0) {
    list.innerHTML = `<div class="empty">暂无审计记录…</div>`;
    return;
  }
  list.innerHTML = "";
  for (const entry of state.auditEntries.slice(0, 25)) {
    const item = document.createElement("div");
    item.className = "row-item col";
    const head = document.createElement("div");
    head.className = "row-head";
    const cmd = document.createElement("span");
    cmd.className = "meta-mono";
    cmd.textContent = `${entry.command} ${(entry.args || []).join(" ")}`.trim();
    const badges = document.createElement("span");
    const tb = document.createElement("span");
    tb.className = "badge";
    tb.textContent = entry.tier;
    const ab = document.createElement("span");
    ab.className = "badge";
    ab.style.marginLeft = "4px";
    ab.textContent = entry.allowed ? "放行" : "拦截";
    badges.append(tb, ab);
    head.append(cmd, badges);
    const reason = document.createElement("div");
    reason.className = "empty";
    reason.textContent = entry.reason || "";
    item.append(head, reason);
    list.append(item);
  }
}

function renderMemory(memory) {
  const confirmed = memory?.confirmed || [];
  const pending = memory?.pending || [];
  el("memory-count").textContent = `${confirmed.length} 已记住`;

  const pBox = el("memory-pending");
  pBox.innerHTML = "";
  for (const p of pending) {
    const row = document.createElement("div");
    row.className = "row-item";
    const txt = document.createElement("span");
    txt.textContent = `待确认：${p.key} → ${p.summary}`;
    const actions = document.createElement("span");
    actions.style.display = "flex";
    actions.style.gap = "4px";
    const okBtn = document.createElement("button");
    okBtn.className = "chrome-btn primary";
    okBtn.type = "button";
    okBtn.textContent = "记住";
    okBtn.addEventListener("click", () => confirmHabit(p.id, true));
    const noBtn = document.createElement("button");
    noBtn.className = "chrome-btn";
    noBtn.type = "button";
    noBtn.textContent = "忽略";
    noBtn.addEventListener("click", () => confirmHabit(p.id, false));
    actions.append(okBtn, noBtn);
    row.append(txt, actions);
    pBox.append(row);
  }

  const cBox = el("memory-confirmed");
  cBox.innerHTML = confirmed.length === 0 ? `<div class="empty">暂无已确认偏好（写入前会轻确认）</div>` : "";
  for (const h of confirmed) {
    const row = document.createElement("div");
    row.className = "row-item";
    const txt = document.createElement("span");
    txt.textContent = `[${h.category}] ${h.key}: ${h.summary}`;
    const delBtn = document.createElement("button");
    delBtn.className = "chrome-btn";
    delBtn.type = "button";
    delBtn.textContent = "移除";
    delBtn.addEventListener("click", async () => {
      await fetch(`/api/memory/${encodeURIComponent(h.key)}`, { method: "DELETE" });
    });
    row.append(txt, delBtn);
    cBox.append(row);
  }
}

function renderResultToolsBar() {
  const bar = el("result-tools-bar");
  bar.innerHTML = "";
  if (state.resultTools.length === 0) {
    bar.innerHTML = `<span class="empty">当前未挂载外部 ResultTool 插件（核心保持通用解耦）</span>`;
    return;
  }
  for (const name of state.resultTools) {
    const pill = document.createElement("span");
    pill.className = "badge";
    pill.textContent = name;
    bar.append(pill);
  }
}

function flattenRefs(node, out = []) {
  if (!node) return out;
  if (node.ref_id) out.push({ ref_id: node.ref_id, role: node.role || "", name: node.name || "" });
  if (Array.isArray(node.children)) {
    for (const child of node.children) flattenRefs(child, out);
  }
  return out;
}

function renderRefs() {
  const list = el("refs-list");
  el("snap-meta").textContent = state.lastSnapshotId ? `snap: ${state.lastSnapshotId}` : "-";
  if (state.lastRefs.length === 0) {
    list.innerHTML = `<div class="empty">暂无 ref</div>`;
    return;
  }
  list.innerHTML = "";
  for (const r of state.lastRefs.slice(0, 30)) {
    const row = document.createElement("div");
    row.className = "row-item";
    const info = document.createElement("span");
    info.className = "meta-mono";
    info.textContent = `${r.ref_id} · ${r.role} · ${r.name}`;
    const btn = document.createElement("button");
    btn.className = "chrome-btn";
    btn.type = "button";
    btn.textContent = "点击";
    btn.addEventListener("click", () => clickRef(r.ref_id));
    row.append(info, btn);
    list.append(row);
  }
}

function showApprovalModal(approval) {
  state.pendingApprovalId = approval.id;
  el("modal-command").textContent = `${approval.command} ${(approval.args || []).join(" ")}`.trim();
  el("modal-window").textContent = approval.targetWindow || approval.targetApp || "-";
  el("modal-reason").textContent = approval.reason || "Tier 2 high-risk action";
  el("approval-modal").classList.remove("hidden");
  el("status-text").textContent = `等待确认：${approval.command}`;
}

function hideApprovalModal() {
  state.pendingApprovalId = null;
  el("approval-modal").classList.add("hidden");
}

async function resolveApproval(approved) {
  const id = state.pendingApprovalId;
  if (!id) return;
  hideApprovalModal();
  await fetch(`/api/approvals/${encodeURIComponent(id)}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ approved }),
  });
  setRibbon(approved ? "已确认放行高危动作" : "已拒绝高危动作（未执行）");
}

async function refreshStatus() {
  const res = await fetch("/api/status");
  const data = await res.json();
  el("policy-windows").textContent = (data.policy?.allowedWindows || []).join(", ") || "-";
  el("policy-actions").textContent = (data.policy?.allowedTier1Actions || []).join(", ") || "-";
  state.resultTools = Array.isArray(data.resultTools) ? data.resultTools : [];
  renderResultToolsBar();

  const hands = data.hands || [];
  const primary = hands.find((h) => h.role === "primary");
  const fallback = hands.find((h) => h.role === "fallback");
  if (primary) el("hand-primary").textContent = primary.handId;
  if (fallback) el("hand-fallback").textContent = fallback.available ? fallback.handId : "预留（未挂）";

  el("llm-badge").textContent = data.llm?.configured
    ? data.llm.model || data.llm.provider
    : "离线 Stub";

  const savedTheme = data.ui?.theme;
  if (savedTheme && THEME_IDS.includes(savedTheme)) {
    let localTheme = null;
    try {
      localTheme = localStorage.getItem(THEME_STORAGE_KEY);
    } catch {
      localTheme = null;
    }
    const target = localTheme && THEME_IDS.includes(localTheme) ? localTheme : savedTheme;
    await selectTheme(target, { persist: target !== savedTheme });
  }

  updateDuplexUI(data.duplex);
  renderMemory(data.memory);
  state.auditEntries = Array.isArray(data.recentAudit) ? [...data.recentAudit].reverse() : [];
  renderAudit();
  el("status-text").textContent = "灵犀就是 Pi · 闸门在线";
}

async function refreshWindows() {
  const res = await fetch("/api/desktop/observe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command: "list-windows", args: [] }),
  });
  const payload = await res.json();
  const raw = payload.details?.result?.data;
  const windows = Array.isArray(raw) ? raw : raw?.windows || [];
  const list = el("window-list");
  list.innerHTML = "";
  for (const w of windows) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (state.selectedWindow?.id === w.id ? " active" : "");
    btn.textContent = w.title || w.id;
    btn.addEventListener("click", () => {
      state.selectedWindow = { id: w.id, title: w.title || "" };
      refreshWindows();
    });
    list.append(btn);
  }
  if (!state.selectedWindow && windows.length > 0) {
    const target = windows.find((w) => String(w.title || "").includes("LingxiGateTestTarget")) || windows[0];
    state.selectedWindow = { id: target.id, title: target.title || "" };
  }
}

async function takeSnapshot() {
  if (!state.selectedWindow) await refreshWindows();
  if (!state.selectedWindow) return;
  const res = await fetch("/api/desktop/observe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      command: "snapshot",
      args: ["--window-id", state.selectedWindow.id, "-i"],
      targetWindow: state.selectedWindow.title,
    }),
  });
  const payload = await res.json();
  const data = payload.details?.result?.data;
  state.lastSnapshotId = data?.snapshot_id || null;
  state.lastRefs = flattenRefs(data?.tree);
  renderRefs();
  setRibbon(`观察完成：${state.selectedWindow.title}（snap=${state.lastSnapshotId}, refs=${state.lastRefs.length}）`);
}

async function clickRef(refId) {
  if (!state.selectedWindow) return;
  const res = await fetch("/api/desktop/act", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      command: "click",
      args: [refId],
      targetWindow: state.selectedWindow.title,
      targetRef: refId,
    }),
  });
  const payload = await res.json();
  setRibbon(
    payload.details?.blocked
      ? `已拦截：${payload.details?.decision?.reason}`
      : `已点击 ${refId}（ok=${payload.details?.result?.ok}）`,
  );
}

async function clickHarmlessPing() {
  if (state.lastRefs.length === 0) await takeSnapshot();
  const ping = state.lastRefs.find((r) => r.name === "HarmlessPing");
  if (!ping) {
    setRibbon("未在当前窗口找到 HarmlessPing");
    return;
  }
  await clickRef(ping.ref_id);
}

async function testHighRiskCloseApp() {
  const title = state.selectedWindow?.title || "LingxiGateTestTarget";
  setRibbon(`等待本地确认弹窗：close-app (${title})`);
  const res = await fetch("/api/desktop/act", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ command: "close-app", args: [title], targetWindow: title }),
  });
  const payload = await res.json();
  setRibbon(
    payload.details?.blocked
      ? `高危动作已拦截：${payload.details?.decision?.reason}`
      : `高危动作已执行：close-app`,
  );
}

async function runPrompt(evt) {
  evt.preventDefault();
  const text = el("prompt-input").value.trim();
  const mode = el("mode-select").value;
  if (!text) return;
  orbit.setState("thinking", 0.72);
  ambient.setState("thinking", 0.65);
  setRibbon(`正在执行 (${mode})…`);
  const res = await fetch("/api/session/prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: text, mode }),
  });
  const data = await res.json();
  setRibbon(data.ok ? data.assistantText || "执行完成" : `错误：${data.error}`);
  await refreshStatus();
}

async function interruptNow() {
  const res = await fetch("/api/duplex/interrupt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "island_barge_in" }),
  });
  const data = await res.json();
  window.speechSynthesis?.cancel?.();
  updateDuplexUI(data.stats);
  setRibbon(`已打断（gen=${data.interrupt?.generation}，aborted=${data.interrupt?.abortedActiveRun}）`);
}

async function toggleScreenShare() {
  const btn = el("btn-screen");
  if (state.screenStream) {
    clearInterval(state.screenTimer);
    state.screenTimer = null;
    state.screenStream.getTracks().forEach((t) => t.stop());
    state.screenStream = null;
    btn.classList.remove("active");
    btn.textContent = "看屏";
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { max: 5 } },
      audio: false,
    });
    state.screenStream = stream;
    btn.classList.add("active");
    btn.textContent = "停看";
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 9;
    const ctx = canvas.getContext("2d", { alpha: false });
    state.screenTimer = setInterval(async () => {
      if (!state.screenStream) return;
      ctx.drawImage(video, 0, 0, 16, 9);
      const pixels = ctx.getImageData(0, 0, 16, 9).data;
      const samples = [];
      for (let i = 0; i < pixels.length; i += 4) {
        samples.push(Math.round((pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3));
      }
      const res = await fetch("/api/duplex/frame", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ width: 16, height: 9, samples, source: "screen_share" }),
      });
      const data = await res.json();
      updateDuplexUI(data.stats);
    }, 300);
  } catch (err) {
    setRibbon(`未开启看屏：${err.message}`);
  }
}

function toggleVoice() {
  const btn = el("btn-voice");
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    setRibbon("当前浏览器未提供 Web Speech API，可直接在灵动岛输入一句话。");
    return;
  }
  if (state.recognition) {
    state.recognition.stop();
    state.recognition = null;
    btn.classList.remove("active");
    btn.textContent = "说话";
    return;
  }
  const rec = new SR();
  rec.lang = "zh-CN";
  rec.interimResults = true;
  rec.onresult = (e) => {
    const transcript = [...e.results].map((r) => r[0].transcript).join("");
    el("prompt-input").value = transcript;
    orbit.setState("listening", 0.6);
    ambient.setState("listening", 0.5);
  };
  rec.onend = () => {
    state.recognition = null;
    btn.classList.remove("active");
    btn.textContent = "说话";
  };
  state.recognition = rec;
  btn.classList.add("active");
  btn.textContent = "在听";
  rec.start();
}

async function proposeHabit(evt) {
  evt.preventDefault();
  const key = el("habit-key").value.trim();
  const summary = el("habit-summary").value.trim();
  if (!key || !summary) return;
  await fetch("/api/memory/propose", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key, summary, category: "interaction" }),
  });
  el("habit-key").value = "";
  el("habit-summary").value = "";
  setRibbon(`已生成习惯提案「${key}」，等待轻确认`);
}

async function confirmHabit(id, approved) {
  await fetch(`/api/memory/${encodeURIComponent(id)}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ approved }),
  });
  setRibbon(approved ? "已确认记住该偏好" : "已忽略该提案");
}

function connectEvents() {
  const es = new EventSource("/api/events");
  es.addEventListener("audit_entry", (e) => {
    state.auditEntries.unshift(JSON.parse(e.data));
    renderAudit();
  });
  es.addEventListener("approval_required", (e) => showApprovalModal(JSON.parse(e.data)));
  es.addEventListener("approval_resolved", (e) => {
    if (state.pendingApprovalId === JSON.parse(e.data).id) hideApprovalModal();
  });
  es.addEventListener("duplex_event", (e) => {
    const payload = JSON.parse(e.data);
    if (payload.stats) updateDuplexUI(payload.stats);
  });
  es.addEventListener("memory_updated", (e) => renderMemory(JSON.parse(e.data)));
  es.addEventListener("theme_changed", (e) => {
    const payload = JSON.parse(e.data);
    if (payload?.theme && payload.theme !== state.theme) {
      selectTheme(payload.theme, { persist: false });
    }
  });
}

// Apply persisted local theme before first paint
let initialTheme = "deep-echo";
try {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  if (stored && THEME_IDS.includes(stored)) initialTheme = stored;
} catch {
  initialTheme = "deep-echo";
}
state.theme = initialTheme;
applyTheme(initialTheme);
ambient.setTheme(initialTheme);
buildThemePicker();
updateThemeUI(initialTheme);

el("edge-strip").addEventListener("click", toggleEdgeFold);
el("btn-toggle-themes").addEventListener("click", () => toggleThemePicker());
el("btn-theme-revert").addEventListener("click", () => selectTheme(state.themeBeforePicker, { persist: true }));
el("btn-theme-done").addEventListener("click", () => {
  selectTheme(state.theme, { persist: true });
  toggleThemePicker(false);
  setRibbon(`已保存外观：${THEMES[state.theme].name}`);
});
el("btn-toggle-drawer").addEventListener("click", () => {
  const drawer = el("drawer");
  const collapsed = drawer.classList.toggle("collapsed");
  el("btn-toggle-drawer").setAttribute("aria-expanded", String(!collapsed));
});
el("btn-refresh-windows").addEventListener("click", refreshWindows);
el("btn-snapshot").addEventListener("click", takeSnapshot);
el("btn-click-ping").addEventListener("click", clickHarmlessPing);
el("btn-test-highrisk").addEventListener("click", testHighRiskCloseApp);
el("btn-interrupt").addEventListener("click", interruptNow);
el("btn-interrupt-top").addEventListener("click", interruptNow);
el("btn-screen").addEventListener("click", toggleScreenShare);
el("btn-voice").addEventListener("click", toggleVoice);
el("prompt-form").addEventListener("submit", runPrompt);
el("habit-form").addEventListener("submit", proposeHabit);
el("btn-approve-deny").addEventListener("click", () => resolveApproval(false));
el("btn-approve-allow").addEventListener("click", () => resolveApproval(true));

connectEvents();
await refreshStatus();
await refreshWindows();
