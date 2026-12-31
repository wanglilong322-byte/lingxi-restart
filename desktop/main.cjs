"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
} = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {
  TAKEOVER_DISTANCE_PX,
  AI_ACTION_GRACE_MS,
  createMouseTakeoverGuard,
} = require("./takeover-guard.cjs");
const { createWinMouseHook } = require("./win-mouse-hook.cjs");

const takeoverGuard = createMouseTakeoverGuard({
  thresholdPx: TAKEOVER_DISTANCE_PX,
  aiGraceMs: AI_ACTION_GRACE_MS,
});

function triggerMouseTakeover(distance, source = "poll-fallback") {
  console.log(`[Lingxi Native] USER_MOUSE_TAKEOVER dist=${distance}px (source=${source}) -> yielding control silently`);
  postInterruptToServer("user_mouse_takeover");
  if (mainWindow && !mainWindow.isDestroyed()) {
    sendHostCommand({ type: "mouse-takeover", distance });
  }
}

const winMouseHook = createWinMouseHook({
  onReady: () => {
    console.log("[Lingxi Native] WIN_MOUSE_HOOK_READY (LLMHF_INJECTED hardware guard active)");
  },
  onError: (err) => {
    console.warn(`[Lingxi Native] WIN_MOUSE_HOOK_ERR ${err instanceof Error ? err.message : String(err)}`);
  },
  onHumanMove: (pt) => {
    if (!takeoverGuard.isActive()) return;
    const check = takeoverGuard.reportPhysicalHumanMove(pt, Date.now());
    if (check.triggered) {
      triggerMouseTakeover(check.distance, "hw-hook");
    }
  },
});

const PROJECT_ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 18765);
const ISLAND_URL = `http://127.0.0.1:${PORT}/island`;
const SUBTITLE_URL = `http://127.0.0.1:${PORT}/subtitle`;
const CONSOLE_URL = `http://127.0.0.1:${PORT}/`;
const ICO_PATH = path.join(PROJECT_ROOT, "desktop", "lingxi-island.ico");
const PNG_ICON_PATH = path.join(PROJECT_ROOT, "ui", "public", "favicon.png");
const ICON_PATH = fs.existsSync(ICO_PATH) ? ICO_PATH : PNG_ICON_PATH;
const USER_DATA_DIR = path.join(PROJECT_ROOT, "data", "electron-user-data");
const SUBTITLE_POS_FILE = path.join(USER_DATA_DIR, "subtitle-pos.json");

const WIN_W = 560;
const WIN_H = 600;
const SUB_W = 680;
const SUB_H = 148;
const TOGGLE_HOTKEY = "CommandOrControl+Shift+L";
const VOICE_HOTKEY = "Alt+Space";
const STOP_HOTKEY = "CommandOrControl+Shift+X";
const HOTKEY_DEBOUNCE_MS = 350;

// Keep Electron cache isolated inside gitignored data/
fs.mkdirSync(USER_DATA_DIR, { recursive: true });
app.setPath("userData", USER_DATA_DIR);

// Parse optional diagnostic flag: --smoke-exit-ms=<ms>
let smokeExitMs = null;
for (const arg of process.argv.slice(1)) {
  const m = /^--smoke-exit-ms=(\d+)$/.exec(arg);
  if (m) {
    smokeExitMs = Math.max(200, Math.min(30_000, Number(m[1])));
  }
}

let mainWindow = null;
let consoleWindow = null;
let subtitleWindow = null;
let tray = null;
let serverChild = null;
let isPinned = true;
let autoHideEnabled = false;
let hitRect = { left: 170, top: 18, right: 390, bottom: 62 };
let isDragging = false;
let lastIgnoreMouse = true;
let subHitRect = { left: 160, top: 28, right: 500, bottom: 88 };
let subDragging = false;
let subLastIgnore = true;
let subSaveTimer = null;
let hitTimer = null;
let hotkeyRegistered = false;
let voiceHotkeyRegistered = false;
let stopHotkeyRegistered = false;
let lastToggleAt = 0;
let lastVoiceAt = 0;
let lastStopAt = 0;

function applyIgnoreMouse(nextIgnore) {
  const val = Boolean(nextIgnore);
  if (!mainWindow || mainWindow.isDestroyed() || val === lastIgnoreMouse) return;
  lastIgnoreMouse = val;
  if (val) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
}

