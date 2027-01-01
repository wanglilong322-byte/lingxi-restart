import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface WinForegroundInfo {
  hwnd: number;
  title: string;
}

export interface WinCaptureResult {
  ok: boolean;
  jpegBase64?: string;
  width?: number;
  height?: number;
  quality?: number;
  grayBase64?: string;
  foreground?: WinForegroundInfo;
  error?: string;
}

export interface WinOpResult {
  ok: boolean;
  title?: string;
  url?: string;
  key?: string;
  foreground?: WinForegroundInfo;
  error?: string;
}

export interface WinWindowRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WinChatContextResult {
  ok: boolean;
  app?: string;
  windowTitle?: string;
  activeChatTitle?: string;
  hwnd?: number;
  processName?: string;
  windowRect?: WinWindowRect;
  inputRect?: WinWindowRect;
  candidates?: string[];
  error?: string;
}

export interface WinAtomicSendResult {
  ok: boolean;
  hwnd?: number;
  processName?: string;
  windowTitle?: string;
  activeChatTitle?: string;
  anchorSource?: "uia" | "uia_send_anchor" | "relative_ratio";
  usedRx?: number;
  usedRy?: number;
  clickX?: number;
  clickY?: number;
  windowRect?: WinWindowRect;
  inputNonEmpty?: boolean;
  inputCleared?: boolean;
  error?: string;
}

export interface WinCaptureOptions {
  maxWidth?: number;
  quality?: number;
  maxBytes?: number;
  crosshair?: { nx: number; ny: number } | null;
  grid?: boolean;
  gridSpace?: "norm1000" | "pixel";
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface PendingReq {
  payload: string;
  timeoutMs: number;
  signal?: AbortSignal;
  resolve: (obj: Record<string, unknown>) => void;
}

const CSHARP_BRIDGE_CODE = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

public static class LingxiWinNative {
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public InputUnion U;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public int mouseData;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct DATA_BLOB {
    public int cbData;
    public IntPtr pbData;
  }

  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool OpenClipboard(IntPtr hWndNewOwner);
  [DllImport("user32.dll")] public static extern bool CloseClipboard();
  [DllImport("user32.dll")] public static extern bool EmptyClipboard();
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] public static extern IntPtr GetClipboardData(uint uFormat);
  [DllImport("user32.dll")] public static extern IntPtr SetClipboardData(uint uFormat, IntPtr hMem);
  [DllImport("kernel32.dll")] public static extern IntPtr GlobalAlloc(uint uFlags, UIntPtr dwBytes);
  [DllImport("kernel32.dll")] public static extern IntPtr GlobalLock(IntPtr hMem);
  [DllImport("kernel32.dll")] public static extern bool GlobalUnlock(IntPtr hMem);
  [DllImport("kernel32.dll")] public static extern IntPtr LocalFree(IntPtr hMem);
  [DllImport("crypt32.dll", SetLastError = true)]
  public static extern bool CryptUnprotectData(ref DATA_BLOB pDataIn, IntPtr ppszDataDescr, IntPtr pOptionalEntropy, IntPtr pvReserved, IntPtr pPromptStruct, uint dwFlags, ref DATA_BLOB pDataOut);

  private const uint INPUT_MOUSE = 0;
  private const uint INPUT_KEYBOARD = 1;
  private const uint MOUSEEVENTF_MOVE = 0x0001;
  private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  private const uint MOUSEEVENTF_LEFTUP = 0x0004;
  private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  private const uint MOUSEEVENTF_WHEEL = 0x0800;
  private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
  private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const uint KEYEVENTF_UNICODE = 0x0004;
  private const uint CF_UNICODETEXT = 13;
  private const uint GMEM_MOVEABLE = 0x0002;

  private static bool _dpiInit = false;

  public static void EnsureDpi() {
    if (_dpiInit) return;
    _dpiInit = true;
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
  }

  public static string GetTitle(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return "";
    int len = GetWindowTextLengthW(hWnd);
    if (len <= 0) return "";
    StringBuilder sb = new StringBuilder(len + 2);
    GetWindowTextW(hWnd, sb, len + 2);
    return sb.ToString().Trim();
  }

  public static long GetForegroundHwnd() {
    return GetForegroundWindow().ToInt64();
  }

  public static string GetForegroundTitle() {
    return GetTitle(GetForegroundWindow());
  }

