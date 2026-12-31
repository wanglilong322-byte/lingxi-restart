"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lingxiDesktop", {
  isNative: true,
  setIgnoreMouseEvents(ignore) {
    ipcRenderer.send("island:set-ignore-mouse", Boolean(ignore));
  },
  setHitRect(rect) {
    if (!rect || typeof rect !== "object") return;
    ipcRenderer.send("island:set-hit-rect", {
      left: Number(rect.left) || 0,
      top: Number(rect.top) || 0,
      right: Number(rect.right) || 0,
      bottom: Number(rect.bottom) || 0,
    });
  },
  setDragging(dragging) {
    ipcRenderer.send("island:set-dragging", Boolean(dragging));
  },
  setAlwaysOnTop(pinned) {
    ipcRenderer.send("island:set-always-on-top", Boolean(pinned));
  },
  setAutoHide(enabled) {
    ipcRenderer.send("island:set-auto-hide", Boolean(enabled));
  },
  setAiTaskState(active) {
    ipcRenderer.send("island:ai-task-state", Boolean(active));
  },
  notifyAiCursorAction(payload) {
    ipcRenderer.send("island:ai-cursor-action", payload && typeof payload === "object" ? payload : {});
  },
  hideIsland() {
    ipcRenderer.send("island:hide");
  },
  wakeIsland() {
    ipcRenderer.send("island:wake");
  },
  updateSubtitle(payload) {
    ipcRenderer.send("island:subtitle-update", payload && typeof payload === "object" ? payload : { visible: false });
  },
  moveBy(dx, dy) {
    ipcRenderer.send("island:move-by", {
      dx: Number(dx) || 0,
      dy: Number(dy) || 0,
    });
  },
  resetPosition() {
    ipcRenderer.send("island:reset-position");
  },
  openConsole() {
    ipcRenderer.send("island:open-console");
  },
  getEnv() {
    return ipcRenderer.invoke("island:get-env");
  },
  quit() {
    ipcRenderer.send("island:quit");
  },
  onHostCommand(callback) {
    if (typeof callback !== "function") {
      return () => {};
    }
    const listener = (_event, payload) => {
      callback(payload);
    };
    ipcRenderer.on("island:host-command", listener);
    return () => {
      ipcRenderer.removeListener("island:host-command", listener);
    };
  },
  onSubtitleConfirmAction(callback) {
    if (typeof callback !== "function") {
      return () => {};
    }
    const listener = (_event, accepted) => {
      callback(Boolean(accepted));
    };
    ipcRenderer.on("island:subtitle-confirm-action", listener);
    return () => {
      ipcRenderer.removeListener("island:subtitle-confirm-action", listener);
    };
  },
});

contextBridge.exposeInMainWorld("lingxiSubtitle", {
  isNative: true,
  setHitRect(rect) {
    if (!rect || typeof rect !== "object") return;
    ipcRenderer.send("subtitle:set-hit-rect", {
      left: Number(rect.left) || 0,
      top: Number(rect.top) || 0,
      right: Number(rect.right) || 0,
      bottom: Number(rect.bottom) || 0,
    });
  },
  setDragging(dragging) {
    ipcRenderer.send("subtitle:set-dragging", Boolean(dragging));
  },
  moveBy(dx, dy) {
    ipcRenderer.send("subtitle:move-by", {
      dx: Number(dx) || 0,
      dy: Number(dy) || 0,
    });
  },
  resetPosition() {
    ipcRenderer.send("subtitle:reset-position");
  },
  sendConfirmAction(accepted) {
    ipcRenderer.send("subtitle:confirm-action", Boolean(accepted));
  },
  onUpdate(callback) {
    if (typeof callback !== "function") {
      return () => {};
    }
    const listener = (_event, payload) => {
      callback(payload);
    };
    ipcRenderer.on("subtitle:update", listener);
    return () => {
      ipcRenderer.removeListener("subtitle:update", listener);
    };
  },
});
