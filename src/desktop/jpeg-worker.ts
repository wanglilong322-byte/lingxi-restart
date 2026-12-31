import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export interface JpegCrosshair {
  nx: number;
  ny: number;
}

export interface JpegCompressOptions {
  maxWidth?: number;
  quality?: number;
  crosshair?: JpegCrosshair | null;
  grid?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface JpegCompressResult {
  buf: Buffer;
  mime: "image/jpeg" | "image/png";
  elapsedMs: number;
  workerReused: boolean;
  width?: number;
  height?: number;
}

interface PendingJob {
  line: string;
  timeoutMs: number;
  signal?: AbortSignal;
  fallbackBuf: Buffer;
  startedAt: number;
  workerReused: boolean;
  resolve: (res: JpegCompressResult) => void;
}

// Pipe-delimited protocol: maxWidth|quality|cx|cy|gridFlag|pngBase64 (avoids PS 5.1 ConvertFrom-Json size caps & overhead)
const PS_WORKER_SCRIPT = [
  "Add-Type -AssemblyName System.Drawing",
  "$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1",
  "while (($line = [Console]::In.ReadLine()) -ne $null) {",
  "  if ($line -eq '__EXIT__') { break }",
  "  if ($line.Length -eq 0) { continue }",
  "  try {",
  "    $parts = $line.Split('|', 6)",
  "    if ($parts.Length -lt 6) { [Console]::Out.WriteLine('ERR|BAD_ARGS'); [Console]::Out.Flush(); continue }",
  "    $maxW = [int]$parts[0]",
  "    $qual = [int64]$parts[1]",
  "    $cxStr = $parts[2]",
  "    $cyStr = $parts[3]",
  "    $gridFlag = $parts[4]",
  "    $pngBytes = [Convert]::FromBase64String($parts[5])",
  "    $inMs = New-Object System.IO.MemoryStream(,$pngBytes)",
  "    $img = [System.Drawing.Image]::FromStream($inMs)",
  "    $nw = [Math]::Min($maxW, $img.Width)",
  "    if ($nw -lt 1) { $nw = 1 }",
  "    $nh = [int]([Math]::Round($img.Height * $nw / $img.Width))",
  "    if ($nh -lt 1) { $nh = 1 }",
  "    $bmp = New-Object System.Drawing.Bitmap($nw, $nh)",
  "    $g = [System.Drawing.Graphics]::FromImage($bmp)",
  "    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
  "    $g.DrawImage($img, 0, 0, $nw, $nh)",
  "    if ($gridFlag -eq '1') {",
  "      $gridPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(48, 0, 180, 255), 1)",
  "      $badgeBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(195, 15, 23, 42))",
  "      $txtBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)",
  "      $lblFont = New-Object System.Drawing.Font('Arial', 9, [System.Drawing.FontStyle]::Bold)",
  "      for ($gx = 100; $gx -le ($nw - 40); $gx += 100) {",
  "        $g.DrawLine($gridPen, $gx, 0, $gx, $nh)",
  "        $g.FillRectangle($badgeBrush, [Math]::Max(0, $gx - 17), 2, 34, 15)",
  "        $g.DrawString([string]$gx, $lblFont, $txtBrush, [float][Math]::Max(0, $gx - 16), [float]2)",
  "      }",
  "      for ($gy = 100; $gy -le ($nh - 25); $gy += 100) {",
  "        $g.DrawLine($gridPen, 0, $gy, $nw, $gy)",
  "        $g.FillRectangle($badgeBrush, 2, [Math]::Max(0, $gy - 8), 34, 15)",
  "        $g.DrawString([string]$gy, $lblFont, $txtBrush, [float]3, [float][Math]::Max(0, $gy - 8))",
  "      }",
  "      $lblFont.Dispose(); $txtBrush.Dispose(); $badgeBrush.Dispose(); $gridPen.Dispose()",
  "    }",
  "    if ($cxStr -ne '' -and $cyStr -ne '') {",
  "      $cx = [int]([Math]::Round([double]$cxStr * $nw))",
  "      $cy = [int]([Math]::Round([double]$cyStr * $nh))",
  "      $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(240, 255, 36, 36), 2)",
  "      $g.DrawEllipse($pen, $cx - 12, $cy - 12, 24, 24)",
  "      $g.DrawLine($pen, $cx - 18, $cy, $cx + 18, $cy)",
  "      $g.DrawLine($pen, $cx, $cy - 18, $cx, $cy + 18)",
  "      if ($gridFlag -eq '1') {",
  "        $chLbl = $cx.ToString() + ',' + $cy.ToString()",
  "        $chBg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(210, 185, 28, 28))",
  "        $chFg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)",
  "        $chFont = New-Object System.Drawing.Font('Arial', 9, [System.Drawing.FontStyle]::Bold)",
  "        $lx = [Math]::Min([Math]::Max(0, $cx + 14), [Math]::Max(0, $nw - 64))",
  "        $ly = [Math]::Max(0, $cy - 22)",
  "        $g.FillRectangle($chBg, $lx, $ly, 60, 15)",
  "        $g.DrawString($chLbl, $chFont, $chFg, [float]($lx + 2), [float]($ly + 1))",
  "        $chFont.Dispose(); $chFg.Dispose(); $chBg.Dispose()",
  "      }",
  "      $pen.Dispose()",
  "    }",
  "    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)",
  "    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, $qual)",
  "    $outMs = New-Object System.IO.MemoryStream",
  "    $bmp.Save($outMs, $codec, $ep)",
  "    $jpgB64 = [Convert]::ToBase64String($outMs.ToArray())",
  "    $ep.Dispose(); $outMs.Dispose(); $g.Dispose(); $bmp.Dispose(); $img.Dispose(); $inMs.Dispose()",
  "    [Console]::Out.WriteLine('OK|' + $nw + '|' + $nh + '|' + $jpgB64)",
  "    [Console]::Out.Flush()",
  "  } catch {",
  "    $msg = $_.Exception.Message -replace '[\\r\\n|]+', ' '",
  "    [Console]::Out.WriteLine('ERR|' + $msg)",
  "    [Console]::Out.Flush()",
  "  }",
  "}",
].join("\n");

const PS_ENCODED_SCRIPT = Buffer.from(PS_WORKER_SCRIPT, "utf16le").toString("base64");

export class PersistentJpegWorker {
  private readonly idleTimeoutMs: number;
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuf = "";
  private activeJob: PendingJob | null = null;
  private activeTimer: NodeJS.Timeout | null = null;
  private activeAbortListener: (() => void) | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private queue: PendingJob[] = [];
  private disposed = false;