function applySubIgnoreMouse(nextIgnore) {
  const val = Boolean(nextIgnore);
  if (!subtitleWindow || subtitleWindow.isDestroyed() || val === subLastIgnore) return;
  subLastIgnore = val;
  if (val) {
    subtitleWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    subtitleWindow.setIgnoreMouseEvents(false);
  }
}

function postInterruptToServer(reason) {
  try {
    const body = JSON.stringify({ reason });
    const req = http.request({
      host: "127.0.0.1",
      port: PORT,
      path: "/api/duplex/interrupt",
      method: "POST",
      timeout: 1500,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    });
    req.on("error", () => {});
    req.on("timeout", () => req.destroy());
    req.write(body);
    req.end();
  } catch {
    // Non-fatal
  }
}

function evaluateCursorHit() {
  const pt = screen.getCursorScreenPoint();
  // When the kernel WH_MOUSE_LL hook is active, only LLMHF_INJECTED==0 hardware events
  // trigger takeover — polling stays strictly as a fallback so AI moves never self-abort.
  if (!winMouseHook.isReady() && takeoverGuard.isActive()) {
    const check = takeoverGuard.sampleCursor(pt, Date.now());
    if (check.triggered) {
      triggerMouseTakeover(check.distance, "poll-fallback");
    }
  }
  const pad = 6;
  let nearAny = false;
  const mainVis = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  const subVis = Boolean(subtitleWindow && !subtitleWindow.isDestroyed() && subtitleWindow.isVisible());

  if (mainVis) {
    if (isDragging) {
      applyIgnoreMouse(false);
      nearAny = true;
    } else {
      const [wx, wy] = mainWindow.getPosition();
      const lx = pt.x - wx;
      const ly = pt.y - wy;
      const inside =
        lx >= hitRect.left - pad &&
        lx <= hitRect.right + pad &&
        ly >= hitRect.top - pad &&
        ly <= hitRect.bottom + pad;
      applyIgnoreMouse(!inside);
      if (
        lx >= hitRect.left - 120 &&
        lx <= hitRect.right + 120 &&
        ly >= hitRect.top - 120 &&
        ly <= hitRect.bottom + 120
      ) {
        nearAny = true;
      }
    }
  }

  if (subVis) {
    if (subDragging) {
      applySubIgnoreMouse(false);
      nearAny = true;
    } else {
      const [sx, sy] = subtitleWindow.getPosition();
      const slx = pt.x - sx;
      const sly = pt.y - sy;
      const subInside =
        slx >= subHitRect.left - pad &&
        slx <= subHitRect.right + pad &&
        sly >= subHitRect.top - pad &&
        sly <= subHitRect.bottom + pad;
      applySubIgnoreMouse(!subInside);
      if (
        slx >= subHitRect.left - 120 &&
        slx <= subHitRect.right + 120 &&
        sly >= subHitRect.top - 120 &&
        sly <= subHitRect.bottom + 120
      ) {
        nearAny = true;
      }
    }
  }

  return { anyVisible: mainVis || subVis, nearAny: nearAny || isDragging || subDragging || takeoverGuard.isActive() };
}

function scheduleHitTracker() {
  stopHitTracker();
  const { anyVisible, nearAny } = evaluateCursorHit();
  if (!anyVisible) return;
  const delayMs = nearAny ? 33 : 120;
  hitTimer = setTimeout(scheduleHitTracker, delayMs);
}

function wakeIslandWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.showInactive();
  }
  scheduleHitTracker();
}

function getDefaultSubtitlePosition() {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(wa.x + (wa.width - SUB_W) / 2),
    y: Math.round(wa.y + wa.height - SUB_H - 22),
  };
}

function clampSubtitlePosition(x, y) {
  const refPoint = { x: Math.round(x + SUB_W / 2), y: Math.round(y + SUB_H / 2) };
  const wa = screen.getDisplayNearestPoint(refPoint).workArea;
  return {
    x: Math.max(wa.x - 100, Math.min(wa.x + wa.width - SUB_W + 100, Math.round(x))),
    y: Math.max(wa.y, Math.min(wa.y + wa.height - 60, Math.round(y))),
  };
}

function loadSubtitlePosition() {
  try {
    if (fs.existsSync(SUBTITLE_POS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SUBTITLE_POS_FILE, "utf8"));
      if (Number.isFinite(parsed?.x) && Number.isFinite(parsed?.y)) {
        return clampSubtitlePosition(parsed.x, parsed.y);
      }
    }
  } catch {
    // Fallback to default bottom-center
  }
  return getDefaultSubtitlePosition();
}

