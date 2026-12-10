'use strict';
// Windows virtual desktops: opens each job's Chrome window on the desktop the app is on, rather
// than the one you are looking at. Windows itself puts every new window on the desktop in view,
// and its documented interface (IVirtualDesktopManager) can tell where a window is, but moves
// only the calling program's own windows. Moving Chrome's window takes Windows' internal
// interface (IVirtualDesktopManagerInternal). That one changes between Windows releases, so it
// is used only when Windows answers to the exact version written here (24H2 and later, the one
// this machine runs); any other answer leaves windows where Windows put them, as before, and
// says so. Nothing is ever hidden, and the window is never given the focus.
//
// One PowerShell process does the work, started on first need and kept running: a command is a
// line in, the answer a line of JSON out, so each costs a few milliseconds rather than a new
// process each time.
const { spawn } = require('node:child_process');

const SOURCE = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class RmDesk {
  [ComImport, Guid("a5cd92ff-29be-454c-8d04-d82879fb3f1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IVirtualDesktopManager {
    [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr hwnd, out int onCurrent);
    [PreserveSig] int GetWindowDesktopId(IntPtr hwnd, out Guid id);
    [PreserveSig] int MoveWindowToDesktop(IntPtr hwnd, ref Guid id);
  }
  [ComImport, Guid("6D5140C1-7436-11CE-8034-00AA006009FA"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IServiceProvider10 {
    [PreserveSig] int QueryService(ref Guid service, ref Guid riid, out IntPtr obj);
  }
  delegate int ViewForHwnd(IntPtr self, IntPtr hwnd, out IntPtr view);
  delegate int FindDesktopFn(IntPtr self, ref Guid id, out IntPtr desktop);
  delegate int MoveViewFn(IntPtr self, IntPtr view, IntPtr desktop);
  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);

  static readonly Guid CLSID_ImmersiveShell = new Guid("C2F03A33-21F5-47FA-B4BB-156362A2F239");
  static readonly Guid CLSID_VirtualDesktopManager = new Guid("aa509086-5ca9-4c25-8f95-589d3c07b48a");
  static readonly Guid SID_VirtualDesktopManagerInternal = new Guid("C5E0CDCA-7B6E-41B2-9FC4-D93975CC467B");
  // Windows 11 24H2 and later. Its layout: MoveViewToDesktop is slot 4, FindDesktop slot 14.
  static readonly Guid IID_ManagerInternal_24H2 = new Guid("53F5CA0B-158F-4124-900C-057158060B27");
  static readonly Guid IID_ApplicationViewCollection = new Guid("1841C6D7-4F9D-42C0-AF41-8747538F10E5");

  static IVirtualDesktopManager manager;
  static IVirtualDesktopManager Manager() {
    if (manager == null) manager = (IVirtualDesktopManager)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_VirtualDesktopManager));
    return manager;
  }
  static T Slot<T>(IntPtr obj, int slot) {
    IntPtr table = Marshal.ReadIntPtr(obj);
    return (T)(object)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(table, slot * IntPtr.Size), typeof(T));
  }
  static string Json(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }

  // Where the app's window is: whether that is the desktop in view, and which desktop it is.
  public static string Status(long app) {
    try {
      int on; Guid id;
      if (Manager().IsWindowOnCurrentVirtualDesktop(new IntPtr(app), out on) != 0) return "{\"known\":false}";
      if (Manager().GetWindowDesktopId(new IntPtr(app), out id) != 0 || id == Guid.Empty) return "{\"known\":false}";
      return "{\"known\":true,\"inView\":" + (on != 0 ? "true" : "false") + ",\"desktop\":" + Json(id.ToString()) + "}";
    } catch (Exception e) { return "{\"known\":false,\"error\":" + Json(e.Message) + "}"; }
  }
  static IntPtr FindWindowTitled(string marker) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd, l) => {
      if (!IsWindowVisible(hwnd)) return true;
      var cls = new StringBuilder(64); GetClassName(hwnd, cls, 64);
      if (cls.ToString() != "Chrome_WidgetWin_1") return true;
      var text = new StringBuilder(512); GetWindowText(hwnd, text, 512);
      if (text.ToString().Contains(marker)) { found = hwnd; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  delegate int CountFn(IntPtr self, out int count);
  delegate int CurrentFn(IntPtr self, out IntPtr desktop);
  // Read-only check that Windows' internal interface has the layout written here: the desktop
  // count, and the desktop in view found both directly and by its id must be the same object.
  public static string Probe(long app) {
    IntPtr internalMgr = IntPtr.Zero, current = IntPtr.Zero, found = IntPtr.Zero, a = IntPtr.Zero, b = IntPtr.Zero;
    try {
      var provider = (IServiceProvider10)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ImmersiveShell));
      Guid sid = SID_VirtualDesktopManagerInternal, iid = IID_ManagerInternal_24H2;
      if (provider.QueryService(ref sid, ref iid, out internalMgr) != 0 || internalMgr == IntPtr.Zero) return "{\"supported\":false}";
      int count; if (Slot<CountFn>(internalMgr, 3)(internalMgr, out count) != 0) return "{\"supported\":false,\"step\":\"count\"}";
      if (Slot<CurrentFn>(internalMgr, 6)(internalMgr, out current) != 0) return "{\"supported\":false,\"step\":\"current\"}";
      Guid id; int on;
      Manager().IsWindowOnCurrentVirtualDesktop(new IntPtr(app), out on);
      if (on == 0 || Manager().GetWindowDesktopId(new IntPtr(app), out id) != 0) return "{\"supported\":true,\"count\":" + count + ",\"checked\":false}";
      if (Slot<FindDesktopFn>(internalMgr, 14)(internalMgr, ref id, out found) != 0) return "{\"supported\":false,\"step\":\"find\"}";
      Guid unk = new Guid("00000000-0000-0000-C000-000000000046");
      Marshal.QueryInterface(current, ref unk, out a); Marshal.QueryInterface(found, ref unk, out b);
      return "{\"supported\":true,\"count\":" + count + ",\"checked\":true,\"same\":" + (a == b ? "true" : "false") + "}";
    } catch (Exception e) { return "{\"supported\":false,\"error\":" + Json(e.Message) + "}"; }
    finally { foreach (var p in new[] { a, b, found, current, internalMgr }) if (p != IntPtr.Zero) Marshal.Release(p); }
  }
  // Moves the Chrome window whose title holds the marker to the app's desktop.
  public static string Place(long app, string marker) {
    IntPtr hwnd = IntPtr.Zero;
    for (int i = 0; i < 30 && hwnd == IntPtr.Zero; i++) { hwnd = FindWindowTitled(marker); if (hwnd == IntPtr.Zero) System.Threading.Thread.Sleep(100); }
    if (hwnd == IntPtr.Zero) return "{\"moved\":false,\"reason\":\"the new Chrome window was not found\"}";
    IntPtr shell = IntPtr.Zero, internalMgr = IntPtr.Zero, views = IntPtr.Zero, view = IntPtr.Zero, desktop = IntPtr.Zero;
    try {
      Guid target, current;
      if (Manager().GetWindowDesktopId(new IntPtr(app), out target) != 0 || target == Guid.Empty) return "{\"moved\":false,\"reason\":\"the app's desktop is not known\"}";
      if (Manager().GetWindowDesktopId(hwnd, out current) == 0 && current == target) return "{\"moved\":false,\"already\":true}";
      var provider = (IServiceProvider10)Activator.CreateInstance(Type.GetTypeFromCLSID(CLSID_ImmersiveShell));
      Guid sid = SID_VirtualDesktopManagerInternal, iid = IID_ManagerInternal_24H2;
      if (provider.QueryService(ref sid, ref iid, out internalMgr) != 0 || internalMgr == IntPtr.Zero) return "{\"moved\":false,\"unsupported\":true,\"reason\":\"this version of Windows does not offer the desktop move this app knows\"}";
      Guid vsid = IID_ApplicationViewCollection, viid = IID_ApplicationViewCollection;
      if (provider.QueryService(ref vsid, ref viid, out views) != 0 || views == IntPtr.Zero) return "{\"moved\":false,\"unsupported\":true,\"reason\":\"Windows did not give the window list\"}";
      if (Slot<ViewForHwnd>(views, 6)(views, hwnd, out view) != 0 || view == IntPtr.Zero) return "{\"moved\":false,\"reason\":\"Windows does not list the Chrome window yet\"}";
      if (Slot<FindDesktopFn>(internalMgr, 14)(internalMgr, ref target, out desktop) != 0 || desktop == IntPtr.Zero) return "{\"moved\":false,\"reason\":\"the app's desktop was not found\"}";
      int hr = Slot<MoveViewFn>(internalMgr, 4)(internalMgr, view, desktop);
      if (hr != 0) return "{\"moved\":false,\"reason\":\"Windows refused the move (0x" + hr.ToString("X8") + ")\"}";
      Guid after;
      bool there = Manager().GetWindowDesktopId(hwnd, out after) == 0 && after == target;
      return there ? "{\"moved\":true}" : "{\"moved\":false,\"reason\":\"the window did not arrive on the app's desktop\"}";
    } catch (Exception e) {
      return "{\"moved\":false,\"reason\":" + Json(e.Message) + "}";
    } finally {
      foreach (var p in new[] { desktop, view, views, internalMgr }) if (p != IntPtr.Zero) Marshal.Release(p);
    }
  }
}
`;

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${SOURCE}
'@
[Console]::Out.WriteLine('{"ready":true}')
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  try {
    $parts = $line.Split(' ')
    if ($parts[1] -eq 'status') { $out = [RmDesk]::Status([long]$parts[2]) }
    elseif ($parts[1] -eq 'probe') { $out = [RmDesk]::Probe([long]$parts[2]) }
    elseif ($parts[1] -eq 'place') { $out = [RmDesk]::Place([long]$parts[2], $parts[3]) }
    else { $out = '{"error":"unknown command"}' }
  } catch { $out = '{"error":"' + ($_.Exception.Message -replace '["\\\\]', '') + '"}' }
  [Console]::Out.WriteLine($parts[0] + ' ' + $out)
}
`;