  public static string GetProcessName(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return "";
    try {
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == 0) return "";
      using (Process p = Process.GetProcessById((int)pid)) {
        return (p.ProcessName ?? "").Trim();
      }
    } catch {
      return "";
    }
  }

  public static void ClickScreenPixel(int sx, int sy, string button) {
    EnsureDpi();
    int vx = GetSystemMetrics(76);
    int vy = GetSystemMetrics(77);
    int vw = Math.Max(1, GetSystemMetrics(78));
    int vh = Math.Max(1, GetSystemMetrics(79));
    int ax = (int)Math.Round((sx - vx) * 65535.0 / Math.Max(1, vw - 1));
    int ay = (int)Math.Round((sy - vy) * 65535.0 / Math.Max(1, vh - 1));
    ax = Math.Max(0, Math.Min(65535, ax));
    ay = Math.Max(0, Math.Min(65535, ay));
    List<INPUT> moveList = new List<INPUT>();
    moveList.Add(MouseInput(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, ax, ay, 0));
    SendList(moveList);
    Thread.Sleep(12);
    uint df = MOUSEEVENTF_LEFTDOWN;
    uint uf = MOUSEEVENTF_LEFTUP;
    string b = (button ?? "left").ToLowerInvariant();
    if (b == "right") { df = MOUSEEVENTF_RIGHTDOWN; uf = MOUSEEVENTF_RIGHTUP; }
    else if (b == "middle") { df = MOUSEEVENTF_MIDDLEDOWN; uf = MOUSEEVENTF_MIDDLEUP; }
    List<INPUT> clickList = new List<INPUT>();
    clickList.Add(MouseInput(df, 0, 0, 0));
    clickList.Add(MouseInput(uf, 0, 0, 0));
    SendList(clickList);
  }

  private static INPUT MouseInput(uint flags, int dx, int dy, int mouseData) {
    INPUT inp = new INPUT();
    inp.type = INPUT_MOUSE;
    inp.U.mi.dx = dx;
    inp.U.mi.dy = dy;
    inp.U.mi.mouseData = mouseData;
    inp.U.mi.dwFlags = flags;
    inp.U.mi.dwExtraInfo = UIntPtr.Zero;
    return inp;
  }

  private static INPUT VkInput(ushort vk, bool up) {
    INPUT inp = new INPUT();
    inp.type = INPUT_KEYBOARD;
    inp.U.ki.wVk = vk;
    inp.U.ki.wScan = 0;
    inp.U.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
    inp.U.ki.dwExtraInfo = UIntPtr.Zero;
    return inp;
  }

  private static void SendList(List<INPUT> list) {
    if (list.Count == 0) return;
    int sz = Marshal.SizeOf(typeof(INPUT));
    SendInput((uint)list.Count, list.ToArray(), sz);
  }

  private static void MoveNorm(double nx, double ny) {
    EnsureDpi();
    double cx = Math.Max(0.0, Math.Min(1000.0, nx)) / 1000.0;
    double cy = Math.Max(0.0, Math.Min(1000.0, ny)) / 1000.0;
    int pw = Math.Max(1, GetSystemMetrics(0));
    int ph = Math.Max(1, GetSystemMetrics(1));
    int vx = GetSystemMetrics(76);
    int vy = GetSystemMetrics(77);
    int vw = Math.Max(1, GetSystemMetrics(78));
    int vh = Math.Max(1, GetSystemMetrics(79));
    int px = (int)Math.Round(cx * (pw - 1));
    int py = (int)Math.Round(cy * (ph - 1));
    int ax = (int)Math.Round((px - vx) * 65535.0 / Math.Max(1, vw - 1));
    int ay = (int)Math.Round((py - vy) * 65535.0 / Math.Max(1, vh - 1));
    ax = Math.Max(0, Math.Min(65535, ax));
    ay = Math.Max(0, Math.Min(65535, ay));
    List<INPUT> list = new List<INPUT>();
    list.Add(MouseInput(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, ax, ay, 0));
    SendList(list);
  }

  public static void ClickNorm(double nx, double ny, string button, int count) {
    MoveNorm(nx, ny);
    Thread.Sleep(12);
    uint df = MOUSEEVENTF_LEFTDOWN;
    uint uf = MOUSEEVENTF_LEFTUP;
    string b = (button ?? "left").ToLowerInvariant();
    if (b == "right") { df = MOUSEEVENTF_RIGHTDOWN; uf = MOUSEEVENTF_RIGHTUP; }
    else if (b == "middle") { df = MOUSEEVENTF_MIDDLEDOWN; uf = MOUSEEVENTF_MIDDLEUP; }
    for (int i = 0; i < Math.Max(1, count); i++) {
      List<INPUT> list = new List<INPUT>();
      list.Add(MouseInput(df, 0, 0, 0));
      list.Add(MouseInput(uf, 0, 0, 0));
      SendList(list);
      if (i + 1 < count) Thread.Sleep(35);
    }
  }

  public static void ScrollNorm(double nx, double ny, int dy) {
    MoveNorm(nx, ny);
    Thread.Sleep(10);
    int delta = dy == 0 ? 0 : (dy > 0 ? -120 * Math.Max(1, Math.Abs(dy) / 100) : 120 * Math.Max(1, Math.Abs(dy) / 100));
    if (delta == 0) return;
    List<INPUT> list = new List<INPUT>();
    list.Add(MouseInput(MOUSEEVENTF_WHEEL, 0, 0, delta));
    SendList(list);
  }

  public static void TypeUnicodeShiftEnter(string text) {
    if (string.IsNullOrEmpty(text)) return;
    List<INPUT> batch = new List<INPUT>();
    for (int i = 0; i < text.Length; i++) {
      char ch = text[i];
      if (ch == '\\r') continue;
      if (ch == '\\n') {
        // Shift+Enter keeps multi-line messages inside one chat bubble while inserting newline in editors
        batch.Add(VkInput(0x10, false));
        batch.Add(VkInput(0x0D, false));
        batch.Add(VkInput(0x0D, true));
        batch.Add(VkInput(0x10, true));
      } else if (ch == '\\t') {
        batch.Add(VkInput(0x09, false));
        batch.Add(VkInput(0x09, true));
      } else {
        INPUT d = new INPUT();
        d.type = INPUT_KEYBOARD;
        d.U.ki.wVk = 0;
        d.U.ki.wScan = (ushort)ch;
        d.U.ki.dwFlags = KEYEVENTF_UNICODE;
        d.U.ki.dwExtraInfo = UIntPtr.Zero;
        INPUT u = new INPUT();
        u.type = INPUT_KEYBOARD;
        u.U.ki.wVk = 0;
        u.U.ki.wScan = (ushort)ch;
        u.U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        u.U.ki.dwExtraInfo = UIntPtr.Zero;
        batch.Add(d);
        batch.Add(u);
      }
      if (batch.Count >= 64) {
        SendList(batch);
        batch.Clear();
        Thread.Sleep(6);
      }
    }
    if (batch.Count > 0) SendList(batch);
  }

  private static ushort ResolveVk(string k) {
    string s = (k ?? "").Trim().ToLowerInvariant();
    if (s == "ctrl" || s == "control") return 0x11;
    if (s == "shift") return 0x10;
    if (s == "alt" || s == "option") return 0x12;
    if (s == "win" || s == "cmd" || s == "meta" || s == "super") return 0x5B;
    if (s == "enter" || s == "return") return 0x0D;
    if (s == "esc" || s == "escape") return 0x1B;
    if (s == "backspace" || s == "bs") return 0x08;
    if (s == "tab") return 0x09;
    if (s == "space") return 0x20;
    if (s == "delete" || s == "del") return 0x2E;
    if (s == "home") return 0x24;
    if (s == "end") return 0x23;
    if (s == "pageup" || s == "pgup") return 0x21;
    if (s == "pagedown" || s == "pgdn") return 0x22;
    if (s == "up") return 0x26;
    if (s == "down") return 0x28;
    if (s == "left") return 0x25;
    if (s == "right") return 0x27;
    if (s.Length == 1) {
      char c = s[0];
      if (c >= 'a' && c <= 'z') return (ushort)(c - 'a' + 0x41);
      if (c >= '0' && c <= '9') return (ushort)(c - '0' + 0x30);
    }
    if (s.Length >= 2 && s[0] == 'f') {
      int fn;
      if (int.TryParse(s.Substring(1), out fn) && fn >= 1 && fn <= 12) {
        return (ushort)(0x6F + fn);
      }
    }
    return 0;
  }

  public static void PressCombo(string combo) {
    string[] parts = (combo ?? "").Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
    List<ushort> vks = new List<ushort>();
    for (int i = 0; i < parts.Length; i++) {
      ushort vk = ResolveVk(parts[i]);
      if (vk != 0) vks.Add(vk);
    }
    if (vks.Count == 0) return;
    List<INPUT> downs = new List<INPUT>();
    for (int i = 0; i < vks.Count; i++) {
      downs.Add(VkInput(vks[i], false));
    }
    SendList(downs);
    Thread.Sleep(15);
    List<INPUT> ups = new List<INPUT>();
    for (int i = vks.Count - 1; i >= 0; i--) {
      ups.Add(VkInput(vks[i], true));
    }
    SendList(ups);
  }

  private static string ReadClipboardText() {
    for (int attempt = 0; attempt < 4; attempt++) {
      if (OpenClipboard(IntPtr.Zero)) {
        try {
          IntPtr h = GetClipboardData(CF_UNICODETEXT);
          if (h == IntPtr.Zero) return "";
          IntPtr p = GlobalLock(h);
          if (p == IntPtr.Zero) return "";
          try {
            return Marshal.PtrToStringUni(p) ?? "";
          } finally {
            GlobalUnlock(h);
          }
        } finally {
          CloseClipboard();
        }
      }
      Thread.Sleep(25);
    }
    return "";
  }

  private static bool WriteClipboardText(string text) {
    string val = text ?? "";
    for (int attempt = 0; attempt < 4; attempt++) {
      if (OpenClipboard(IntPtr.Zero)) {
        try {
          EmptyClipboard();
          int byteLen = (val.Length + 1) * 2;
          IntPtr hMem = GlobalAlloc(GMEM_MOVEABLE, new UIntPtr((uint)byteLen));
          if (hMem == IntPtr.Zero) return false;
          IntPtr p = GlobalLock(hMem);
          if (p == IntPtr.Zero) return false;
          try {
            char[] chars = val.ToCharArray();
            Marshal.Copy(chars, 0, p, chars.Length);
            Marshal.WriteInt16(p, chars.Length * 2, 0);
          } finally {
            GlobalUnlock(hMem);
          }
          SetClipboardData(CF_UNICODETEXT, hMem);
          return true;
        } finally {
          CloseClipboard();
        }
      }
      Thread.Sleep(25);
    }
    return false;
  }

  private static bool IsBrowserTitle(string title) {
    string t = (title ?? "").ToLowerInvariant();
    return t.Contains("chrome") || t.Contains("edge") || t.Contains("firefox") || t.Contains("brave") || t.Contains("opera") || t.Contains("arc");
  }

  private static string NormalizeBrowserUrl(string raw) {
    string u = (raw ?? "").Trim();
    if (u.Length == 0) return "";
    string low = u.ToLowerInvariant();
    if (low.Contains("juapi") || low.Contains("api_key") || low.Contains("apikey") || low.Contains("token=")) return "";
    if (!low.StartsWith("http://") && !low.StartsWith("https://") && u.Contains(".")) {
      u = "https://" + u;
    }
    return u;
  }

  public static string[] GetVisibleBrowserInfo() {
    string foundTitle = "";
    string foundUrl = "";
    try {
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || IsIconic(h)) return true;
        string t = GetTitle(h);
        if (t.Length == 0) return true;
        string tl = t.ToLowerInvariant();
        if (!IsBrowserTitle(t)) return true;
        if (tl.Contains("antigravity") || tl.Contains("令牌管理") || tl.Contains("juapi")) return true;
        try {
          AutomationElement win = AutomationElement.FromHandle(h);
          if (win == null) return true;
          PropertyCondition editCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit);
          AutomationElementCollection edits = win.FindAll(TreeScope.Descendants, editCond);
          for (int i = 0; i < edits.Count; i++) {
            AutomationElement e = edits[i];
            string en = "";
            try { en = e.Current.Name ?? ""; } catch { }
            if (en.Contains("地址") || en.IndexOf("Address", StringComparison.OrdinalIgnoreCase) >= 0) {
              object patObj;
              if (e.TryGetCurrentPattern(ValuePattern.Pattern, out patObj)) {
                ValuePattern vp = patObj as ValuePattern;
                if (vp != null) {
                  string norm = NormalizeBrowserUrl(vp.Current.Value);
                  if (norm.Length > 0) {
                    foundTitle = t;
                    foundUrl = norm;
                    return false;
                  }
                }
              }
            }
          }
        } catch { }
        return true;
      }, IntPtr.Zero);
    } catch { }
    return new string[] { foundTitle, foundUrl };
  }

  private static bool IsChatWindowTitle(string title) {
    string t = (title ?? "").Trim();
    if (t.Length == 0) return false;
    string tl = t.ToLowerInvariant();
    return t == "QQ" || tl.Contains("qq") || tl.Contains("muse-0") || tl.Contains("灵犀·声潮") || tl.Contains("wechat") || t.Contains("微信");
  }

  private static bool IsQqWindowHandle(IntPtr hWnd, string title) {
    string proc = GetProcessName(hWnd);
    if (!proc.Equals("QQ", StringComparison.OrdinalIgnoreCase)) return false;
    string t = (title ?? "").Trim();
    return t == "QQ" || t.ToLowerInvariant().Contains("qq");
  }

  private static string CompactForCompare(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    StringBuilder sb = new StringBuilder(s.Length);
    for (int i = 0; i < s.Length; i++) {
      char ch = s[i];
      if (!char.IsWhiteSpace(ch) && !char.IsPunctuation(ch) && !char.IsSymbol(ch)) {
        sb.Append(char.ToLowerInvariant(ch));
      }
    }
    return sb.ToString();
  }

  private static bool TitlesMatchCompact(string activeTitle, string expectedCanonical) {
    string a = CompactForCompare(activeTitle);
    string b = CompactForCompare(expectedCanonical);
    if (a.Length == 0 || b.Length == 0) return false;
    return a == b;
  }

  private static string ReadElementText(AutomationElement el) {
    if (el == null) return null;
    try {
      object patObj;
      if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patObj)) {
        ValuePattern vp = patObj as ValuePattern;
        if (vp != null) return vp.Current.Value ?? "";
      }
    } catch { }
    try {
      object patObj;
      if (el.TryGetCurrentPattern(TextPattern.Pattern, out patObj)) {
        TextPattern tp = patObj as TextPattern;
        if (tp != null && tp.DocumentRange != null) {
          return tp.DocumentRange.GetText(4096) ?? "";
        }
      }
    } catch { }
    return null;
  }

  private static bool FindChatInputRect(IntPtr hWnd, RECT rect, out RECT inputRect, out AutomationElement foundEl) {
    inputRect = new RECT();
    foundEl = null;
    int winW = Math.Max(1, rect.Right - rect.Left);
    int winH = Math.Max(1, rect.Bottom - rect.Top);
    try {
      AutomationElement win = AutomationElement.FromHandle(hWnd);
      if (win == null) return false;
      OrCondition editOrDoc = new OrCondition(
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)
      );
      AutomationElementCollection els = win.FindAll(TreeScope.Descendants, editOrDoc);
      double bestArea = 0;
      for (int i = 0; i < els.Count; i++) {
        AutomationElement e = els[i];
        string nm = "";
        try { nm = (e.Current.Name ?? "").Trim(); } catch { }
        if (nm == "搜索") continue;
        System.Windows.Rect br;
        try { br = e.Current.BoundingRectangle; } catch { continue; }
        if (br.IsEmpty || br.Width < 80 || br.Height < 20) continue;
        if (br.Height > winH * 0.45) continue;
        if (br.X <= rect.Left + winW * 0.28) continue;
        if (br.Y <= rect.Top + winH * 0.58 || br.Y >= rect.Bottom - 16) continue;
        double area = br.Width * br.Height;
        if (area > bestArea) {
          bestArea = area;
          foundEl = e;
          inputRect.Left = (int)Math.Round(br.Left);
          inputRect.Top = (int)Math.Round(br.Top);
          inputRect.Right = (int)Math.Round(br.Right);
          inputRect.Bottom = (int)Math.Round(br.Bottom);
        }
      }
    } catch { }
    return foundEl != null;
  }

  private static bool FindChatSendButton(IntPtr hWnd, RECT rect, out AutomationElement sendBtn, out RECT btnRect) {
    sendBtn = null;
    btnRect = new RECT();
    int winW = Math.Max(1, rect.Right - rect.Left);
    int winH = Math.Max(1, rect.Bottom - rect.Top);
    try {
      AutomationElement win = AutomationElement.FromHandle(hWnd);
      if (win == null) return false;
      AutomationElementCollection btns = win.FindAll(
        TreeScope.Descendants,
        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)
      );
      for (int i = 0; i < btns.Count; i++) {
        AutomationElement b = btns[i];
        string nm = "";
        try { nm = (b.Current.Name ?? "").Trim(); } catch { continue; }
        if (nm != "发送" && !nm.StartsWith("发送")) continue;
        System.Windows.Rect br;
        try { br = b.Current.BoundingRectangle; } catch { continue; }
        if (br.IsEmpty || br.Width <= 0 || br.Height <= 0) continue;
        if (br.X <= rect.Left + winW * 0.50 || br.Y <= rect.Top + winH * 0.65) continue;
        sendBtn = b;
        btnRect.Left = (int)Math.Round(br.Left);
        btnRect.Top = (int)Math.Round(br.Top);
        btnRect.Right = (int)Math.Round(br.Right);
        btnRect.Bottom = (int)Math.Round(br.Bottom);
        return true;
      }
    } catch { }
    return false;
  }

  private static IntPtr FindBestHiddenQqMainWindow(out string foundTitle) {
    foundTitle = "";
    IntPtr bestHwnd = IntPtr.Zero;
    string bestTitle = "";
    long bestScore = long.MinValue;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      string t = GetTitle(h);
      if (t != "QQ" || !IsQqWindowHandle(h, t)) return true;
      RECT r;
      if (!GetWindowRect(h, out r)) return true;
      int w = r.Right - r.Left;
      int ht = r.Bottom - r.Top;
      if (w < 500 || ht < 400) return true;
      long score = 0;
      try {
        AutomationElement win = AutomationElement.FromHandle(h);
        if (win != null) {
          AutomationElementCollection btns = win.FindAll(
            TreeScope.Descendants,
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button)
          );
          int limit = Math.Min(btns.Count, 120);
          bool foundHdr = false;
          bool foundSend = false;
          for (int i = 0; i < limit; i++) {
            AutomationElement b = btns[i];
            string nm = "";
            try { nm = (b.Current.Name ?? "").Trim(); } catch { continue; }
            if (nm.Length == 0) continue;
            if (nm.Contains("选择账号登录")) { score -= 200; break; }
            System.Windows.Rect br;
            try { br = b.Current.BoundingRectangle; } catch { continue; }
            if (br.IsEmpty || br.Width <= 0 || br.Height <= 0) continue;
            if (!foundSend && (nm == "发送" || nm.StartsWith("发送")) && br.X > r.Left + w * 0.50 && br.Y > r.Top + ht * 0.65) {
              score += 60;
              foundSend = true;
            } else if (!foundHdr && !IsNoiseUiText(nm) && br.X > r.Left + w * 0.30 && br.X < r.Left + w * 0.78 && br.Y >= r.Top + 42 && br.Y < r.Top + 100 && br.Height < 50) {
              score += 120;
              foundHdr = true;
            }
            if (foundHdr && foundSend) break;
          }
        }
      } catch { }
      score = score * 1000000L + (long)w * ht;
      if (score > bestScore) {
        bestScore = score;
        bestHwnd = h;
        bestTitle = t;
      }
      return true;
    }, IntPtr.Zero);
    foundTitle = bestTitle;
    return bestHwnd;
  }

  private static string ReadQqActiveHeader(IntPtr hWnd) {
    try {
      RECT rect;
      if (!GetWindowRect(hWnd, out rect)) return "";
      int winW = Math.Max(1, rect.Right - rect.Left);
      AutomationElement win = AutomationElement.FromHandle(hWnd);
      if (win == null) return "";
      AutomationElementCollection all = win.FindAll(TreeScope.Descendants, Condition.TrueCondition);
      int limit = Math.Min(all.Count, 500);
      for (int i = 0; i < limit; i++) {
        AutomationElement el = all[i];
        string nm = "";
        try { nm = (el.Current.Name ?? "").Trim(); } catch { continue; }
        if (nm.Length == 0) continue;
        if (nm.Contains("选择账号登录")) return "__LOGIN_REQUIRED__";
        if (IsNoiseUiText(nm)) continue;
        System.Windows.Rect br;
        try { br = el.Current.BoundingRectangle; } catch { continue; }
        if (br.IsEmpty || br.Width <= 0 || br.Height <= 0) continue;
        if (el.Current.ControlType == ControlType.Button && br.X > rect.Left + winW * 0.30 && br.X < rect.Left + winW * 0.78 && br.Y >= rect.Top + 42 && br.Y < rect.Top + 100 && br.Height < 50) {
          return nm;
        }
      }
    } catch { }
    return "";
  }

  private static bool IsMuseWindowTitle(string title) {
    string tl = (title ?? "").ToLowerInvariant();
    return tl.Contains("muse-0") || tl.Contains("灵犀·声潮");
  }

  private static string ExtractMuseChatTitle(string windowTitle) {
    string t = (windowTitle ?? "").Trim();
    int idx = t.IndexOf("— 聊天 —", StringComparison.Ordinal);
    if (idx >= 0) {
      string after = t.Substring(idx + "— 聊天 —".Length).Trim();
      if (after.Length > 0) return after;
    }
    return t;
  }

  private static bool IsNoiseUiText(string s) {
    if (string.IsNullOrEmpty(s)) return true;
    string t = s.Trim();
    if (t.Length == 0 || t.Length > 36) return true;
    if (t == "QQ" || t == "搜索" || t == "多云" || t == "最小化" || t == "最大化" || t == "关闭" || t == "还原" || t == "发送" || t == "更多" || t == "窗口控制区域" || t == "表情") return true;
    if (t == "联系人" || t == "空间" || t == "频道" || t == "游戏" || t == "小程序" || t == "腾讯文档" || t == "QQ游戏" || t == "邮箱") return true;
    if (t.StartsWith("天气:") || t.StartsWith("迷你窗") || t.Contains("切换为经典模式") || t.EndsWith("条未读")) return true;
    if (t.Contains("备份手机相册") || t.Contains("编辑个性签名") || t.Contains("选择账号登录") || t.Contains("自动登录") || t.Contains("注册账号")) return true;
    if (t.StartsWith("昨天") || t.StartsWith("前天") || t.StartsWith("星期")) return true;
    if (System.Text.RegularExpressions.Regex.IsMatch(t, @"^\\d{1,2}:\\d{2}$")) return true;
    if (System.Text.RegularExpressions.Regex.IsMatch(t, @"^\\d{1,4}/\\d{1,2}/\\d{1,2}$")) return true;
    if (System.Text.RegularExpressions.Regex.IsMatch(t, @"^\\d+\\+?$")) return true;
    return false;
  }

  public static string[] GetActiveChatContext(string preferredApp, bool foregroundOnly) {
    string pref = (preferredApp ?? "").Trim().ToLowerInvariant();
    bool wantQQ = pref.Contains("qq");
    bool wantMuse = pref.Contains("muse") || pref.Contains("灵犀") || pref.Contains("声潮");
    string app = "";
    string winTitle = "";
    string activeChat = "";
    List<string> candidates = new List<string>();
    HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

    IntPtr targetHwnd = IntPtr.Zero;
    IntPtr fgHwnd = GetForegroundWindow();
    string fgTitle = GetTitle(fgHwnd);
    string fgProc = GetProcessName(fgHwnd);
    bool fgIsQq = IsQqWindowHandle(fgHwnd, fgTitle);
    bool fgMatches = (wantQQ ? fgIsQq : (fgIsQq || IsMuseWindowTitle(fgTitle) || (!wantMuse && IsChatWindowTitle(fgTitle))))
      && (!wantMuse || IsMuseWindowTitle(fgTitle));
    if (fgMatches) {
      targetHwnd = fgHwnd;
      winTitle = fgTitle;
    }

    if (foregroundOnly) {
      if (targetHwnd == IntPtr.Zero) {
        return new string[] { "", fgTitle, "", "", fgHwnd.ToInt64().ToString(), fgProc, "", "" };
      }
    } else {
      // Collect all visible/minimized MUSE chat titles as candidates too
      EnumWindows(delegate(IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h)) return true;
        string t = GetTitle(h);
        if (t.Length == 0) return true;
        if (IsMuseWindowTitle(t)) {
          string mc = ExtractMuseChatTitle(t);
          if (mc.Length > 0 && seen.Add(mc)) candidates.Add(mc);
          if (targetHwnd == IntPtr.Zero && !wantQQ && !IsIconic(h)) {
            targetHwnd = h;
            winTitle = t;
          }
        } else if (targetHwnd == IntPtr.Zero && !wantMuse && !IsIconic(h) && IsChatWindowTitle(t) && !t.ToLowerInvariant().Contains("hub")) {
          if (!wantQQ || IsQqWindowHandle(h, t)) {
            targetHwnd = h;
            winTitle = t;
          }
        }
        return true;
      }, IntPtr.Zero);
    }

    if (targetHwnd == IntPtr.Zero && !foregroundOnly && wantQQ) {
      string hiddenTitle = "";
      IntPtr hiddenQq = FindBestHiddenQqMainWindow(out hiddenTitle);
      if (hiddenQq != IntPtr.Zero) {
        targetHwnd = hiddenQq;
        winTitle = hiddenTitle;
      }
    }

    if (targetHwnd == IntPtr.Zero) {
      return new string[] { "", "", "", "", "0", "", "", "" };
    }

    string targetProc = GetProcessName(targetHwnd);
    RECT winRect = new RECT();
    bool hasRect = GetWindowRect(targetHwnd, out winRect);
    string winRectStr = hasRect ? (winRect.Left + "," + winRect.Top + "," + winRect.Right + "," + winRect.Bottom) : "";
    RECT inputRect = new RECT();
    AutomationElement dummyInputEl = null;
    string inputRectStr = "";
    if (foregroundOnly && hasRect && FindChatInputRect(targetHwnd, winRect, out inputRect, out dummyInputEl)) {
      inputRectStr = inputRect.Left + "," + inputRect.Top + "," + inputRect.Right + "," + inputRect.Bottom;
    }

    if (IsMuseWindowTitle(winTitle)) {
      app = "MUSE";
      activeChat = ExtractMuseChatTitle(winTitle);
      if (activeChat.Length > 0 && seen.Add(activeChat)) candidates.Add(activeChat);
      return new string[] { app, winTitle, activeChat, string.Join("\\n", candidates.ToArray()), targetHwnd.ToInt64().ToString(), targetProc, winRectStr, inputRectStr };
    }

    if (IsQqWindowHandle(targetHwnd, winTitle)) {
      app = "QQ";
      candidates.Clear();
      seen.Clear();
      try {
        RECT rect = winRect;
        int winW = Math.Max(1, rect.Right - rect.Left);
        AutomationElement win = AutomationElement.FromHandle(targetHwnd);
        if (win != null) {
          AutomationElementCollection all = win.FindAll(TreeScope.Descendants, Condition.TrueCondition);
          int limit = Math.Min(all.Count, 500);
          for (int i = 0; i < limit; i++) {
            AutomationElement el = all[i];
            string nm = "";
            try { nm = (el.Current.Name ?? "").Trim(); } catch { continue; }
            if (nm.Length == 0) continue;
            if (nm.Contains("选择账号登录")) {
              return new string[] { "QQ", winTitle, "__LOGIN_REQUIRED__", "", targetHwnd.ToInt64().ToString(), targetProc, winRectStr, inputRectStr };
            }
            if (IsNoiseUiText(nm)) continue;
            System.Windows.Rect br;
            try { br = el.Current.BoundingRectangle; } catch { continue; }
            if (br.IsEmpty || br.Width <= 0 || br.Height <= 0) continue;
            // Right-pane header region (NTQQ chat header is a ControlType.Button below titlebar chrome)
            if (activeChat.Length == 0 && el.Current.ControlType == ControlType.Button && br.X > rect.Left + winW * 0.30 && br.X < rect.Left + winW * 0.78 && br.Y >= rect.Top + 42 && br.Y < rect.Top + 100 && br.Height < 50) {
              activeChat = nm;
              if (seen.Add(nm)) candidates.Add(nm);
              continue;
            }
            // Left sidebar contact/session list
            if (br.X >= rect.Left && br.X < rect.Left + winW * 0.35 && br.Y > rect.Top + 80 && br.Height < 80) {
              if (seen.Add(nm)) candidates.Add(nm);
            }
          }
        }
      } catch { }
      if (activeChat.Length > 0 && activeChat != "__LOGIN_REQUIRED__" && seen.Add(activeChat)) {
        candidates.Insert(0, activeChat);
      }
      return new string[] { app, winTitle, activeChat, string.Join("\\n", candidates.ToArray()), targetHwnd.ToInt64().ToString(), targetProc, winRectStr, inputRectStr };
    }

    app = "CHAT";
    activeChat = winTitle;
    if (activeChat.Length > 0 && seen.Add(activeChat)) candidates.Add(activeChat);
    return new string[] { app, winTitle, activeChat, string.Join("\\n", candidates.ToArray()), targetHwnd.ToInt64().ToString(), targetProc, winRectStr, inputRectStr };
  }

  private static bool TextContainsCompactSample(string haystack, string needle) {
    string h = CompactForCompare(haystack);
    string n = CompactForCompare(needle);
    if (h.Length == 0 || n.Length == 0) return false;
    if (h.Contains(n)) return true;
    int prefixLen = Math.Min(8, n.Length);
    if (prefixLen >= 4 && h.Contains(n.Substring(0, prefixLen))) return true;
    if (h.Length >= 4 && n.Contains(h)) return true;
    return false;
  }

  public static string[] AtomicPasteSendChat(string preferredApp, string expectedCanonical, string messageText, double fallbackRx, double fallbackRy) {
    EnsureDpi();
    string pref = (preferredApp ?? "").Trim().ToLowerInvariant();
    bool wantQQ = pref.Length == 0 || pref.Contains("qq");
    bool wantMuse = pref.Contains("muse") || pref.Contains("灵犀") || pref.Contains("声潮");
    string msg = messageText ?? "";
    if (msg.Trim().Length == 0) {
      return new string[] { "0", "EMPTY_MESSAGE", "0", "", "", "", "", "0", "0", "0", "0", "", "0", "0" };
    }

    // 1) Atomic foreground guard #1: real HWND + process name + live UIA header
    IntPtr fgHwnd = GetForegroundWindow();
    string fgProc = GetProcessName(fgHwnd);
    string fgTitle = GetTitle(fgHwnd);
    bool procOk = wantQQ
      ? IsQqWindowHandle(fgHwnd, fgTitle)
      : (wantMuse ? IsMuseWindowTitle(fgTitle) : IsChatWindowTitle(fgTitle));
    if (!procOk) {
      return new string[] { "0", "TARGET_WINDOW_NOT_FOREGROUND", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, "", "", "0", "0", "0", "0", "", "0", "0" };
    }

    RECT rect;
    if (!GetWindowRect(fgHwnd, out rect)) {
      return new string[] { "0", "WINDOW_RECT_FAILED", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, "", "", "0", "0", "0", "0", "", "0", "0" };
    }
    int winW = Math.Max(1, rect.Right - rect.Left);
    int winH = Math.Max(1, rect.Bottom - rect.Top);
    string rectStr = rect.Left + "," + rect.Top + "," + rect.Right + "," + rect.Bottom;

    string activeHeader = wantQQ ? ReadQqActiveHeader(fgHwnd) : (IsMuseWindowTitle(fgTitle) ? ExtractMuseChatTitle(fgTitle) : fgTitle);
    if (activeHeader == "__LOGIN_REQUIRED__") {
      return new string[] { "0", "CHAT_APP_LOGIN_REQUIRED", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, activeHeader, "", "0", "0", "0", "0", rectStr, "0", "0" };
    }
    if (!string.IsNullOrEmpty(expectedCanonical) && !TitlesMatchCompact(activeHeader, expectedCanonical)) {
      return new string[] { "0", "TARGET_TITLE_MISMATCH", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, activeHeader, "", "0", "0", "0", "0", rectStr, "0", "0" };
    }

    // 2) Focus editor via UIA bottom Edit/Document first; else above UIA Send button; else relative window ratio anchor
    RECT inputRect = new RECT();
    AutomationElement uiaEl = null;
    RECT sendBtnRect = new RECT();
    AutomationElement sendBtnEl = null;
    bool hasUiaInput = FindChatInputRect(fgHwnd, rect, out inputRect, out uiaEl);
    bool hasUiaSend = FindChatSendButton(fgHwnd, rect, out sendBtnEl, out sendBtnRect);
    string anchorSource = "relative_ratio";
    int clickX;
    int clickY;
    double usedRx;
    double usedRy;
    if (hasUiaInput) {
      clickX = (inputRect.Left + inputRect.Right) / 2;
      clickY = (inputRect.Top + inputRect.Bottom) / 2;
      usedRx = Math.Round((clickX - rect.Left) / (double)winW, 4);
      usedRy = Math.Round((clickY - rect.Top) / (double)winH, 4);
      anchorSource = "uia";
    } else if (hasUiaSend) {
      usedRx = Math.Max(0.45, Math.Min(0.80, fallbackRx));
      clickX = (int)Math.Round(rect.Left + winW * usedRx);
      clickY = Math.Max(rect.Top + (int)(winH * 0.72), Math.Min(sendBtnRect.Top - 24, sendBtnRect.Top - 52));
      usedRy = Math.Round((clickY - rect.Top) / (double)winH, 4);
      anchorSource = "uia_send_anchor";
    } else {
      usedRx = Math.Max(0.32, Math.Min(0.92, fallbackRx));
      usedRy = Math.Max(0.65, Math.Min(0.96, fallbackRy));
      clickX = (int)Math.Round(rect.Left + winW * usedRx);
      clickY = (int)Math.Round(rect.Top + winH * usedRy);
    }

    string savedClip = ReadClipboardText();
    bool inputNonEmpty = false;
    bool inputCleared = false;
    bool usedUiaVerify = false;
    bool wroteViaUia = false;
    try {
      // 3) Prefer direct UIA ValuePattern.SetValue when writable
      if (hasUiaInput && uiaEl != null) {
        try {
          object vpObj;
          if (uiaEl.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj)) {
            ValuePattern vp = vpObj as ValuePattern;
            if (vp != null && !vp.Current.IsReadOnly) {
              IntPtr fgPre = GetForegroundWindow();
              string procPre = GetProcessName(fgPre);
              string hdrPre = wantQQ ? ReadQqActiveHeader(fgPre) : activeHeader;
              if (fgPre != fgHwnd || !procPre.Equals(fgProc, StringComparison.OrdinalIgnoreCase) || (!string.IsNullOrEmpty(expectedCanonical) && !TitlesMatchCompact(hdrPre, expectedCanonical))) {
                return new string[] { "0", "TARGET_FOCUS_LOST_BEFORE_PASTE", fgPre.ToInt64().ToString(), procPre, GetTitle(fgPre), hdrPre, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "0", "0" };
              }
              vp.SetValue(msg);
              Thread.Sleep(55);
              wroteViaUia = true;
            }
          }
        } catch {
          wroteViaUia = false;
        }
      }

      if (!wroteViaUia) {
        ClickScreenPixel(clickX, clickY, "left");
        Thread.Sleep(45);

        // Atomic foreground guard #2 immediately before Ctrl+V (never steal focus back)
        IntPtr fg2 = GetForegroundWindow();
        string proc2 = GetProcessName(fg2);
        if (fg2 != fgHwnd || !proc2.Equals(fgProc, StringComparison.OrdinalIgnoreCase)) {
          return new string[] { "0", "TARGET_FOCUS_LOST_BEFORE_PASTE", fg2.ToInt64().ToString(), proc2, GetTitle(fg2), activeHeader, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "0", "0" };
        }
        string header2 = wantQQ ? ReadQqActiveHeader(fg2) : activeHeader;
        if (!string.IsNullOrEmpty(expectedCanonical) && !TitlesMatchCompact(header2, expectedCanonical)) {
          return new string[] { "0", "TARGET_FOCUS_LOST_BEFORE_PASTE", fg2.ToInt64().ToString(), proc2, GetTitle(fg2), header2, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "0", "0" };
        }

        // 4) Paste message
        WriteClipboardText(msg);
        PressCombo("ctrl+v");
        Thread.Sleep(75);
      }

      // 5) Verify input focused & non-empty (UIA first; else random sentinel + GetClipboardSequenceNumber)
      string uiaAfterPaste = uiaEl != null ? ReadElementText(uiaEl) : null;
      if (uiaAfterPaste != null && TextContainsCompactSample(uiaAfterPaste, msg)) {
        inputNonEmpty = true;
        usedUiaVerify = true;
      }
      if (!inputNonEmpty) {
        IntPtr fgProbe = GetForegroundWindow();
        string procProbe = GetProcessName(fgProbe);
        if (fgProbe != fgHwnd || !procProbe.Equals(fgProc, StringComparison.OrdinalIgnoreCase)) {
          return new string[] { "0", "TARGET_FOCUS_LOST_BEFORE_ENTER", fgProbe.ToInt64().ToString(), procProbe, GetTitle(fgProbe), activeHeader, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "0", "0" };
        }
        string sentinel = "__LX_S_" + Guid.NewGuid().ToString("N") + "__";
        WriteClipboardText(sentinel);
        uint seqBefore = GetClipboardSequenceNumber();
        PressCombo("ctrl+a");
        Thread.Sleep(35);
        PressCombo("ctrl+c");
        Thread.Sleep(60);
        uint seqAfter = GetClipboardSequenceNumber();
        string copied = ReadClipboardText();
        if (seqAfter != seqBefore && copied != sentinel && TextContainsCompactSample(copied, msg)) {
          inputNonEmpty = true;
          PressCombo("end");
          Thread.Sleep(15);
        }
      }
      if (!inputNonEmpty) {
        return new string[] { "0", "INPUT_NOT_FOCUSED_OR_EMPTY", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, activeHeader, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "0", "0" };
      }

      // 6) Atomic foreground guard #3 immediately before send (never steal focus back)
      IntPtr fg3 = GetForegroundWindow();
      string proc3 = GetProcessName(fg3);
      if (fg3 != fgHwnd || !proc3.Equals(fgProc, StringComparison.OrdinalIgnoreCase)) {
        return new string[] { "0", "TARGET_FOCUS_LOST_BEFORE_ENTER", fg3.ToInt64().ToString(), proc3, GetTitle(fg3), activeHeader, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "1", "0" };
      }
      string header3 = wantQQ ? ReadQqActiveHeader(fg3) : activeHeader;
      if (!string.IsNullOrEmpty(expectedCanonical) && !TitlesMatchCompact(header3, expectedCanonical)) {
        return new string[] { "0", "TARGET_FOCUS_LOST_BEFORE_ENTER", fg3.ToInt64().ToString(), proc3, GetTitle(fg3), header3, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "1", "0" };
      }

      // 7) Send: prefer UIA InvokePattern on Send button; fallback to Enter
      bool invokedSend = false;
      if (hasUiaSend && sendBtnEl != null) {
        try {
          object invObj;
          if (sendBtnEl.TryGetCurrentPattern(InvokePattern.Pattern, out invObj)) {
            ((InvokePattern)invObj).Invoke();
            invokedSend = true;
          }
        } catch {
          invokedSend = false;
        }
      }
      if (!invokedSend) {
        PressCombo("enter");
      }
      Thread.Sleep(120);

      // 8) Verify input cleared after send (UIA first; else fresh random sentinel + clipboard sequence number)
      if (usedUiaVerify && uiaEl != null) {
        string uiaAfterEnter = ReadElementText(uiaEl);
        inputCleared = (uiaAfterEnter == null || uiaAfterEnter.Trim().Length == 0);
      } else {
        IntPtr fgAfter = GetForegroundWindow();
        string procAfter = GetProcessName(fgAfter);
        if (fgAfter != fgHwnd || !procAfter.Equals(fgProc, StringComparison.OrdinalIgnoreCase)) {
          return new string[] { "0", "TARGET_FOCUS_LOST_AFTER_SEND", fgAfter.ToInt64().ToString(), procAfter, GetTitle(fgAfter), header3, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "1", "0" };
        }
        string clearSentinel = "__LX_C_" + Guid.NewGuid().ToString("N") + "__";
        WriteClipboardText(clearSentinel);
        uint seqBeforeClear = GetClipboardSequenceNumber();
        PressCombo("ctrl+a");
        Thread.Sleep(35);
        PressCombo("ctrl+c");
        Thread.Sleep(60);
        uint seqAfterClear = GetClipboardSequenceNumber();
        string afterEnter = ReadClipboardText();
        inputCleared = (seqAfterClear == seqBeforeClear || afterEnter == clearSentinel || afterEnter.Trim().Length == 0 || !TextContainsCompactSample(afterEnter, msg));
      }
      if (!inputCleared) {
        return new string[] { "0", "SEND_INPUT_NOT_CLEARED", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, header3, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "1", "0" };
      }

      return new string[] { "1", "", fgHwnd.ToInt64().ToString(), fgProc, fgTitle, header3, anchorSource, usedRx.ToString(), usedRy.ToString(), clickX.ToString(), clickY.ToString(), rectStr, "1", "1" };
    } finally {
      WriteClipboardText(savedClip);
    }
  }

  public static string CopyActiveBrowserUrl() {
    string[] uia = GetVisibleBrowserInfo();
    if (uia[1].Length > 0) return uia[1];
    string saved = ReadClipboardText();
    try {
      string fg = GetForegroundTitle();
      if (!IsBrowserTitle(fg)) {
        string focused = FocusByQuery("chrome");
        if (focused.Length == 0) focused = FocusByQuery("edge");
        if (focused.Length > 0) Thread.Sleep(140);
      }
      WriteClipboardText("");
      PressCombo("alt+d");
      Thread.Sleep(140);
      PressCombo("ctrl+c");
      Thread.Sleep(160);
      string copied = ReadClipboardText().Trim();
      if (copied.Length == 0) {
        PressCombo("f6");
        Thread.Sleep(120);
        PressCombo("ctrl+c");
        Thread.Sleep(160);
        copied = ReadClipboardText().Trim();
      }
      PressCombo("esc");
      Thread.Sleep(40);
      return NormalizeBrowserUrl(copied);
    } finally {
      WriteClipboardText(saved);
    }
  }

  public static string FocusByQuery(string query) {
    string q = (query ?? "").Trim().ToLowerInvariant();
    if (q.Length == 0) return "";
    List<string> queries = new List<string>();
    queries.Add(q);
    if (q.Contains("记事本")) { queries.Add("notepad"); queries.Add("无标题"); }
    if (q.Contains("notepad")) { queries.Add("记事本"); queries.Add("无标题"); }
    if (q.Contains("灵犀·声潮") || q.Contains("声潮")) { queries.Add("muse-02"); queries.Add("muse"); }
    if (q.Contains("抖音")) { queries.Add("douyin"); }
    if (q.Contains("douyin")) { queries.Add("抖音"); }
    if (q.Contains("浏览器")) { queries.Add("chrome"); queries.Add("edge"); }

    IntPtr bestHwnd = IntPtr.Zero;
    string bestTitle = "";
    int bestScore = -9999;

    EnumWindows(delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      string t = GetTitle(h);
      if (t.Length == 0) return true;
      string tl = t.ToLowerInvariant();
      bool matched = false;
      for (int i = 0; i < queries.Count; i++) {
        if (tl.Contains(queries[i])) { matched = true; break; }
      }
      if (!matched) return true;
      int score = IsIconic(h) ? 0 : 10;
      if (q == "qq" || q == "腾讯qq") {
        if (IsQqWindowHandle(h, t)) score += 100;
        else score -= 80;
      }
      if (tl.Contains("antigravity") && !q.Contains("antigravity")) score -= 20;
      if (tl.Contains("令牌管理") || tl.Contains("juapi")) score -= 15;
      if (score > bestScore) {
        bestScore = score;
        bestHwnd = h;
        bestTitle = t;
      }
      return true;
    }, IntPtr.Zero);

    if (bestHwnd == IntPtr.Zero && (q == "qq" || q == "腾讯qq")) {
      string hiddenTitle = "";
      IntPtr hiddenQq = FindBestHiddenQqMainWindow(out hiddenTitle);
      if (hiddenQq != IntPtr.Zero) {
        bestHwnd = hiddenQq;
        bestTitle = hiddenTitle;
      }
    }

    if (bestHwnd == IntPtr.Zero) return "";
    IntPtr curFg = GetForegroundWindow();
    uint tmpPid = 0;
    uint tmpPid2 = 0;
    uint tFg = curFg != IntPtr.Zero ? GetWindowThreadProcessId(curFg, out tmpPid) : 0;
    uint tTarget = GetWindowThreadProcessId(bestHwnd, out tmpPid2);
    uint tCur = GetCurrentThreadId();
    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      if (tFg != 0 && tFg != tCur) attachedFg = AttachThreadInput(tCur, tFg, true);
      if (tTarget != 0 && tTarget != tCur && tTarget != tFg) attachedTarget = AttachThreadInput(tCur, tTarget, true);
      if (IsIconic(bestHwnd) || !IsWindowVisible(bestHwnd)) {
        ShowWindow(bestHwnd, 9);
        Thread.Sleep(90);
      } else {
        ShowWindow(bestHwnd, 5);
      }
      SetWindowPos(bestHwnd, new IntPtr(-1), 0, 0, 0, 0, 0x0003);
      SetWindowPos(bestHwnd, new IntPtr(-2), 0, 0, 0, 0, 0x0003);
      BringWindowToTop(bestHwnd);
      SetForegroundWindow(bestHwnd);
    } finally {
      if (attachedTarget) AttachThreadInput(tCur, tTarget, false);
      if (attachedFg) AttachThreadInput(tCur, tFg, false);
    }
    Thread.Sleep(110);
    return bestTitle;
  }

  public static string[] CaptureAnnotated(int maxW, int startQ, int maxBytes, bool drawGrid, bool hasCross, double cnx, double cny, bool pixelGrid) {
    EnsureDpi();
    int sw = Math.Max(1, GetSystemMetrics(0));
    int sh = Math.Max(1, GetSystemMetrics(1));
    int nw = Math.Min(maxW, sw);
    if (nw < 1) nw = 1;
    int nh = (int)Math.Round(sh * (double)nw / sw);
    if (nh < 1) nh = 1;

    using (Bitmap full = new Bitmap(sw, sh, PixelFormat.Format32bppArgb)) {
      using (Graphics gf = Graphics.FromImage(full)) {
        gf.CopyFromScreen(0, 0, 0, 0, new Size(sw, sh), CopyPixelOperation.SourceCopy);
      }
      using (Bitmap scaled = new Bitmap(nw, nh, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(scaled)) {
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.DrawImage(full, 0, 0, nw, nh);

          // 64x36 grayscale buffer before grid/crosshair overlay
          byte[] grayBytes = new byte[64 * 36];
          using (Bitmap gm = new Bitmap(64, 36, PixelFormat.Format24bppRgb)) {
            using (Graphics gg = Graphics.FromImage(gm)) {
              gg.DrawImage(scaled, 0, 0, 64, 36);
            }
            BitmapData bd = gm.LockBits(new Rectangle(0, 0, 64, 36), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try {
              int stride = bd.Stride;
              byte[] rowBuf = new byte[stride];
              for (int y = 0; y < 36; y++) {
                Marshal.Copy(IntPtr.Add(bd.Scan0, y * stride), rowBuf, 0, stride);
                for (int x = 0; x < 64; x++) {
                  int idx = x * 3;
                  int lum = (rowBuf[idx] * 29 + rowBuf[idx + 1] * 150 + rowBuf[idx + 2] * 77) >> 8;
                  grayBytes[y * 64 + x] = (byte)lum;
                }
              }
            } finally {
              gm.UnlockBits(bd);
            }
          }

          if (drawGrid) {
            using (Pen gPen = new Pen(Color.FromArgb(56, 0, 210, 255), 1))
            using (SolidBrush bBrush = new SolidBrush(Color.FromArgb(165, 0, 0, 0)))
            using (SolidBrush tBrush = new SolidBrush(Color.FromArgb(240, 0, 245, 255)))
            using (Font font = new Font("Consolas", 9, FontStyle.Bold)) {
              if (pixelGrid) {
                for (int px = 100; px < nw; px += 100) {
                  g.DrawLine(gPen, px, 0, px, nh - 1);
                  string lbl = px.ToString();
                  int lw = lbl.Length * 7 + 6;
                  g.FillRectangle(bBrush, Math.Max(0, px - lw / 2), 0, lw, 14);
                  g.DrawString(lbl, font, tBrush, Math.Max(0, px - lw / 2 + 2), 0);
                }
                for (int py = 100; py < nh; py += 100) {
                  g.DrawLine(gPen, 0, py, nw - 1, py);
                  string lbl = py.ToString();
                  int lw = lbl.Length * 7 + 6;
                  g.FillRectangle(bBrush, 0, Math.Max(0, py - 7), lw, 14);
                  g.DrawString(lbl, font, tBrush, 1, Math.Max(0, py - 7));
                }
              } else {
                for (int n = 100; n < 1000; n += 100) {
                  int gx = (int)Math.Round(n / 1000.0 * (nw - 1));
                  int gy = (int)Math.Round(n / 1000.0 * (nh - 1));
                  g.DrawLine(gPen, gx, 0, gx, nh - 1);
                  g.DrawLine(gPen, 0, gy, nw - 1, gy);
                  string lbl = n.ToString();
                  g.FillRectangle(bBrush, Math.Max(0, gx - 14), 0, 28, 14);
                  g.DrawString(lbl, font, tBrush, Math.Max(0, gx - 13), 0);
                  g.FillRectangle(bBrush, 0, Math.Max(0, gy - 7), 28, 14);
                  g.DrawString(lbl, font, tBrush, 1, Math.Max(0, gy - 7));
                }
              }
            }
          }

          if (hasCross) {
            int cx = pixelGrid
              ? (int)Math.Round(Math.Max(0.0, Math.Min((double)(nw - 1), cnx)))
              : (int)Math.Round(Math.Max(0.0, Math.Min(1000.0, cnx)) / 1000.0 * (nw - 1));
            int cy = pixelGrid
              ? (int)Math.Round(Math.Max(0.0, Math.Min((double)(nh - 1), cny)))
              : (int)Math.Round(Math.Max(0.0, Math.Min(1000.0, cny)) / 1000.0 * (nh - 1));
            using (Pen cPen = new Pen(Color.FromArgb(245, 255, 36, 36), 2))
            using (SolidBrush yBrush = new SolidBrush(Color.Yellow))
            using (SolidBrush bg = new SolidBrush(Color.FromArgb(220, 200, 20, 20)))
            using (SolidBrush fg = new SolidBrush(Color.White))
            using (Font f = new Font("Consolas", 8, FontStyle.Bold)) {
              g.DrawEllipse(cPen, cx - 12, cy - 12, 24, 24);
              g.DrawLine(cPen, cx - 20, cy, cx + 20, cy);
              g.DrawLine(cPen, cx, cy - 20, cx, cy + 20);
              g.FillEllipse(yBrush, cx - 2, cy - 2, 4, 4);
              string badge = "(" + ((int)Math.Round(pixelGrid ? cx : cnx)).ToString() + "," + ((int)Math.Round(pixelGrid ? cy : cny)).ToString() + ")";
              int bw = badge.Length * 6 + 8;
              int bx = Math.Min(nw - bw - 2, Math.Max(2, cx + 14));
              int by = Math.Min(nh - 18, Math.Max(16, cy - 16));
              g.FillRectangle(bg, bx, by, bw, 15);
              g.DrawString(badge, f, fg, bx + 2, by + 1);
            }
          }

          ImageCodecInfo jpegCodec = null;
          ImageCodecInfo[] codecs = ImageCodecInfo.GetImageEncoders();
          for (int i = 0; i < codecs.Length; i++) {
            if (codecs[i].MimeType == "image/jpeg") { jpegCodec = codecs[i]; break; }
          }

          int usedQ = startQ;
          byte[] jpgBytes = null;
          int[] quals = new int[] { startQ, 74, 66, 56, 46 };
          for (int qi = 0; qi < quals.Length; qi++) {
            usedQ = quals[qi];
            using (MemoryStream ms = new MemoryStream())
            using (EncoderParameters ep = new EncoderParameters(1)) {
              ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)usedQ);
              scaled.Save(ms, jpegCodec, ep);
              jpgBytes = ms.ToArray();
            }
            if (jpgBytes.Length <= maxBytes) break;
          }

          return new string[] {
            nw.ToString(),
            nh.ToString(),
            usedQ.ToString(),
            Convert.ToBase64String(jpgBytes),
            Convert.ToBase64String(grayBytes)
          };
        }
      }
    }
  }

  public static string UnlockDpapiFile(string path) {
    if (!File.Exists(path)) return "";
    byte[] enc = File.ReadAllBytes(path);
    DATA_BLOB src = new DATA_BLOB();
    DATA_BLOB dst = new DATA_BLOB();
    GCHandle handle = GCHandle.Alloc(enc, GCHandleType.Pinned);
    try {
      src.cbData = enc.Length;
      src.pbData = handle.AddrOfPinnedObject();
      if (!CryptUnprotectData(ref src, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 1, ref dst)) {
        return "";
      }
      byte[] plain = new byte[dst.cbData];
      Marshal.Copy(dst.pbData, plain, 0, dst.cbData);
      try {
        return Encoding.ASCII.GetString(plain);
      } finally {
        Array.Clear(plain, 0, plain.Length);
      }
    } finally {
      handle.Free();
      if (dst.pbData != IntPtr.Zero) LocalFree(dst.pbData);
    }
  }
}
`;

const BRIDGE_DLL_HASH = crypto.createHash("sha256").update(CSHARP_BRIDGE_CODE).digest("hex").slice(0, 16);
const BRIDGE_DLL_PATH = path.join(os.tmpdir(), `lingxi-win-native-${BRIDGE_DLL_HASH}.dll`).replace(/'/g, "''");

const PS_HOST_SCRIPT = [
  "[Console]::InputEncoding = [System.Text.Encoding]::UTF8",
  "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
  "try {",
  `  $dllPath = '${BRIDGE_DLL_PATH}'`,
  "  if (Test-Path -LiteralPath $dllPath) {",
  "    [System.Reflection.Assembly]::LoadFrom($dllPath) | Out-Null",
  "  } else {",
  "    try {",
  `      Add-Type -TypeDefinition @'\n${CSHARP_BRIDGE_CODE}\n'@ -ReferencedAssemblies System.Drawing,System.Windows.Forms,UIAutomationClient,UIAutomationTypes,WindowsBase -OutputAssembly $dllPath -ErrorAction Stop`,
  "      [System.Reflection.Assembly]::LoadFrom($dllPath) | Out-Null",
  "    } catch {",
  `      Add-Type -TypeDefinition @'\n${CSHARP_BRIDGE_CODE}\n'@ -ReferencedAssemblies System.Drawing,System.Windows.Forms,UIAutomationClient,UIAutomationTypes,WindowsBase -ErrorAction Stop`,
  "    }",
  "  }",
  "} catch {",
  "  $msg = ($_.Exception.Message -replace '[\\r\\n]+', ' ')",
  "  [Console]::Out.WriteLine((@{ ok = $false; fatal = $true; error = $msg } | ConvertTo-Json -Compress))",
  "  [Console]::Out.Flush()",
  "  exit 1",
  "}",
  "[Console]::Out.WriteLine((@{ ok = $true; ready = $true } | ConvertTo-Json -Compress))",
  "[Console]::Out.Flush()",
  "while (($line = [Console]::In.ReadLine()) -ne $null) {",
  "  if ($line -eq '__EXIT__') { break }",
  "  if ($line.Length -eq 0) { continue }",
  "  try {",
  "    $req = $line | ConvertFrom-Json",
  "    $op = [string]$req.op",
  "    if ($op -eq 'capture') {",
  "      $mw = if ($req.maxWidth) { [int]$req.maxWidth } else { 1280 }",
  "      $q = if ($req.quality) { [int]$req.quality } else { 82 }",
  "      $mb = if ($req.maxBytes) { [int]$req.maxBytes } else { 185000 }",
  "      $dg = if ($req.grid -eq $false) { $false } else { $true }",
  "      $hc = ($null -ne $req.crosshair)",
  "      $cnx = if ($hc) { [double]$req.crosshair.nx } else { 0.0 }",
  "      $cny = if ($hc) { [double]$req.crosshair.ny } else { 0.0 }",
  "      $pg = if ($req.gridSpace -eq 'pixel') { $true } else { $false }",
  "      $cap = [LingxiWinNative]::CaptureAnnotated($mw, $q, $mb, $dg, $hc, $cnx, $cny, $pg)",
  "      $out = @{ ok = $true; width = [int]$cap[0]; height = [int]$cap[1]; quality = [int]$cap[2]; jpegBase64 = $cap[3]; grayBase64 = $cap[4]; foreground = @{ hwnd = [LingxiWinNative]::GetForegroundHwnd(); title = [LingxiWinNative]::GetForegroundTitle() } }",
  "    } elseif ($op -eq 'click' -or $op -eq 'double_click' -or $op -eq 'right_click') {",
  "      $btn = if ($op -eq 'right_click') { 'right' } elseif ($req.button) { [string]$req.button } else { 'left' }",
  "      $cnt = if ($op -eq 'double_click') { 2 } else { 1 }",
  "      [LingxiWinNative]::ClickNorm([double]$req.nx, [double]$req.ny, $btn, $cnt)",
  "      $out = @{ ok = $true; foreground = @{ hwnd = [LingxiWinNative]::GetForegroundHwnd(); title = [LingxiWinNative]::GetForegroundTitle() } }",
  "    } elseif ($op -eq 'scroll') {",
  "      [LingxiWinNative]::ScrollNorm([double]$req.nx, [double]$req.ny, [int]$req.dy)",
  "      $out = @{ ok = $true }",
  "    } elseif ($op -eq 'type') {",
  "      [LingxiWinNative]::TypeUnicodeShiftEnter([string]$req.text)",
  "      $out = @{ ok = $true }",
  "    } elseif ($op -eq 'replace_text') {",
  "      [LingxiWinNative]::PressCombo('ctrl+a')",
  "      Start-Sleep -Milliseconds 50",
  "      [LingxiWinNative]::PressCombo('backspace')",
  "      Start-Sleep -Milliseconds 50",
  "      [LingxiWinNative]::TypeUnicodeShiftEnter([string]$req.text)",
  "      $out = @{ ok = $true }",
  "    } elseif ($op -eq 'press') {",
  "      [LingxiWinNative]::PressCombo([string]$req.combo)",
  "      $out = @{ ok = $true }",
  "    } elseif ($op -eq 'fg_title') {",
  "      $out = @{ ok = $true; title = [LingxiWinNative]::GetForegroundTitle() }",
  "    } elseif ($op -eq 'focus_window') {",
  "      $t = [LingxiWinNative]::FocusByQuery([string]$req.query)",
  "      if ($t.Length -gt 0) { $out = @{ ok = $true; title = $t } } else { $out = @{ ok = $false; error = ('NO_WINDOW_MATCHED: ' + [string]$req.query) } }",
  "    } elseif ($op -eq 'copy_active_url') {",
  "      $u = [LingxiWinNative]::CopyActiveBrowserUrl()",
  "      $ft = [LingxiWinNative]::GetForegroundTitle()",
  "      if ($u.Length -gt 0) { $out = @{ ok = $true; url = $u; title = $ft } } else { $out = @{ ok = $false; error = 'NO_URL_CAPTURED'; title = $ft } }",
  "    } elseif ($op -eq 'visible_browser_url') {",
  "      $info = [LingxiWinNative]::GetVisibleBrowserInfo()",
  "      if ($info[1].Length -gt 0) { $out = @{ ok = $true; title = $info[0]; url = $info[1] } } else { $out = @{ ok = $false; error = 'NO_VISIBLE_BROWSER' } }",
  "    } elseif ($op -eq 'active_chat_context') {",
  "      $pref = if ($req.preferredApp) { [string]$req.preferredApp } else { '' }",
  "      $fgOnly = ($req.foregroundOnly -eq $true)",
  "      $ctx = [LingxiWinNative]::GetActiveChatContext($pref, $fgOnly)",
  "      $cands = if ($ctx[3].Length -gt 0) { @($ctx[3] -split '\\r?\\n' | Where-Object { $_ -ne '' }) } else { @() }",
  "      $wRect = $null; if ($ctx[6].Length -gt 0) { $rp = $ctx[6] -split ','; if ($rp.Count -eq 4) { $wRect = @{ left=[int]$rp[0]; top=[int]$rp[1]; right=[int]$rp[2]; bottom=[int]$rp[3] } } }",
  "      $iRect = $null; if ($ctx[7].Length -gt 0) { $ip = $ctx[7] -split ','; if ($ip.Count -eq 4) { $iRect = @{ left=[int]$ip[0]; top=[int]$ip[1]; right=[int]$ip[2]; bottom=[int]$ip[3] } } }",
  "      $out = @{ ok = ($ctx[0].Length -gt 0); app = $ctx[0]; windowTitle = $ctx[1]; activeChatTitle = $ctx[2]; candidates = $cands; hwnd = [int64]$ctx[4]; processName = $ctx[5]; windowRect = $wRect; inputRect = $iRect }",
  "    } elseif ($op -eq 'atomic_paste_send_chat') {",
  "      $pref = if ($req.preferredApp) { [string]$req.preferredApp } else { '' }",
  "      $exp = if ($req.expectedCanonical) { [string]$req.expectedCanonical } else { '' }",
  "      $msg = if ($null -ne $req.text) { [string]$req.text } else { '' }",
  "      $rx = if ($null -ne $req.fallbackRx) { [double]$req.fallbackRx } else { 0.62 }",
  "      $ry = if ($null -ne $req.fallbackRy) { [double]$req.fallbackRy } else { 0.84 }",
  "      $res = [LingxiWinNative]::AtomicPasteSendChat($pref, $exp, $msg, $rx, $ry)",
  "      $wRect = $null; if ($res[11].Length -gt 0) { $rp = $res[11] -split ','; if ($rp.Count -eq 4) { $wRect = @{ left=[int]$rp[0]; top=[int]$rp[1]; right=[int]$rp[2]; bottom=[int]$rp[3] } } }",
  "      $out = @{ ok = ($res[0] -eq '1'); error = $res[1]; hwnd = [int64]$res[2]; processName = $res[3]; windowTitle = $res[4]; activeChatTitle = $res[5]; anchorSource = $res[6]; usedRx = [double]$res[7]; usedRy = [double]$res[8]; clickX = [int]$res[9]; clickY = [int]$res[10]; windowRect = $wRect; inputNonEmpty = ($res[12] -eq '1'); inputCleared = ($res[13] -eq '1') }",
  "    } elseif ($op -eq 'unlock_dpapi') {",
  "      $k = [LingxiWinNative]::UnlockDpapiFile([string]$req.path)",
  "      if ($k.Length -gt 0) { $out = @{ ok = $true; key = $k } } else { $out = @{ ok = $false; error = 'DPAPI_UNLOCK_FAILED' } }",
  "    } else {",
  "      $out = @{ ok = $false; error = ('UNKNOWN_OP: ' + $op) }",
  "    }",
  "  } catch {",
  "    $msg = ($_.Exception.Message -replace '[\\r\\n]+', ' ')",
  "    $out = @{ ok = $false; error = $msg }",
  "  }",
  "  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 4))",
  "  [Console]::Out.Flush()",
  "}",
].join("\n");

export function computeGrayDiff(prevB64: string | undefined | null, curB64: string | undefined | null): number {
  if (!prevB64 || !curB64) return 1.0;
  const a = Buffer.from(prevB64, "base64");
  const b = Buffer.from(curB64, "base64");
  const len = Math.min(a.length, b.length);
  if (len === 0) return 1.0;
  let sum = 0;
  for (let i = 0; i < len; i += 1) {
    sum += Math.abs(a[i]! - b[i]!);
  }
  return sum / (len * 255);
}

export class PersistentWinNativeWorker {
  private readonly idleTimeoutMs: number;
  private child: ChildProcessWithoutNullStreams | null = null;
  private hostScriptPath: string | null = null;
  private ready = false;
  private stdoutBuf = "";
  private activeReq: PendingReq | null = null;
  private activeTimer: NodeJS.Timeout | null = null;
  private activeAbortCleanup: (() => void) | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private queue: PendingReq[] = [];
  private disposed = false;

  constructor(options?: { idleTimeoutMs?: number }) {
    this.idleTimeoutMs = options?.idleTimeoutMs ?? 90_000;
  }

  private clearIdle(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdle(): void {
    this.clearIdle();
    if (this.idleTimeoutMs <= 0 || !this.child || this.activeReq || this.queue.length > 0) return;
    this.idleTimer = setTimeout(() => {
      this.stopChild();
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return this.child;
    }
    this.ready = false;
    this.stdoutBuf = "";
    const scriptPath = path.join(os.tmpdir(), `lingxi-win-native-${process.pid}-${Date.now()}.ps1`);
    fs.writeFileSync(scriptPath, `\uFEFF${PS_HOST_SCRIPT}`, "utf8");
    this.hostScriptPath = scriptPath;
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
      { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    this.child = child;
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.stdoutBuf += chunk;
      let nl: number;
      while ((nl = this.stdoutBuf.indexOf("\n")) >= 0) {
        const line = this.stdoutBuf.slice(0, nl).replace(/\r$/, "");
        this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
        this.onLine(line);
      }
    });
    child.stderr.on("data", () => {
      // Drain stderr to prevent pipe backpressure.
    });
    child.stdin.on("error", () => {
      // Handled on exit.
    });
    child.on("exit", () => {
      if (this.child === child) {
        this.child = null;
        this.ready = false;
      }
      this.failActive({ ok: false, error: "WORKER_EXITED" });
    });
    return child;
  }

  private onLine(line: string): void {
    if (!line.trim()) return;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!this.ready) {
      if (obj.ready === true) {
        this.ready = true;
        this.pump();
      } else {
        this.failActive({ ok: false, error: String(obj.error ?? "WORKER_INIT_FAILED") });
      }
      return;
    }
    const req = this.activeReq;
    if (!req) return;
    this.finishActive(obj);
  }

  private finishActive(res: Record<string, unknown>): void {
    if (this.activeTimer) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
    if (this.activeAbortCleanup) {
      this.activeAbortCleanup();
      this.activeAbortCleanup = null;
    }
    const req = this.activeReq;
    this.activeReq = null;
    req?.resolve(res);
    this.pump();
  }

  private failActive(res: Record<string, unknown>): void {
    this.finishActive(res);
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      next.resolve(res);
    }
  }

  private pump(): void {
    if (this.activeReq || this.queue.length === 0) {
      this.scheduleIdle();
      return;
    }
    this.clearIdle();
    const child = this.ensureChild();
    if (!this.ready) return;

    const req = this.queue.shift()!;
    if (req.signal?.aborted) {
      req.resolve({ ok: false, error: "ABORTED" });
      this.pump();
      return;
    }
    this.activeReq = req;
    this.activeTimer = setTimeout(() => {
      this.stopChild();
      this.finishActive({ ok: false, error: "WORKER_TIMEOUT" });
    }, req.timeoutMs);
    this.activeTimer.unref?.();

    if (req.signal) {
      const onAbort = () => {
        this.stopChild();
        this.finishActive({ ok: false, error: "ABORTED" });
      };
      req.signal.addEventListener("abort", onAbort, { once: true });
      this.activeAbortCleanup = () => req.signal?.removeEventListener("abort", onAbort);
    }

    try {
      child.stdin.write(`${req.payload}\n`, "utf8");
    } catch {
      this.stopChild();
      this.finishActive({ ok: false, error: "WORKER_WRITE_FAILED" });
    }
  }

  private sendOp(op: Record<string, unknown>, timeoutMs = 10_000, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (this.disposed) return Promise.resolve({ ok: false, error: "WORKER_DISPOSED" });
    if (process.platform !== "win32") return Promise.resolve({ ok: false, error: "WINDOWS_ONLY" });
    if (signal?.aborted) return Promise.resolve({ ok: false, error: "ABORTED" });
    return new Promise((resolve) => {
      this.queue.push({
        payload: JSON.stringify(op),
        timeoutMs,
        ...(signal ? { signal } : {}),
        resolve,
      });
      this.ensureChild();
      if (this.ready) this.pump();
    });
  }

  async capture(options?: WinCaptureOptions): Promise<WinCaptureResult> {
    const res = await this.sendOp(
      {
        op: "capture",
        maxWidth: options?.maxWidth ?? 1280,
        quality: options?.quality ?? 82,
        maxBytes: options?.maxBytes ?? 185_000,
        grid: options?.grid !== false,
        gridSpace: options?.gridSpace ?? "norm1000",
        crosshair: options?.crosshair ?? null,
      },
      options?.timeoutMs ?? 10_000,
      options?.signal,
    );
    return res as unknown as WinCaptureResult;
  }

  async click(nx: number, ny: number, button: "left" | "right" | "middle" = "left", signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "click", nx, ny, button }, 5_000, signal)) as unknown as WinOpResult;
  }

  async doubleClick(nx: number, ny: number, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "double_click", nx, ny }, 5_000, signal)) as unknown as WinOpResult;
  }

  async rightClick(nx: number, ny: number, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "right_click", nx, ny }, 5_000, signal)) as unknown as WinOpResult;
  }

  async scroll(nx: number, ny: number, dy: number, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "scroll", nx, ny, dy }, 5_000, signal)) as unknown as WinOpResult;
  }

  async type(text: string, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "type", text }, 8_000, signal)) as unknown as WinOpResult;
  }

  async replaceText(text: string, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "replace_text", text }, 8_000, signal)) as unknown as WinOpResult;
  }

  async press(combo: string, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "press", combo }, 5_000, signal)) as unknown as WinOpResult;
  }

  async getForegroundTitle(signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "fg_title" }, 3_000, signal)) as unknown as WinOpResult;
  }

  async focusWindow(query: string, signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "focus_window", query }, 6_000, signal)) as unknown as WinOpResult;
  }

  async copyActiveUrl(signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "copy_active_url" }, 6_000, signal)) as unknown as WinOpResult;
  }

  async getVisibleBrowserUrl(signal?: AbortSignal): Promise<WinOpResult> {
    return (await this.sendOp({ op: "visible_browser_url" }, 4_000, signal)) as unknown as WinOpResult;
  }

  async getActiveChatContext(signal?: AbortSignal, preferredApp?: string, foregroundOnly = false): Promise<WinChatContextResult> {
    const res = await this.sendOp(
      { op: "active_chat_context", ...(preferredApp ? { preferredApp } : {}), foregroundOnly },
      8_000,
      signal,
    );
    const cands = Array.isArray(res.candidates)
      ? res.candidates.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [];
    const wr = res.windowRect && typeof res.windowRect === "object" ? (res.windowRect as WinWindowRect) : undefined;
    const ir = res.inputRect && typeof res.inputRect === "object" ? (res.inputRect as WinWindowRect) : undefined;
    return {
      ok: res.ok === true,
      ...(typeof res.app === "string" ? { app: res.app } : {}),
      ...(typeof res.windowTitle === "string" ? { windowTitle: res.windowTitle } : {}),
      ...(typeof res.activeChatTitle === "string" ? { activeChatTitle: res.activeChatTitle } : {}),
      ...(typeof res.hwnd === "number" ? { hwnd: res.hwnd } : {}),
      ...(typeof res.processName === "string" ? { processName: res.processName } : {}),
      ...(wr ? { windowRect: wr } : {}),
      ...(ir ? { inputRect: ir } : {}),
      candidates: cands,
      ...(typeof res.error === "string" ? { error: res.error } : {}),
    };
  }

  async atomicPasteSendChat(params: {
    preferredApp?: string;
    expectedCanonical?: string;
    text: string;
    fallbackRx: number;
    fallbackRy: number;
    signal?: AbortSignal;
  }): Promise<WinAtomicSendResult> {
    const res = await this.sendOp(
      {
        op: "atomic_paste_send_chat",
        ...(params.preferredApp ? { preferredApp: params.preferredApp } : {}),
        ...(params.expectedCanonical ? { expectedCanonical: params.expectedCanonical } : {}),
        text: params.text,
        fallbackRx: params.fallbackRx,
        fallbackRy: params.fallbackRy,
      },
      8_000,
      params.signal,
    );
    const wr = res.windowRect && typeof res.windowRect === "object" ? (res.windowRect as WinWindowRect) : undefined;
    return {
      ok: res.ok === true,
      ...(typeof res.hwnd === "number" ? { hwnd: res.hwnd } : {}),
      ...(typeof res.processName === "string" ? { processName: res.processName } : {}),
      ...(typeof res.windowTitle === "string" ? { windowTitle: res.windowTitle } : {}),
      ...(typeof res.activeChatTitle === "string" ? { activeChatTitle: res.activeChatTitle } : {}),
      ...(res.anchorSource === "uia" || res.anchorSource === "uia_send_anchor" || res.anchorSource === "relative_ratio"
        ? { anchorSource: res.anchorSource }
        : {}),
      ...(typeof res.usedRx === "number" ? { usedRx: res.usedRx } : {}),
      ...(typeof res.usedRy === "number" ? { usedRy: res.usedRy } : {}),
      ...(typeof res.clickX === "number" ? { clickX: res.clickX } : {}),
      ...(typeof res.clickY === "number" ? { clickY: res.clickY } : {}),
      ...(wr ? { windowRect: wr } : {}),
      ...(typeof res.inputNonEmpty === "boolean" ? { inputNonEmpty: res.inputNonEmpty } : {}),
      ...(typeof res.inputCleared === "boolean" ? { inputCleared: res.inputCleared } : {}),
      ...(typeof res.error === "string" && res.error ? { error: res.error } : {}),
    };
  }

  async unlockDpapiFile(dpapiPath: string): Promise<string> {
    const res = await this.sendOp({ op: "unlock_dpapi", path: dpapiPath }, 6_000);
    return res.ok === true && typeof res.key === "string" ? res.key : "";
  }

  stopChild(): void {
    this.clearIdle();
    const child = this.child;
    const scriptPath = this.hostScriptPath;
    this.child = null;
    this.hostScriptPath = null;
    this.ready = false;
    if (scriptPath) {
      setTimeout(() => {
        try {
          fs.rmSync(scriptPath, { force: true });
        } catch {
          // ignore
        }
      }, 400).unref?.();
    }
    if (child && !child.killed && child.exitCode === null) {
      try {
        child.stdin.write("__EXIT__\n");
        child.stdin.end();
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill();
        } catch {
          // ignore
        }
      }, 200).unref?.();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopChild();
    while (this.queue.length > 0) {
      this.queue.shift()!.resolve({ ok: false, error: "WORKER_DISPOSED" });
    }
  }
}

let defaultWorker: PersistentWinNativeWorker | null = null;

export function getDefaultWinNativeWorker(): PersistentWinNativeWorker {
  if (!defaultWorker) {
    defaultWorker = new PersistentWinNativeWorker();
  }
  return defaultWorker;
}

export function disposeDefaultWinNativeWorker(): void {
  if (defaultWorker) {
    defaultWorker.dispose();
    defaultWorker = null;
  }
}