function saveSubtitlePositionDebounced(x, y) {
  clearTimeout(subSaveTimer);
  subSaveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(SUBTITLE_POS_FILE, JSON.stringify({ x, y }), "utf8");
    } catch {
      // Ignore write failure
    }
  }, 250);
}

function stopHitTracker() {
  if (hitTimer) {
    clearTimeout(hitTimer);
    hitTimer = null;
  }
}

function checkServerOnce(timeoutMs = 1200) {
  return new Promise((resolve) => {
    const req = http.get(ISLAND_URL, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

async function ensureServerReady() {
  if (await checkServerOnce()) {
    return "reused";
  }

  const nodeBin = process.platform === "win32" ? "node.exe" : "node";
  serverChild = spawn(nodeBin, [path.join(PROJECT_ROOT, "src", "shell", "start.ts")], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(PORT) },
    windowsHide: true,
    stdio: "ignore",
  });

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (await checkServerOnce(1000)) {
      return "spawned";
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`本地服务启动超时：${ISLAND_URL}`);
}

function getTargetSize() {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    width: Math.min(WIN_W, Math.max(360, wa.width - 16)),
    height: Math.min(WIN_H, Math.max(360, wa.height - 16)),
  };
}

function getCenteredPosition() {
  const wa = screen.getPrimaryDisplay().workArea;
  const { width } = getTargetSize();
  return {
    x: Math.round(wa.x + (wa.width - width) / 2),
    y: Math.round(wa.y + 4),
  };
}

function clampPosition(x, y) {
  const refPoint = { x: Math.round(x + WIN_W / 2), y: Math.round(y + 40) };
  const wa = screen.getDisplayNearestPoint(refPoint).workArea;
  const [w, h] = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getSize() : [WIN_W, WIN_H];
  const minX = wa.x - Math.round(w * 0.4);
  const maxX = wa.x + wa.width - Math.round(w * 0.6);
  const minY = wa.y;
  const maxY = wa.y + wa.height - Math.min(100, h);
  return {
    x: Math.max(minX, Math.min(maxX, Math.round(x))),
    y: Math.max(minY, Math.min(maxY, Math.round(y))),
  };
}

function isAllowedOrigin(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (
      u.protocol === "http:" &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost") &&
      String(u.port || 80) === String(PORT)
    );
  } catch {
    return false;
  }
}

function sendHostCommand(payload) {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send("island:host-command", payload);
  }
}

function openConsoleWindow() {
  if (consoleWindow && !consoleWindow.isDestroyed()) {
    if (consoleWindow.isMinimized()) {
      consoleWindow.restore();
    }
    consoleWindow.show();
    consoleWindow.focus();
    return;
  }

  consoleWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    center: true,
    show: false,
    backgroundColor: "#060a14",
    autoHideMenuBar: true,
    title: "灵犀 · 指挥台",
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  consoleWindow.once("ready-to-show", () => {
    if (consoleWindow && !consoleWindow.isDestroyed()) {
      consoleWindow.show();
      consoleWindow.focus();
    }
  });

  consoleWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOrigin(url)) {
      return { action: "allow" };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  consoleWindow.on("closed", () => {
    consoleWindow = null;
  });

  consoleWindow.loadURL(CONSOLE_URL);
}

function rebuildTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: "展开/收起灵动岛 (Ctrl+Shift+L)",
      click: () => {
        wakeIslandWindow();
        sendHostCommand({ type: "toggle-drawer" });
      },
    },
    {
      label: "语音输入 (Alt+Space)",
      click: () => {
        sendHostCommand({ type: "toggle-voice" });
      },
    },
    {
      label: "急停当前任务 (Ctrl+Shift+X)",
      click: () => {
        sendHostCommand({ type: "emergency-stop" });
      },
    },
    { type: "separator" },
    {
      label: "展开快捷面板",
      click: () => {
        wakeIslandWindow();
        sendHostCommand({ type: "set-state", value: "drawer" });
      },
    },
    {
      label: "收起为胶囊",
      click: () => {
        wakeIslandWindow();
        sendHostCommand({ type: "set-state", value: "idle" });
      },
    },
    { type: "separator" },
    {
      label: "重置灵动岛到顶部居中",
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const pos = getCenteredPosition();
        mainWindow.setPosition(pos.x, pos.y, false);
        wakeIslandWindow();
      },
    },
    {
      label: "重置字幕气泡到底部居中",
      click: () => {
        if (!subtitleWindow || subtitleWindow.isDestroyed()) return;
        const pos = getDefaultSubtitlePosition();
        subtitleWindow.setPosition(pos.x, pos.y, false);
        saveSubtitlePositionDebounced(pos.x, pos.y);
      },
    },
    {
      label: "窗口置顶",
      type: "checkbox",
      checked: isPinned,
      click: (item) => {
        setPinnedState(Boolean(item.checked));
      },
    },
    { type: "separator" },
    {
      label: "进入指挥台",
      click: () => {
        openConsoleWindow();
      },
    },
    {
      label: "退出灵犀灵动岛",
      click: () => app.quit(),
    },
  ]);
  tray.setContextMenu(menu);
}