function createDesktops({log = () => {}} = {}) {
  let child = null, ready = null, buffer = '', next = 1, broken = '';
  const waiting = new Map();
  function start() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      if (process.platform !== 'win32') {reject(new Error('virtual desktops are a Windows feature'));return;}
      const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']});
      const timer = setTimeout(() => reject(new Error('the desktop helper did not start')), 20000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        buffer += chunk;
        let at;
        while ((at = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, at).trim();buffer = buffer.slice(at + 1);
          if (!line) continue;
          if (line === '{"ready":true}') {clearTimeout(timer);resolve();continue;}
          const space = line.indexOf(' ');
          const done = waiting.get(line.slice(0, space));
          if (!done) continue;
          waiting.delete(line.slice(0, space));
          try {done.resolve(JSON.parse(line.slice(space + 1)));} catch (_) {done.resolve({error: 'unreadable answer'});}
        }
      });
      child.stderr.on('data', chunk => log(`desktop helper: ${String(chunk).trim().slice(0, 300)}`));
      const fail = reason => {
        clearTimeout(timer);
        broken = reason;
        for (const done of waiting.values()) done.resolve({error: reason});
        waiting.clear();child = null;ready = null;
        reject(new Error(reason));
      };
      child.on('error', error => fail(error.message));
      child.on('exit', code => fail(`the desktop helper stopped (${code})`));
    });
    ready.catch(() => {});
    return ready;
  }
  async function send(command, timeoutMs = 8000) {
    await start();
    const id = String(next++);
    return new Promise(resolve => {
      const timer = setTimeout(() => {waiting.delete(id);resolve({error: 'the desktop helper did not answer'});}, timeoutMs);
      waiting.set(id, {resolve: value => {clearTimeout(timer);resolve(value);}});
      child.stdin.write(`${id} ${command}\n`);
    });
  }
  const handle = win => {
    try {const buffer = win.getNativeWindowHandle();return String(buffer.length >= 8 ? buffer.readBigUInt64LE(0) : buffer.readUInt32LE(0));} catch (_) {return '';}
  };
  // Whether the app sits on a desktop other than the one in view: then job windows are moved.
  async function status(win) {
    const hwnd = win && !win.isDestroyed() ? handle(win) : '';
    if (!hwnd) return {known: false};
    try {return await send(`status ${hwnd}`);} catch (error) {return {known: false, error: error.message};}
  }
  async function place(win, marker) {
    if (!/^RM-[\w-]{6,64}$/.test(String(marker || ''))) return {moved: false, reason: 'no window marker'};
    const hwnd = win && !win.isDestroyed() ? handle(win) : '';
    if (!hwnd) return {moved: false, reason: 'the app has no window'};
    try {return await send(`place ${hwnd} ${marker}`, 10000);} catch (error) {return {moved: false, reason: error.message};}
  }
  // Read-only: whether the internal interface matches (see Probe).
  async function probe(win) {
    const hwnd = win && !win.isDestroyed() ? handle(win) : '';
    if (!hwnd) return {supported: false};
    try {return await send(`probe ${hwnd}`);} catch (error) {return {supported: false, error: error.message};}
  }
  function stop() {if (child) {try {child.stdin.end();child.kill();} catch (_) { /* gone */ }}child = null;ready = null;}
  return {status, place, probe, stop, warm: () => start().catch(() => {}), get broken() {return broken;}};
}

module.exports = {createDesktops};
