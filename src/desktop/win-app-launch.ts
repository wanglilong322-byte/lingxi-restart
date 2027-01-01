import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DANGEROUS_LAUNCH_TARGETS, findSecretOrProtectedViolation } from "../gate/hard-gate.ts";

export interface ResolvedAppTarget {
  path: string;
  source: "direct-path" | "shortcut" | "running-process" | "app-path";
  matchedName: string;
}

export interface ResolveAppOutcome {
  ok: boolean;
  target?: ResolvedAppTarget;
  blocked?: boolean;
  reason?: string;
}

export interface ResolveAppOptions {
  shortcutDirs?: string[];
  skipProcessProbe?: boolean;
  env?: NodeJS.ProcessEnv;
}

export const APP_NAME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  qq: ["QQ", "QQNT", "腾讯QQ"],
  "腾讯qq": ["QQ", "QQNT", "腾讯QQ"],
  wechat: ["WeChat", "Weixin", "微信"],
  weixin: ["Weixin", "WeChat", "微信"],
  "微信": ["WeChat", "Weixin", "微信"],
  notepad: ["notepad", "记事本"],
  "记事本": ["notepad", "记事本"],
  calc: ["calc", "计算器"],
  "计算器": ["calc", "计算器"],
  mspaint: ["mspaint", "画图"],
  "画图": ["mspaint", "画图"],
  explorer: ["explorer", "文件资源管理器", "资源管理器"],
  "资源管理器": ["explorer", "文件资源管理器", "资源管理器"],
  chrome: ["chrome", "Google Chrome", "谷歌浏览器"],
  "谷歌浏览器": ["chrome", "Google Chrome", "谷歌浏览器"],
  "浏览器": ["chrome", "msedge", "Google Chrome", "Microsoft Edge"],
  edge: ["msedge", "Microsoft Edge"],
  dingtalk: ["DingTalk", "钉钉"],
  "钉钉": ["DingTalk", "钉钉"],
  feishu: ["Feishu", "Lark", "飞书"],
  lark: ["Lark", "Feishu", "飞书"],
  "飞书": ["Feishu", "Lark", "飞书"],
  wxwork: ["WXWork", "企业微信"],
  "企业微信": ["WXWork", "企业微信"],
  wemeet: ["WeMeet", "腾讯会议"],
  "腾讯会议": ["WeMeet", "腾讯会议"],
  cloudmusic: ["cloudmusic", "网易云音乐"],
  "网易云音乐": ["cloudmusic", "网易云音乐"],
  "剪映": ["JianyingPro", "剪映", "剪映专业版"],
  obsidian: ["Obsidian"],
  vscode: ["Code", "Visual Studio Code"],
  code: ["Code", "Visual Studio Code"],
};

const LAUNCH_FLAGS_WITH_VALUE: ReadonlySet<string> = new Set([
  "--timeout",
  "--arg",
  "--env",
  "--cwd",
  "--session",
  "--agent-id",
  "--screenshot",
  "--trace",
  "--cdp",
  "--wait-for",
  "--wait-for-gone",
  "--wait-timeout",
  "-w",
]);

export function extractLaunchAppArg(args: string[]): string | null {
  for (let i = 0; i < args.length; i += 1) {
    const arg = String(args[i] ?? "").trim();
    if (!arg) continue;
    if (arg === "--app" && i + 1 < args.length) {
      const val = String(args[i + 1] ?? "").trim();
      return val || null;
    }
    if (arg.startsWith("--app=")) {
      const val = arg.slice("--app=".length).trim();
      return val || null;
    }
    if (LAUNCH_FLAGS_WITH_VALUE.has(arg.toLowerCase())) {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      continue;
    }
    return arg;
  }
  return null;
}

function expandCandidates(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  const base = lower.replace(/\.(exe|lnk)$/i, "");
  const set = new Set<string>([trimmed, trimmed.replace(/\.(exe|lnk)$/i, "")]);
  for (const alias of APP_NAME_ALIASES[lower] ?? APP_NAME_ALIASES[base] ?? []) {
    set.add(alias);
  }
  return [...set].filter(Boolean);
}

function isBlockedTargetPath(candidatePath: string): string | null {
  const redline = findSecretOrProtectedViolation(candidatePath);
  if (redline) {
    return `Matched hard-boundary redline: ${redline}`;
  }
  const stem = path.win32
    .basename(candidatePath)
    .trim()
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|com|ps1|lnk)$/i, "");
  if (DANGEROUS_LAUNCH_TARGETS.has(stem)) {
    return `Dangerous launch target '${stem}' is blocked in automatic fallback`;
  }
  return null;
}

function defaultShortcutDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = [];
  if (env.USERPROFILE) dirs.push(path.join(env.USERPROFILE, "Desktop"));
  if (env.PUBLIC) dirs.push(path.join(env.PUBLIC, "Desktop"));
  if (env.APPDATA) dirs.push(path.join(env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs"));
  if (env.ProgramData) dirs.push(path.join(env.ProgramData, "Microsoft", "Windows", "Start Menu", "Programs"));
  return dirs;
}

function walkLnkFiles(dir: string, maxDepth: number, out: string[], depth = 0): void {
  if (depth > maxDepth || !fs.existsSync(dir)) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkLnkFiles(full, maxDepth, out, depth + 1);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".lnk")) {
      out.push(full);
    }
  }
}