function setPinnedState(nextPinned, notifyRenderer = true) {
  isPinned = Boolean(nextPinned);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(isPinned, isPinned ? "screen-saver" : "normal");
  }
  rebuildTrayMenu();
  if (notifyRenderer) {
    sendHostCommand({ type: "pin-changed", value: isPinned });
  }
}

function createTray() {
  const trayPath = fs.existsSync(ICO_PATH) ? ICO_PATH : PNG_ICON_PATH;
  if (!fs.existsSync(trayPath)) return;
  const img = nativeImage.createFromPath(trayPath);
  if (img.isEmpty()) return;
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  tray.setToolTip("灵犀 · Dynamic Island");
  tray.on("click", () => {
    wakeIslandWindow();
    sendHostCommand({ type: "toggle-drawer" });
  });
  rebuildTrayMenu();
}

function getEnvInfo() {
  const display =
    mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds())
      : screen.getPrimaryDisplay();
  const scaleFactor = display.scaleFactor || 1;
  return {
    mode: "electron-native",
    electronVersion: process.versions.electron,
    platform: process.platform,
    scaleFactor,
    dpi: Math.round(scaleFactor * 96),
    workArea: display.workArea,
    bounds: display.bounds,
    alwaysOnTop: isPinned,
    hotkey: "Ctrl+Shift+L",
    hotkeyRegistered,
    voiceHotkey: VOICE_HOTKEY,
    voiceHotkeyRegistered,
    stopHotkey: "Ctrl+Shift+X",
    stopHotkeyRegistered,
  };
}

