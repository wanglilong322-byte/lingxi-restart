"use strict";

const TAKEOVER_DISTANCE_PX = 48;
const AI_ACTION_GRACE_MS = 1200;

function isValidPoint(pt) {
  return Boolean(
    pt &&
      typeof pt.x === "number" &&
      typeof pt.y === "number" &&
      Number.isFinite(pt.x) &&
      Number.isFinite(pt.y),
  );
}

function createMouseTakeoverGuard(options = {}) {
  const thresholdPx =
    typeof options.thresholdPx === "number" && Number.isFinite(options.thresholdPx) && options.thresholdPx > 0
      ? options.thresholdPx
      : TAKEOVER_DISTANCE_PX;
  const aiGraceMs =
    typeof options.aiGraceMs === "number" && Number.isFinite(options.aiGraceMs) && options.aiGraceMs >= 0
      ? options.aiGraceMs
      : AI_ACTION_GRACE_MS;

  let active = false;
  let triggered = false;
  let anchor = null;
  let humanAnchor = null;
  let aiGraceUntil = 0;

  return {
    isActive() {
      return active && !triggered;
    },
    setAiActive(nextActive, cursorPt, now = Date.now()) {
      if (!Number.isFinite(now)) return;
      if (nextActive) {
        active = true;
        triggered = false;
        aiGraceUntil = 0;
        humanAnchor = null;
        anchor = isValidPoint(cursorPt) ? { x: cursorPt.x, y: cursorPt.y } : null;
      } else {
        active = false;
        triggered = false;
        anchor = null;
        humanAnchor = null;
        aiGraceUntil = 0;
      }
    },
    notifyAiAction(actionPt, now = Date.now()) {
      if (!Number.isFinite(now)) return;
      aiGraceUntil = Math.max(aiGraceUntil, now + aiGraceMs);
      if (isValidPoint(actionPt)) {
        anchor = { x: actionPt.x, y: actionPt.y };
      }
    },
    /**
     * Kernel-verified physical hardware mouse move (LLMHF_INJECTED == 0).
     * Never suppressed by aiGraceUntil and never affected by AI cursor jumps.
     */
    reportPhysicalHumanMove(pt, now = Date.now()) {
      if (!active || triggered || !isValidPoint(pt) || !Number.isFinite(now)) {
        return { triggered: false, distance: 0 };
      }
      if (!humanAnchor) {
        humanAnchor = { x: pt.x, y: pt.y };
        return { triggered: false, distance: 0 };
      }
      const dist = Math.hypot(pt.x - humanAnchor.x, pt.y - humanAnchor.y);
      if (dist >= thresholdPx) {
        triggered = true;
        active = false;
        return { triggered: true, distance: Math.round(dist) };
      }
      return { triggered: false, distance: Math.round(dist) };
    },
    sampleCursor(pt, now = Date.now()) {
      if (!active || triggered || !isValidPoint(pt) || !Number.isFinite(now)) {
        return { triggered: false, distance: 0 };
      }
      if (now <= aiGraceUntil) {
        anchor = { x: pt.x, y: pt.y };
        return { triggered: false, distance: 0 };
      }
      if (!anchor) {
        anchor = { x: pt.x, y: pt.y };
        return { triggered: false, distance: 0 };
      }
      const dist = Math.hypot(pt.x - anchor.x, pt.y - anchor.y);
      if (dist >= thresholdPx) {
        triggered = true;
        active = false;
        return { triggered: true, distance: Math.round(dist) };
      }
      return { triggered: false, distance: Math.round(dist) };
    },
  };
}

module.exports = {
  TAKEOVER_DISTANCE_PX,
  AI_ACTION_GRACE_MS,
  createMouseTakeoverGuard,
};
