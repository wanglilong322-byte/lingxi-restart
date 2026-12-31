import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const MAIN_ENTRY = path.join(PROJECT_ROOT, "desktop", "main.cjs");
const PORT = Number(process.env.PORT || 18765);
const ISLAND_URL = `http://127.0.0.1:${PORT}/island`;

const require = createRequire(import.meta.url);

function resolveElectron(): { exe: string; version: string } {
  let exe: unknown;
  try {
    exe = require("electron");
  } catch {
    throw new Error("未检测到 Electron，请先运行 `npm install` 安装开发依赖。");
  }
  if (typeof exe !== "string" || !fs.existsSync(exe)) {
    throw new Error("Electron 可执行文件缺失，请重新运行 `npm install -D electron`。");
  }
  let version = "unknown";
  try {
    const pkgPath = path.join(PROJECT_ROOT, "node_modules", "electron", "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { version?: string };
    if (pkg.version) version = pkg.version;
  } catch {
    // Ignore version read error
  }
  return { exe, version };
}

async function isServerReady(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(ISLAND_URL, { signal: controller.signal });
    clearTimeout(timer);
    return res.status === 200;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const passthroughArgs = args.filter((a) => a !== "--dry-run");
  const electron = resolveElectron();
  const alreadyUp = await isServerReady();

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: "electron-native",
          electronExe: electron.exe,
          electronVersion: electron.version,
          mainEntry: MAIN_ENTRY,
          url: ISLAND_URL,
          serverAlreadyUp: alreadyUp,
          transparent: true,
          frameless: true,
          clickThrough: true,
          alwaysOnTop: true,
          windowSize: "560x600",
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log(
    `[Lingxi Desktop] Launching Electron v${electron.version} native island → ${ISLAND_URL} (server=${alreadyUp ? "reused" : "auto-spawn"})`,
  );

  const child = spawn(electron.exe, [MAIN_ENTRY, ...passthroughArgs], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: "inherit",
  });

  const forwardSignal = (sig: NodeJS.Signals) => {
    if (!child.killed && child.exitCode === null) {
      child.kill(sig);
    }
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

main().catch((err) => {
  console.error("[Lingxi Desktop] Error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