function registerIpc() {
  ipcMain.on("island:set-ignore-mouse", (_event, ignore) => {
    applyIgnoreMouse(Boolean(ignore));
  });

  ipcMain.on("island:set-hit-rect", (_event, rect) => {
    if (!rect || typeof rect !== "object") return;
    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number(rect.right);
    const bottom = Number(rect.bottom);
    if (
      Number.isFinite(left) &&
      Number.isFinite(top) &&
      Number.isFinite(right) &&
      Number.isFinite(bottom) &&
      right > left &&
      bottom > top
    ) {
      hitRect = { left, top, right, bottom };
      evaluateCursorHit();
    }
  });

  ipcMain.on("island:set-dragging", (_event, dragging) => {
    isDragging = Boolean(dragging);
    scheduleHitTracker();
  });

  ipcMain.on("island:set-always-on-top", (_event, pinned) => {
    setPinnedState(Boolean(pinned), false);
  });

  ipcMain.on("island:set-auto-hide", (_event, enabled) => {
    autoHideEnabled = Boolean(enabled);
    if (!autoHideEnabled) {
      wakeIslandWindow();
    }
  });

  ipcMain.on("island:ai-task-state", (_event, active) => {
    takeoverGuard.setAiActive(Boolean(active), screen.getCursorScreenPoint(), Date.now());
    if (active) {
      scheduleHitTracker();
    }
  });

  ipcMain.on("island:ai-cursor-action", (_event, payload) => {
    const pt =
      payload && typeof payload.x === "number" && typeof payload.y === "number"
        ? { x: payload.x, y: payload.y }
        : null;
    takeoverGuard.notifyAiAction(pt, Date.now());
  });

  ipcMain.on("island:hide", () => {
    if (autoHideEnabled && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.hide();
    }
  });

  ipcMain.on("island:wake", () => {
    wakeIslandWindow();
  });

  ipcMain.on("island:subtitle-update", (_event, payload) => {
    if (!subtitleWindow || subtitleWindow.isDestroyed()) return;
    const safe = payload && typeof payload === "object" ? payload : { visible: false };
    subtitleWindow.webContents.send("subtitle:update", safe);
    if (safe.visible && String(safe.text ?? "").trim().length > 0) {
      if (!subtitleWindow.isVisible()) {
        subtitleWindow.showInactive();
      }
      scheduleHitTracker();
    } else if (subtitleWindow.isVisible()) {
      subtitleWindow.hide();
      applySubIgnoreMouse(true);
    }
  });

  ipcMain.on("subtitle:confirm-action", (_event, accepted) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send("island:subtitle-confirm-action", Boolean(accepted));
    }
  });

  ipcMain.on("subtitle:set-hit-rect", (_event, rect) => {
    if (!rect || typeof rect !== "object") return;
    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number(rect.right);
    const bottom = Number(rect.bottom);
    if (
      Number.isFinite(left) &&
      Number.isFinite(top) &&
      Number.isFinite(right) &&
      Number.isFinite(bottom) &&
      right > left &&
      bottom > top
    ) {
      subHitRect = { left, top, right, bottom };
      evaluateCursorHit();
    }
  });

  ipcMain.on("subtitle:set-dragging", (_event, dragging) => {
    subDragging = Boolean(dragging);
    scheduleHitTracker();
  });

  ipcMain.on("subtitle:move-by", (_event, payload) => {
    if (!subtitleWindow || subtitleWindow.isDestroyed()) return;
    const dx = Math.round(Number(payload?.dx) || 0);
    const dy = Math.round(Number(payload?.dy) || 0);
    if (dx === 0 && dy === 0) return;
    const [curX, curY] = subtitleWindow.getPosition();
    const clamped = clampSubtitlePosition(curX + dx, curY + dy);
    subtitleWindow.setPosition(clamped.x, clamped.y, false);
    saveSubtitlePositionDebounced(clamped.x, clamped.y);
  });

  ipcMain.on("subtitle:reset-position", () => {
    if (!subtitleWindow || subtitleWindow.isDestroyed()) return;
    const pos = getDefaultSubtitlePosition();
    subtitleWindow.setPosition(pos.x, pos.y, false);
    saveSubtitlePositionDebounced(pos.x, pos.y);
  });

  ipcMain.on("island:move-by", (_event, payload) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const dx = Math.round(Number(payload?.dx) || 0);
    const dy = Math.round(Number(payload?.dy) || 0);
    if (dx === 0 && dy === 0) return;
    const [curX, curY] = mainWindow.getPosition();
    const clamped = clampPosition(curX + dx, curY + dy);
    // Use setPosition (not setBounds) to prevent Windows DPI rounding drift
    mainWindow.setPosition(clamped.x, clamped.y, false);
  });

  ipcMain.on("island:reset-position", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const pos = getCenteredPosition();
    mainWindow.setPosition(pos.x, pos.y, false);
  });

  ipcMain.on("island:open-console", () => {
    openConsoleWindow();
  });

  ipcMain.handle("island:get-env", () => getEnvInfo());

  ipcMain.on("island:quit", () => {
    app.quit();
  });
}

function createWindow() {
  const { width, height } = getTargetSize();
  const { x, y } = getCenteredPosition();

  mainWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    show: false,
    title: "灵犀 · Dynamic Island",
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.setAlwaysOnTop(true, "screen-saver");
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (!targetUrl.startsWith(ISLAND_URL)) {
      event.preventDefault();
      if (isAllowedOrigin(targetUrl)) {
        openConsoleWindow();
      }
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedOrigin(url)) {
      openConsoleWindow();
    } else {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.once("did-finish-load", () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.showInactive();
    scheduleHitTracker();

    const envInfo = getEnvInfo();
    const readyPayload = {
      ok: true,
      ...envInfo,
      windowBounds: mainWindow.getBounds(),
      transparent: true,
      frameless: true,
      clickThrough: true,
      hwndAlwaysOnTop: mainWindow.isAlwaysOnTop(),
      url: ISLAND_URL,
    };
    console.log(`[Lingxi Native] READY ${JSON.stringify(readyPayload)}`);

    if (smokeExitMs !== null) {
      setTimeout(() => {
        app.quit();
      }, smokeExitMs);
    }
  });

  mainWindow.on("closed", () => {
    stopHitTracker();
    if (subtitleWindow && !subtitleWindow.isDestroyed()) {
      subtitleWindow.close();
    }
    if (consoleWindow && !consoleWindow.isDestroyed()) {
      consoleWindow.close();
    }
    mainWindow = null;
  });

  mainWindow.loadURL(ISLAND_URL);
}