function findShortcutMatch(candidates: string[], dirs: string[]): ResolvedAppTarget | null {
  const files: string[] = [];
  for (const dir of dirs) {
    walkLnkFiles(dir, 3, files);
  }
  const loweredCandidates = candidates.map((c) => c.toLowerCase());

  // 1. Exact stem match first
  for (const file of files) {
    const stem = path.win32.basename(file, path.win32.extname(file)).trim().toLowerCase();
    const hitIdx = loweredCandidates.indexOf(stem);
    if (hitIdx >= 0) {
      return {
        path: file,
        source: "shortcut",
        matchedName: path.win32.basename(file),
      };
    }
  }

  // 2. Substring match fallback (ignore uninstaller shortcuts)
  for (const file of files) {
    const stem = path.win32.basename(file, path.win32.extname(file)).trim().toLowerCase();
    if (stem.includes("uninstall") || stem.includes("卸载")) continue;
    for (const c of loweredCandidates) {
      if (c.length >= 2 && stem.includes(c)) {
        return {
          path: file,
          source: "shortcut",
          matchedName: path.win32.basename(file),
        };
      }
    }
  }
  return null;
}

function probeRunningProcessAndAppPaths(
  candidates: string[],
): Promise<ResolvedAppTarget | null> {
  if (process.platform !== "win32" || candidates.length === 0) {
    return Promise.resolve(null);
  }
  const script = `
$cands = ($env:LX_APP_CANDS -split '\\|') | Where-Object { $_ };
foreach ($c in $cands) {
  $p = Get-Process -Name $c -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1;
  if ($p -and (Test-Path $p.Path)) {
    @{ source = 'running-process'; path = $p.Path; matchedName = $p.ProcessName } | ConvertTo-Json -Compress;
    exit 0;
  }
}
foreach ($c in $cands) {
  foreach ($hive in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths')) {
    $key = Join-Path $hive ($c + '.exe');
    if (Test-Path $key) {
      $val = (Get-ItemProperty $key -ErrorAction SilentlyContinue).'(default)';
      if ($val -and (Test-Path $val)) {
        @{ source = 'app-path'; path = $val; matchedName = $c } | ConvertTo-Json -Compress;
        exit 0;
      }
    }
  }
}
`;
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-Command", script],
      {
        windowsHide: true,
        timeout: 4_000,
        encoding: "utf8",
        env: { ...process.env, LX_APP_CANDS: candidates.join("|") },
      },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as {
            source?: "running-process" | "app-path";
            path?: string;
            matchedName?: string;
          };
          if (parsed.path && parsed.source) {
            resolve({
              path: parsed.path,
              source: parsed.source,
              matchedName: parsed.matchedName ?? path.win32.basename(parsed.path),
            });
            return;
          }
        } catch {
          // ignore parse error
        }
        resolve(null);
      },
    );
  });
}

export async function resolveWindowsAppTarget(
  appQuery: string,
  options: ResolveAppOptions = {},
): Promise<ResolveAppOutcome> {
  const trimmed = String(appQuery ?? "").trim();
  if (!trimmed) {
    return { ok: false, reason: "Empty app name" };
  }

  const directBlock = isBlockedTargetPath(trimmed);
  if (directBlock) {
    return { ok: false, blocked: true, reason: directBlock };
  }

  if (fs.existsSync(trimmed) && fs.statSync(trimmed).isFile()) {
    return {
      ok: true,
      target: {
        path: trimmed,
        source: "direct-path",
        matchedName: path.win32.basename(trimmed),
      },
    };
  }

  const candidates = expandCandidates(trimmed);
  const dirs = options.shortcutDirs ?? defaultShortcutDirs(options.env);
  const shortcut = findShortcutMatch(candidates, dirs);
  if (shortcut) {
    const blocked = isBlockedTargetPath(shortcut.path);
    if (blocked) return { ok: false, blocked: true, reason: blocked };
    return { ok: true, target: shortcut };
  }

  if (!options.skipProcessProbe) {
    const probed = await probeRunningProcessAndAppPaths(candidates);
    if (probed) {
      const blocked = isBlockedTargetPath(probed.path);
      if (blocked) return { ok: false, blocked: true, reason: blocked };
      return { ok: true, target: probed };
    }
  }

  return { ok: false, reason: `Could not resolve Windows app '${trimmed}'` };
}

export function getLaunchArgsForWindowsTarget(targetPath: string): string[] {
  const norm = String(targetPath ?? "").trim().toLowerCase();
  const base = path.win32.basename(norm);
  if (base === "qq.exe" || base === "qq.lnk" || /\\qqnt\\qq\.exe$/i.test(norm)) {
    return ["--force-renderer-accessibility"];
  }
  return [];
}

export async function launchResolvedWindowsTarget(target: ResolvedAppTarget): Promise<void> {
  const blocked = isBlockedTargetPath(target.path);
  if (blocked) {
    throw new Error(blocked);
  }
  const extraArgs = getLaunchArgsForWindowsTarget(target.path);
  const lower = target.path.toLowerCase();
  if (lower.endsWith(".exe")) {
    await new Promise<void>((resolve, reject) => {
      const child = spawn(target.path, extraArgs, {
        detached: true,
        stdio: "ignore",
        windowsHide: false,
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const psCmd =
      extraArgs.length > 0
        ? "Start-Process -FilePath $env:LX_LAUNCH_TARGET -ArgumentList $env:LX_LAUNCH_ARGS"
        : "Start-Process -FilePath $env:LX_LAUNCH_TARGET";
    execFile(
      "powershell.exe",
      ["-NoProfile", "-Command", psCmd],
      {
        windowsHide: true,
        timeout: 8_000,
        env: {
          ...process.env,
          LX_LAUNCH_TARGET: target.path,
          ...(extraArgs.length > 0 ? { LX_LAUNCH_ARGS: extraArgs.join(" ") } : {}),
        },
      },
      (err) => {
        if (err) reject(err);
        else resolve();
      },
    );
  });
}
