# Hides, shows and closes the Chrome windows Resume Manager opens for its jobs.
#
# Windows gives a new window to whichever virtual desktop is active, and no program may move
# another program's window between desktops. Hiding one is allowed, documented and stable, so a
# job's window is taken off the screen, the taskbar and Alt+Tab entirely while the board works in
# it, and put back when you ask to see it.
#
#   -Action list            every window this app hid that is still there
#   -Action hide  -Marker   hide the window whose title carries this marker
#   -Action show  -Handle   put a window back (and bring it to the front)
#   -Action close -Handle   ask a window to close, as closing it yourself would
#
# Prints JSON. Nothing here touches a window that is not Chrome's.
param(
  [Parameter(Mandatory = $true)][ValidateSet('list', 'hide', 'show', 'close')][string]$Action,
  [string]$Marker = '',
  [long]$Handle = 0,
  # Checks of this app's own: with it, any window may be acted on, so the Win32 calls here can be
  # exercised against a window of the checker's own making rather than one of yours.
  [switch]$AnyWindow
)

$ErrorActionPreference = 'Stop'

Add-Type @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class ResumeApplyWindows {
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr value);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern IntPtr PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder text, int count);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  delegate bool EnumProc(IntPtr window, IntPtr value);

  public const int Hide = 0, ShowNormal = 1, Restore = 9, Minimize = 6;
  public const uint Close = 0x0010;

  public static string TitleOf(IntPtr window) {
    StringBuilder text = new StringBuilder(1024);
    GetWindowTextW(window, text, text.Capacity);
    return text.ToString();
  }
  // Only Chrome's own top-level windows: its browser windows all carry this class.
  public static bool IsChromeWindow(IntPtr window) {
    StringBuilder name = new StringBuilder(256);
    GetClassNameW(window, name, name.Capacity);
    return name.ToString().StartsWith("Chrome_WidgetWin");
  }
  public static uint ProcessOf(IntPtr window) {
    uint processId;
    GetWindowThreadProcessId(window, out processId);
    return processId;
  }
  // Every top-level window, shown or hidden: a hidden one is exactly what we look for.
  public static List<IntPtr> All() {
    List<IntPtr> found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr window, IntPtr value) {found.Add(window);return true;}, IntPtr.Zero);
    return found;
  }
  public static bool Visible(IntPtr window) {return IsWindowVisible(window);}
}
'@

# Every Chromium program uses the same window class - this app, VS Code, Slack - so the window
# must also belong to a chrome.exe process before anything here touches it.
$script:chromeProcesses = @{}
function Is-ChromeProcess([long]$processId) {
  if ($script:chromeProcesses.ContainsKey($processId)) {return $script:chromeProcesses[$processId]}
  $isChrome = $false
  try {$isChrome = (Get-Process -Id $processId -ErrorAction Stop).ProcessName -eq 'chrome'} catch {$isChrome = $false}
  $script:chromeProcesses[$processId] = $isChrome
  return $isChrome
}
function Is-ChromeWindow([IntPtr]$window) {
  if ($AnyWindow) {return $true}
  if (-not [ResumeApplyWindows]::IsChromeWindow($window)) {return $false}
  return Is-ChromeProcess ([long][ResumeApplyWindows]::ProcessOf($window))
}

function Window-Record([IntPtr]$window) {
  [pscustomobject]@{
    handle  = [long]$window
    title   = [ResumeApplyWindows]::TitleOf($window)
    visible = [ResumeApplyWindows]::Visible($window)
    process = [long][ResumeApplyWindows]::ProcessOf($window)
  }
}

try {
  switch ($Action) {
    'list' {
      $windows = @()
      foreach ($window in [ResumeApplyWindows]::All()) {
        if (-not (Is-ChromeWindow $window)) {continue}
        $title = [ResumeApplyWindows]::TitleOf($window)
        if ($Marker -and $title -notlike "*$Marker*") {continue}
        $windows += Window-Record $window
      }
      @{ok = $true; windows = @($windows)} | ConvertTo-Json -Depth 4 -Compress
    }
    'hide' {
      if (-not $Marker) {throw 'A marker is needed to find the window.'}
      $target = $null
      foreach ($window in [ResumeApplyWindows]::All()) {
        if (-not (Is-ChromeWindow $window)) {continue}
        if (-not [ResumeApplyWindows]::Visible($window)) {continue}
        if ([ResumeApplyWindows]::TitleOf($window) -like "*$Marker*") {$target = $window; break}
      }
      if (-not $target) {@{ok = $false; error = 'No window of this job was found to hide.'} | ConvertTo-Json -Compress; break}
      [void][ResumeApplyWindows]::ShowWindow($target, [ResumeApplyWindows]::Hide)
      @{ok = $true; window = (Window-Record $target)} | ConvertTo-Json -Depth 4 -Compress
    }
    'show' {
      $window = [IntPtr]$Handle
      if (-not [ResumeApplyWindows]::IsWindow($window)) {@{ok = $false; error = 'That window is gone.'} | ConvertTo-Json -Compress; break}
      if (-not (Is-ChromeWindow $window)) {@{ok = $false; error = 'That window is not one of Chrome.'} | ConvertTo-Json -Compress; break}
      [void][ResumeApplyWindows]::ShowWindow($window, [ResumeApplyWindows]::Restore)
      [void][ResumeApplyWindows]::SetForegroundWindow($window)
      @{ok = $true; window = (Window-Record $window)} | ConvertTo-Json -Depth 4 -Compress
    }
    'close' {
      $window = [IntPtr]$Handle
      if (-not [ResumeApplyWindows]::IsWindow($window)) {@{ok = $true; closed = $false} | ConvertTo-Json -Compress; break}
      if (-not (Is-ChromeWindow $window)) {@{ok = $false; error = 'That window is not one of Chrome.'} | ConvertTo-Json -Compress; break}
      # Shown first, so Chrome closes it the way it closes a window you close yourself.
      [void][ResumeApplyWindows]::ShowWindow($window, [ResumeApplyWindows]::ShowNormal)
      [void][ResumeApplyWindows]::PostMessage($window, [ResumeApplyWindows]::Close, [IntPtr]::Zero, [IntPtr]::Zero)
      @{ok = $true; closed = $true} | ConvertTo-Json -Compress
    }
  }
} catch {
  @{ok = $false; error = $_.Exception.Message} | ConvertTo-Json -Compress
}