function createSubtitleWindow() {
  const pos = loadSubtitlePosition();
  subtitleWindow = new BrowserWindow({
    x: pos.x,
    y: pos.y,
    width: SUB_W,
    height: SUB_H,
    frame: false,
    transparent: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    title: "灵犀 · 实时字幕",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  subtitleWindow.setAlwaysOnTop(true, "screen-saver");
  subtitleWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  subtitleWindow.setIgnoreMouseEvents(true, { forward: true });

  subtitleWindow.on("closed", () => {
    subtitleWindow = null;
  });

  subtitleWindow.loadURL(SUBTITLE_URL);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock && smokeExitMs === null) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      wakeIslandWindow();
      sendHostCommand({ type: "set-state", value: "drawer" });
    }
  });

  app.whenReady().then(async () => {
    try {
      const serverMode = await ensureServerReady();
      console.log(`[Lingxi Native] Local server ${serverMode} → ${ISLAND_URL}`);
    } catch (err) {
      console.error("[Lingxi Native] Error:", err instanceof Error ? err.message : String(err));
      app.exit(1);
      return;
    }

    // Allow microphone access strictly for localhost island/console origins
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const allowed =
        (permission === "media" || permission === "microphone") &&
        isAllowedOrigin(webContents.getURL());
      callback(allowed);
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      if (permission === "media" || permission === "microphone") {
        return webContents ? isAllowedOrigin(webContents.getURL()) : true;
      }
      return false;
    });

    registerIpc();
    createWindow();
    createSubtitleWindow();
    createTray();
    winMouseHook.start();

    const { HOTKEY_DEBOUNCE_MS, createDebounceGuard } = require("./hotkey-guard.cjs");
    const shouldToggle = createDebounceGuard(HOTKEY_DEBOUNCE_MS);
    const shouldVoice = createDebounceGuard(HOTKEY_DEBOUNCE_MS);
    const shouldStop = createDebounceGuard(HOTKEY_DEBOUNCE_MS);

    hotkeyRegistered = globalShortcut.register(TOGGLE_HOTKEY, () => {
      const now = Date.now();
      if (!shouldToggle(now)) return;
      console.log(`[Lingxi Native] HOTKEY_TRIGGERED ${TOGGLE_HOTKEY}`);
      wakeIslandWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        sendHostCommand({ type: "toggle-drawer" });
      }
    });
    console.log(`[Lingxi Native] HOTKEY_REGISTER ${TOGGLE_HOTKEY} ok=${hotkeyRegistered}`);

    voiceHotkeyRegistered = globalShortcut.register(VOICE_HOTKEY, () => {
      const now = Date.now();
      if (!shouldVoice(now)) return;
      console.log(`[Lingxi Native] VOICE_HOTKEY_TRIGGERED ${VOICE_HOTKEY}`);
      if (mainWindow && !mainWindow.isDestroyed()) {
        sendHostCommand({ type: "toggle-voice" });
      }
    });
    console.log(`[Lingxi Native] VOICE_HOTKEY_REGISTER ${VOICE_HOTKEY} ok=${voiceHotkeyRegistered}`);

    stopHotkeyRegistered = globalShortcut.register(STOP_HOTKEY, () => {
      const now = Date.now();
      if (!shouldStop(now)) return;
      console.log(`[Lingxi Native] STOP_HOTKEY_TRIGGERED ${STOP_HOTKEY}`);
      if (mainWindow && !mainWindow.isDestroyed()) {
        sendHostCommand({ type: "emergency-stop" });
      }
    });
    console.log(`[Lingxi Native] STOP_HOTKEY_REGISTER ${STOP_HOTKEY} ok=${stopHotkeyRegistered}`);

    const reposition = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const [curX, curY] = mainWindow.getPosition();
      const clamped = clampPosition(curX, curY);
      mainWindow.setPosition(clamped.x, clamped.y, false);
    };
    screen.on("display-metrics-changed", reposition);
    screen.on("display-added", reposition);
    screen.on("display-removed", reposition);
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    winMouseHook.stop();
  });

  app.on("before-quit", () => {
    stopHitTracker();
    winMouseHook.stop();
    if (serverChild && !serverChild.killed && serverChild.exitCode === null) {
      serverChild.kill("SIGTERM");
    }
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