  constructor(options?: { idleTimeoutMs?: number }) {
    this.idleTimeoutMs = options?.idleTimeoutMs ?? 60_000;
  }

  isRunning(): boolean {
    return this.child !== null && !this.child.killed && this.child.exitCode === null;
  }

  warmUp(): boolean {
    if (process.platform !== "win32" || this.disposed) return false;
    if (this.isRunning()) {
      this.scheduleIdleShutdown();
      return true;
    }
    try {
      this.ensureChild();
      this.scheduleIdleShutdown();
      return true;
    } catch {
      return false;
    }
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleShutdown(): void {
    this.clearIdleTimer();
    if (this.idleTimeoutMs <= 0 || !this.child || this.activeJob || this.queue.length > 0) return;
    this.idleTimer = setTimeout(() => {
      this.stopChild();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private ensureChild(): { child: ChildProcessWithoutNullStreams; reused: boolean } {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return { child: this.child, reused: true };
    }
    this.stdoutBuf = "";
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", PS_ENCODED_SCRIPT],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    this.child = child;

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.stdoutBuf += chunk;
      let nlIdx: number;
      while ((nlIdx = this.stdoutBuf.indexOf("\n")) >= 0) {
        const line = this.stdoutBuf.slice(0, nlIdx).replace(/\r$/, "");
        this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
        this.handleResponseLine(line);
      }
    });

    child.stderr.on("data", () => {
      // Drain stderr so child never blocks on pipe backpressure.
    });

    child.stdin.on("error", () => {
      // Handled by exit/close listener.
    });

    child.on("exit", () => {
      if (this.child === child) {
        this.child = null;
      }
      this.failActiveJobAndDrain(true);
    });

    child.on("error", () => {
      if (this.child === child) {
        this.child = null;
      }
      this.failActiveJobAndDrain(true);
    });

    return { child, reused: false };
  }

  private finishActiveJob(result: JpegCompressResult): void {
    const job = this.activeJob;
    this.activeJob = null;
    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.activeAbortListener && job?.signal) {
      job.signal.removeEventListener("abort", this.activeAbortListener);
    }
    this.activeAbortListener = null;
    job?.resolve(result);
    this.pumpQueue();
  }

  private failActiveJobAndDrain(fallbackQueue: boolean): void {
    const job = this.activeJob;
    if (job) {
      this.finishActiveJob({
        buf: job.fallbackBuf,
        mime: "image/png",
        elapsedMs: Date.now() - job.startedAt,
        workerReused: job.workerReused,
      });
    }
    if (fallbackQueue && this.queue.length > 0 && this.disposed) {
      const pending = this.queue.splice(0);
      for (const item of pending) {
        item.resolve({
          buf: item.fallbackBuf,
          mime: "image/png",
          elapsedMs: Date.now() - item.startedAt,
          workerReused: false,
        });
      }
    }
  }

