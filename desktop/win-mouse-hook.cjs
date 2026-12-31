"use strict";

const { spawn } = require("node:child_process");

// Kernel-level WH_MOUSE_LL observer that emits ONLY real physical hardware mouse moves
// (MSLLHOOKSTRUCT.flags & (LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED) == 0).
// HookCallback performs zero I/O and zero locks (Interlocked only) so the mouse never stalls.
const PS_MOUSE_HOOK_SCRIPT = `
Add-Type -Language CSharp -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class LingxiMouseHook {
  private const int WH_MOUSE_LL = 14;
  private const int WM_MOUSEMOVE = 0x0200;
  private const uint WM_QUIT = 0x0012;
  private const uint LLMHF_INJECTED = 0x00000001;
  private const uint LLMHF_LOWER_IL_INJECTED = 0x00000002;

  [StructLayout(LayoutKind.Sequential)]
  private struct POINT {
    public int x;
    public int y;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct MSLLHOOKSTRUCT {
    public POINT pt;
    public uint mouseData;
    public uint flags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct MSG {
    public IntPtr hwnd;
    public uint message;
    public IntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public POINT pt;
  }

  private delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

  [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool UnhookWindowsHookEx(IntPtr hhk);

  [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

  [DllImport("user32.dll")]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool PostThreadMessage(uint idThread, uint msg, IntPtr wParam, IntPtr lParam);

  [DllImport("kernel32.dll")]
  private static extern uint GetCurrentThreadId();

  [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  private static extern IntPtr GetModuleHandle(string lpModuleName);

  private static LowLevelMouseProc _proc = HookCallback;
  private static IntPtr _hookId = IntPtr.Zero;
  private static int _lastX = 0;
  private static int _lastY = 0;
  private static long _seq = 0;
  private static volatile bool _running = true;
  private static uint _loopThreadId = 0;

  private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
    if (nCode >= 0 && (int)wParam == WM_MOUSEMOVE) {
      MSLLHOOKSTRUCT info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
      if ((info.flags & (LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED)) == 0) {
        Interlocked.Exchange(ref _lastX, info.pt.x);
        Interlocked.Exchange(ref _lastY, info.pt.y);
        Interlocked.Increment(ref _seq);
      }
    }
    return CallNextHookEx(_hookId, nCode, wParam, lParam);
  }

  public static void Run() {
    _loopThreadId = GetCurrentThreadId();
    _hookId = SetWindowsHookEx(WH_MOUSE_LL, _proc, GetModuleHandle(null), 0);
    if (_hookId == IntPtr.Zero) {
      int err = Marshal.GetLastWin32Error();
      Console.Out.WriteLine("ERR|SET_HOOK_" + err);
      Console.Out.Flush();
      return;
    }

    Console.Out.WriteLine("READY");
    Console.Out.Flush();

    Thread emitter = new Thread(() => {
      long seen = 0;
      while (_running) {
        long cur = Interlocked.Read(ref _seq);
        if (cur != seen) {
          seen = cur;
          int x = Interlocked.CompareExchange(ref _lastX, 0, 0);
          int y = Interlocked.CompareExchange(ref _lastY, 0, 0);
          Console.Out.WriteLine("HUMAN|" + x + "|" + y);
          Console.Out.Flush();
        }
        Thread.Sleep(25);
      }
    });
    emitter.IsBackground = true;
    emitter.Start();

    Thread stdinWatcher = new Thread(() => {
      try {
        string line;
        while ((line = Console.In.ReadLine()) != null) {
          if (line.Trim() == "EXIT") break;
        }
      } catch {
      } finally {
        _running = false;
        if (_loopThreadId != 0) {
          PostThreadMessage(_loopThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
        }
      }
    });
    stdinWatcher.IsBackground = true;
    stdinWatcher.Start();

    MSG msg;
    while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0) {
    }

    _running = false;
    UnhookWindowsHookEx(_hookId);
    _hookId = IntPtr.Zero;
  }
}
"@
[LingxiMouseHook]::Run()
`.trim();

const PS_ENCODED_HOOK = Buffer.from(PS_MOUSE_HOOK_SCRIPT, "utf16le").toString("base64");

function createWinMouseHook(options = {}) {
  const onHumanMove = typeof options.onHumanMove === "function" ? options.onHumanMove : null;
  const onReady = typeof options.onReady === "function" ? options.onReady : null;
  const onError = typeof options.onError === "function" ? options.onError : null;

  let child = null;
  let ready = false;
  let stopped = false;
  let stdoutBuf = "";
  let killTimer = null;

  function handleLine(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed) return;
    if (trimmed === "READY") {
      ready = true;
      onReady?.();
      return;
    }
    if (trimmed.startsWith("ERR|")) {
      ready = false;
      onError?.(new Error(trimmed.slice(4)));
      return;
    }
    if (trimmed.startsWith("HUMAN|")) {
      const parts = trimmed.split("|");
      if (parts.length >= 3) {
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        if (Number.isFinite(x) && Number.isFinite(y)) {
          onHumanMove?.({ x, y });
        }
      }
    }
  }

  function start() {
    if (process.platform !== "win32" || child || stopped) return;
    stdoutBuf = "";
    ready = false;
    try {
      const proc = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", PS_ENCODED_HOOK],
        { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
      );
      child = proc;

      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk) => {
        stdoutBuf += chunk;
        let nlIdx;
        while ((nlIdx = stdoutBuf.indexOf("\n")) >= 0) {
          const line = stdoutBuf.slice(0, nlIdx).replace(/\r$/, "");
          stdoutBuf = stdoutBuf.slice(nlIdx + 1);
          handleLine(line);
        }
      });

      proc.stderr.on("data", () => {
        // Drain stderr so child never stalls on pipe backpressure.
      });

      proc.stdin.on("error", () => {
        // Ignore pipe errors during teardown.
      });

      proc.on("error", (err) => {
        if (child === proc) child = null;
        ready = false;
        onError?.(err);
      });

      proc.on("exit", () => {
        if (killTimer) {
          clearTimeout(killTimer);
          killTimer = null;
        }
        if (child === proc) child = null;
        ready = false;
      });
    } catch (err) {
      ready = false;
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  function stop() {
    stopped = true;
    ready = false;
    const proc = child;
    child = null;
    if (!proc) return;
    try {
      proc.stdin.write("EXIT\n");
      proc.stdin.end();
    } catch {
      // Ignore pipe errors.
    }
    killTimer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // Already exited.
      }
    }, 300);
    killTimer.unref?.();
  }

  return {
    start,
    stop,
    isReady() {
      return ready;
    },
  };
}

module.exports = {
  createWinMouseHook,
};
