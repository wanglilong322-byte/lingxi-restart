import { mountOrbit } from "/orbit.js";
import {
  DAYTIME_SKINS,
  SKIN_IDS,
  applySkin,
  createSceneRenderer,
  sampleSkinThumbnail,
  themes,
} from "/skins.js";

const SKIN_STORAGE_KEY = "lingxi.skin";
const el = (id) => document.getElementById(id);
const orbit = mountOrbit(el("orbit-canvas"));
const skinCanvas = el("skin-canvas");
const renderScene = createSceneRenderer(skinCanvas);
const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

const state = {
  skin: "tide",
  skinBeforePicker: "tide",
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

function updateSkinUI(id) {
  const theme = themes[id];
  if (!theme) return;
  el("skin-name").textContent = theme.name;
  el("current-skin-pill").textContent = theme.name;
  el("skin-mode-badge").textContent = DAYTIME_SKINS.has(id) ? "浅色" : "深色";
  for (const btn of el("skin-grid").querySelectorAll("[data-skin-option]")) {
    const active = btn.getAttribute("data-skin-option") === id;
    btn.setAttribute("aria-checked", String(active));
  }
}

async function selectSkin(id, { persist = true } = {}) {
  if (!SKIN_IDS.includes(id)) return false;
  applySkin(id);
  state.skin = id;
  updateSkinUI(id);
  try {
    localStorage.setItem(SKIN_STORAGE_KEY, id);
  } catch {
    // ignore storage quota errors
  }
  renderScene(performance.now() * 0.001, prefersReducedMotion);
  if (persist) {
    el("skin-save-status").textContent = `已切换并保存：${themes[id].name}`;
    try {
      await fetch("/api/ui/skin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skin: id }),
      });
    } catch {
      // keep localStorage state even if offline
    }
  }
  return true;
}

function buildSkinPicker() {
  const grid = el("skin-grid");
  grid.innerHTML = "";
  for (const id of SKIN_IDS) {
    const theme = themes[id];
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "skin-option";
    btn.setAttribute("role", "radio");
    btn.setAttribute("data-skin-option", id);
    btn.setAttribute("aria-checked", String(id === state.skin));

    const thumb = document.createElement("canvas");
    thumb.className = "skin-thumb";
    thumb.width = 240;
    thumb.height = 108;
    sampleSkinThumbnail(id, thumb, 2.6);

    const meta = document.createElement("div");
    meta.className = "skin-meta";
    const name = document.createElement("span");
    name.textContent = theme.name;
    const radio = document.createElement("i");
    radio.className = "skin-radio";
    meta.append(name, radio);

    btn.append(thumb, meta);
    btn.addEventListener("click", () => {
      selectSkin(id, { persist: true });
    });
    grid.append(btn);
  }
}

function startSceneLoop() {
  const start = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    renderScene((now - start) * 0.001, prefersReducedMotion);
  }
  renderScene(0, prefersReducedMotion);
  requestAnimationFrame(frame);
}

function toggleSkinPicker(forceOpen) {
  const picker = el("skin-picker");
  const btn = el("btn-toggle-skins");
  const open = typeof forceOpen === "boolean" ? forceOpen : picker.classList.contains("hidden");
  if (open) {
    state.skinBeforePicker = state.skin;
    picker.classList.remove("hidden");
    el("skin-save-status").textContent = "点击皮肤即时预览并保存到本项目";
  } else {
    picker.classList.add("hidden");
  }
  btn.setAttribute("aria-expanded", String(open));
}

function updateDuplexUI(stats) {
  if (!stats) return;
  const phase = stats.phase || "idle";
  el("phase-label").textContent = phaseLabels[phase] || phase;
  el("duplex-phase-badge").textContent = phase;
  el("duplex-gen").textContent = String(stats.generation ?? 0);
  el("duplex-frames").textContent = `${stats.totalFrames ?? 0} / ${stats.keyframesAccepted ?? 0}`;
  el("duplex-dedup").textContent = `${Math.round((stats.dedupRatio ?? 0) * 100)}%`;
  orbit.setState(phase, phase === "listening" ? 0.55 : phase === "thinking" ? 0.7 : 0.15);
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
    okBtn.className = "pill primary";
    okBtn.type = "button";
    okBtn.textContent = "记住";
    okBtn.addEventListener("click", () => confirmHabit(p.id, true));
    const noBtn = document.createElement("button");
    noBtn.className = "pill";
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
    delBtn.className = "pill";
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
    btn.className = "pill";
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

  const savedSkin = data.ui?.skin;
  if (savedSkin && SKIN_IDS.includes(savedSkin)) {
    let localSkin = null;
    try {
      localSkin = localStorage.getItem(SKIN_STORAGE_KEY);
    } catch {
      localSkin = null;
    }
    const target = localSkin && SKIN_IDS.includes(localSkin) ? localSkin : savedSkin;
    await selectSkin(target, { persist: target !== savedSkin });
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
  orbit.setState("thinking", 0.7);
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
  es.addEventListener("skin_changed", (e) => {
    const payload = JSON.parse(e.data);
    if (payload?.skin && payload.skin !== state.skin) {
      selectSkin(payload.skin, { persist: false });
    }
  });
}

// Immediately apply local persisted skin before first paint
let initialSkin = "tide";
try {
  const stored = localStorage.getItem(SKIN_STORAGE_KEY);
  if (stored && SKIN_IDS.includes(stored)) initialSkin = stored;
} catch {
  initialSkin = "tide";
}
state.skin = initialSkin;
applySkin(initialSkin);
buildSkinPicker();
updateSkinUI(initialSkin);
startSceneLoop();

el("btn-toggle-skins").addEventListener("click", () => toggleSkinPicker());
el("btn-skin-revert").addEventListener("click", () => selectSkin(state.skinBeforePicker, { persist: true }));
el("btn-skin-save").addEventListener("click", () => {
  selectSkin(state.skin, { persist: true });
  toggleSkinPicker(false);
  setRibbon(`已保存皮肤：${themes[state.skin].name}`);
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