  private handleResponseLine(line: string): void {
    const job = this.activeJob;
    if (!job) return;
    if (line.startsWith("OK|")) {
      const firstSep = line.indexOf("|", 3);
      const secondSep = firstSep >= 0 ? line.indexOf("|", firstSep + 1) : -1;
      if (firstSep > 3 && secondSep > firstSep + 1) {
        const width = Number(line.slice(3, firstSep));
        const height = Number(line.slice(firstSep + 1, secondSep));
        const jpgB64 = line.slice(secondSep + 1);
        const buf = Buffer.from(jpgB64, "base64");
        if (buf.length > 0) {
          this.finishActiveJob({
            buf,
            mime: "image/jpeg",
            elapsedMs: Date.now() - job.startedAt,
            workerReused: job.workerReused,
            ...(Number.isFinite(width) ? { width } : {}),
            ...(Number.isFinite(height) ? { height } : {}),
          });
          return;
        }
      }
    }
    this.finishActiveJob({
      buf: job.fallbackBuf,
      mime: "image/png",
      elapsedMs: Date.now() - job.startedAt,
      workerReused: job.workerReused,
    });
  }

  private pumpQueue(): void {
    if (this.activeJob) return;
    const next = this.queue.shift();
    if (!next) {
      this.scheduleIdleShutdown();
      return;
    }
    if (next.signal?.aborted || this.disposed) {
      next.resolve({
        buf: next.fallbackBuf,
        mime: "image/png",
        elapsedMs: Date.now() - next.startedAt,
        workerReused: false,
      });
      this.pumpQueue();
      return;
    }

    this.clearIdleTimer();
    let reused = false;
    let child: ChildProcessWithoutNullStreams;
    try {
      const info = this.ensureChild();
      child = info.child;
      reused = info.reused;
    } catch {
      next.resolve({
        buf: next.fallbackBuf,
        mime: "image/png",
        elapsedMs: Date.now() - next.startedAt,
        workerReused: false,
      });
      this.pumpQueue();
      return;
    }

    next.workerReused = reused;
    this.activeJob = next;

    this.activeTimer = setTimeout(() => {
      this.stopChild();
      this.finishActiveJob({
        buf: next.fallbackBuf,
        mime: "image/png",
        elapsedMs: Date.now() - next.startedAt,
        workerReused: next.workerReused,
      });
    }, next.timeoutMs);
    this.activeTimer.unref?.();

    if (next.signal) {
      const onAbort = () => {
        this.stopChild();
        this.finishActiveJob({
          buf: next.fallbackBuf,
          mime: "image/png",
          elapsedMs: Date.now() - next.startedAt,
          workerReused: next.workerReused,
        });
      };
      this.activeAbortListener = onAbort;
      next.signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      child.stdin.write(`${next.line}\n`);
    } catch {
      this.stopChild();
      this.finishActiveJob({
        buf: next.fallbackBuf,
        mime: "image/png",
        elapsedMs: Date.now() - next.startedAt,
        workerReused: next.workerReused,
      });
    }
  }

  compress(pngBuf: Buffer, options: JpegCompressOptions = {}): Promise<JpegCompressResult> {
    const startedAt = Date.now();
    if (process.platform !== "win32" || this.disposed || options.signal?.aborted || pngBuf.length === 0) {
      return Promise.resolve({
        buf: pngBuf,
        mime: "image/png",
        elapsedMs: Date.now() - startedAt,
        workerReused: false,
      });
    }

    const maxWidth = Math.max(64, Math.min(4096, Math.round(options.maxWidth ?? 1280)));
    const quality = Math.max(30, Math.min(95, Math.round(options.quality ?? 75)));
    const ch = options.crosshair;
    const cxStr =
      ch && Number.isFinite(ch.nx) && Number.isFinite(ch.ny)
        ? Math.max(0, Math.min(1, ch.nx)).toFixed(6)
        : "";
    const cyStr =
      ch && Number.isFinite(ch.nx) && Number.isFinite(ch.ny)
        ? Math.max(0, Math.min(1, ch.ny)).toFixed(6)
        : "";
    const gridFlag = options.grid ? "1" : "0";
    const line = `${maxWidth}|${quality}|${cxStr}|${cyStr}|${gridFlag}|${pngBuf.toString("base64")}`;

    return new Promise<JpegCompressResult>((resolve) => {
      this.queue.push({
        line,
        timeoutMs: Math.max(500, options.timeoutMs ?? 4000),
        signal: options.signal,
        fallbackBuf: pngBuf,
        startedAt,
        workerReused: false,
        resolve,
      });
      this.pumpQueue();
    });
  }

  private stopChild(): void {
    this.clearIdleTimer();
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      child.stdin.write("__EXIT__\n");
      child.stdin.end();
    } catch {
      // ignore pipe errors on teardown
    }
    try {
      child.kill();
    } catch {
      // already exited
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopChild();
    this.failActiveJobAndDrain(true);
  }
}

let defaultWorker: PersistentJpegWorker | null = null;

export function getDefaultJpegWorker(): PersistentJpegWorker {
  if (!defaultWorker) {
    defaultWorker = new PersistentJpegWorker();
  }
  return defaultWorker;
}

export function disposeDefaultJpegWorker(): void {
  if (defaultWorker) {
    defaultWorker.dispose();
    defaultWorker = null;
  }
}
