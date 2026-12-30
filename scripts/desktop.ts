import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 18765);
const ISLAND_URL = `http://127.0.0.1:${PORT}/island`;
const PROFILE_DIR = path.join(PROJECT_ROOT, "data", "desktop-profile");

function findDesktopBrowser(): { name: string; exe: string } | null {
  const candidates: Array<{ name: string; exe: string }> = [
    { name: "Microsoft Edge", exe: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" },
    { name: "Microsoft Edge (x64)", exe: "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe" },
    { name: "Google Chrome", exe: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" },
  ];
  for (const c of candidates) {
    if (fs.existsSync(c.exe)) return c;
  }
  return null;
}

async function isServerReady(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(ISLAND_URL, { signal: controller.signal });
    clearTimeout(timer);
    return res.status === 200;
  } catch {
    return false;
  }
}

async function waitForServer(timeoutMs = 15_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isServerReady()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function getScreenWidth(): number {
  if (process.platform !== "win32") return 1920;
  try {
    const r = spawnSync(
      "powershell.exe",
      ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea.Width"],
      { encoding: "utf8", timeout: 4000, windowsHide: true },
    );
    const w = Number.parseInt((r.stdout || "").trim(), 10);
    if (Number.isFinite(w) && w >= 640) return w;
  } catch {
    // Fallback to default width
  }
  return 1920;
}

function nudgeTopMostByTitle(titleToken: string): void {
  if (process.platform !== "win32") return;
  const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinTop {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
}
"@
$HWND_TOPMOST = [IntPtr](-1)
$SWP_NOMOVE = 0x0002
$SWP_NOSIZE = 0x0001
$SWP_NOACTIVATE = 0x0010
for ($i = 0; $i -lt 12; $i++) {
  $p = Get-Process | Where-Object { $_.MainWindowTitle -like '*${titleToken}*' -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($p) {
    [void][WinTop]::SetWindowPos($p.MainWindowHandle, $HWND_TOPMOST, 0, 0, 0, 0, $SWP_NOMOVE -bor $SWP_NOSIZE -bor $SWP_NOACTIVATE)
    Write-Output "TOPMOST_OK:$($p.Id)"
    break
  }
  Start-Sleep -Milliseconds 300
}
`.trim();
  try {
    spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], {
      windowsHide: true,
      stdio: "ignore",
    }).unref();
  } catch {
    // Graceful no-op if OS blocks topmost nudge
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const browser = findDesktopBrowser();
  if (!browser) {
    throw new Error("未找到 Microsoft Edge 或 Google Chrome，无法启动轻量桌面悬浮窗。");
  }

  let serverChild: ChildProcess | null = null;
  const alreadyUp = await isServerReady();

  if (!alreadyUp && !dryRun) {
    serverChild = spawn(process.execPath, [path.join(PROJECT_ROOT, "src", "shell", "start.ts")], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PORT: String(PORT) },
      stdio: "inherit",
    });
    const ready = await waitForServer();
    if (!ready) {
      serverChild.kill("SIGTERM");
      throw new Error(`启动本地服务超时：${ISLAND_URL}`);
    }
  }

  const winWidth = 440;
  const winHeight = 460;
  const screenW = getScreenWidth();
  const posX = Math.max(0, Math.round((screenW - winWidth) / 2));
  const posY = 18;

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: "chromium-app",
          browser: browser.name,
          exe: browser.exe,
          url: ISLAND_URL,
          serverAlreadyUp: alreadyUp,
          windowSize: `${winWidth},${winHeight}`,
          windowPosition: `${posX},${posY}`,
          caveat: "Chromium --app mode keeps the repo zero-dependency (no 200MB Electron). Per-pixel transparent click-through margins require a native WebView2/Electron host; topmost is applied best-effort via Win32 SetWindowPos.",
        },
        null,
        2,
      ),
    );
    return;
  }

  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const appArgs = [
    `--app=${ISLAND_URL}`,
    `--user-data-dir=${PROFILE_DIR}`,
    `--window-size=${winWidth},${winHeight}`,
    `--window-position=${posX},${posY}`,
    "--disable-features=TranslateUI",
    "--no-first-run",
    "--no-default-browser-check",
  ];

  console.log(`[Lingxi Desktop] Launching ${browser.name} app window → ${ISLAND_URL} (server=${alreadyUp ? "reused" : "spawned"})`);
  const browserChild = spawn(browser.exe, appArgs, {
    cwd: PROJECT_ROOT,
    stdio: "ignore",
  });

  // Best-effort Win32 HWND_TOPMOST for the launched island window
  nudgeTopMostByTitle("lingxi-island");

  const cleanup = () => {
    if (serverChild && !serverChild.killed && serverChild.exitCode === null) {
      serverChild.kill("SIGTERM");
    }
  };

  process.on("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });

  browserChild.on("exit", (code) => {
    cleanup();
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("[Lingxi Desktop] Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
