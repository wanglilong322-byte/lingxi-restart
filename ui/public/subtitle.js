const pillEl = document.getElementById("sub-pill");
const textEl = document.getElementById("sub-text");
const progressEl = document.getElementById("sub-progress");
const actionsEl = document.getElementById("sub-actions");
const btnReject = document.getElementById("sub-btn-reject");
const btnAccept = document.getElementById("sub-btn-accept");
const api = window.lingxiSubtitle?.isNative ? window.lingxiSubtitle : null;

function reportHitRect() {
  if (!api || !pillEl || pillEl.hidden) return;
  const r = pillEl.getBoundingClientRect();
  if (r.width > 0 && r.height > 0) {
    api.setHitRect({
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
    });
  }
}

function applyUpdate(payload) {
  if (!pillEl || !textEl) return;
  const visible = Boolean(payload?.visible && String(payload?.text ?? "").trim().length > 0);
  if (!visible) {
    pillEl.hidden = true;
    pillEl.dataset.phase = "idle";
    if (actionsEl) actionsEl.hidden = true;
    if (progressEl) {
      progressEl.classList.remove("is-running");
      progressEl.style.animationDuration = "";
    }
    return;
  }

  pillEl.hidden = false;
  const hasConfirm = Boolean(payload.confirm);
  pillEl.dataset.phase = hasConfirm ? "confirm" : (payload.phase || "listening");
  textEl.textContent = String(payload.text).trim();

  if (actionsEl) {
    actionsEl.hidden = !hasConfirm;
    if (hasConfirm) {
      if (btnReject) btnReject.textContent = payload.confirm.rejectLabel || "取消";
      if (btnAccept) btnAccept.textContent = payload.confirm.acceptLabel || "确认";
    }
  }

  if (progressEl) {
    progressEl.classList.remove("is-running");
    const ms = Number(payload.countdownMs) || 0;
    if (ms > 0) {
      void progressEl.offsetWidth;
      progressEl.style.animationDuration = `${ms}ms`;
      progressEl.classList.add("is-running");
    } else {
      progressEl.style.animationDuration = "";
    }
  }

  requestAnimationFrame(reportHitRect);
}

if (api) {
  api.onUpdate(applyUpdate);

  if (typeof ResizeObserver !== "undefined" && pillEl) {
    const ro = new ResizeObserver(reportHitRect);
    ro.observe(pillEl);
  }

  btnReject?.addEventListener("click", (e) => {
    e.stopPropagation();
    api.sendConfirmAction?.(false);
  });

  btnAccept?.addEventListener("click", (e) => {
    e.stopPropagation();
    api.sendConfirmAction?.(true);
  });

  // Smooth JS delta drag to move the floating white caption to any desktop corner
  let dragging = false;
  let lastX = 0;
  let lastY = 0;

  pillEl?.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest("button")) return;
    dragging = true;
    lastX = e.screenX;
    lastY = e.screenY;
    pillEl.classList.add("is-dragging");
    api.setDragging(true);
  });

  window.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.screenX - lastX;
    const dy = e.screenY - lastY;
    lastX = e.screenX;
    lastY = e.screenY;
    if (dx !== 0 || dy !== 0) {
      api.moveBy(dx, dy);
    }
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    pillEl?.classList.remove("is-dragging");
    api.setDragging(false);
    reportHitRect();
  };

  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
}
