# Reads and presses the parts of a window, for use-apps.js. It uses UI Automation: the list of buttons and text fields
# that Windows itself keeps for screen readers. It never moves the mouse, never presses keys on the keyboard and never
# takes pictures of the screen.
# One question in JSON on each line of the input, one answer in JSON on each line of the output. It ends with its input.
# What is allowed is decided in use-apps.js. This file only knows how. The only programs it can start are in $apps.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Win {
  public struct Rect { public int Left, Top, Right, Bottom; }
  public struct Point { public int X, Y; }
  delegate bool Each(IntPtr window, IntPtr extra);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr extra);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr extra);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point at);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, string text, uint flags, uint wait, out IntPtr result);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out Rect value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int what, out int value, int size);
  public static void RealPixels() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch { } }
  public static IntPtr[] All() { var list = new List<IntPtr>(); EnumWindows((w, x) => { if (IsWindowVisible(w) && !Cloaked(w)) list.Add(w); return true; }, IntPtr.Zero); return list.ToArray(); }
  public static uint[] ProcessesIn(IntPtr window) { var list = new List<uint>(); EnumChildWindows(window, (w, x) => { uint p; GetWindowThreadProcessId(w, out p); if (!list.Contains(p)) list.Add(p); return true; }, IntPtr.Zero); return list.ToArray(); }
  public static bool Cloaked(IntPtr window) { int value; return DwmGetWindowAttribute(window, 14, out value, 4) == 0 && value != 0; }
  public static string Class(IntPtr window) { var text = new StringBuilder(256); GetClassName(window, text, 256); return text.ToString(); }
  public static string Title(IntPtr window) { var text = new StringBuilder(512); GetWindowText(window, text, 512); return text.ToString(); }
  public static Rect Box(IntPtr window) { Rect box; DwmGetWindowAttribute(window, 9, out box, 16); return box; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr size, StringBuilder text, uint flags, uint wait, out IntPtr result);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static string GetText(IntPtr window) { var text = new StringBuilder(4096); IntPtr result; SendMessageTimeout(window, 0x000D, new IntPtr(4096), text, 2, 5000, out result); return text.ToString(); }
  public static void Click(IntPtr window) { PostMessage(window, 0x00F5, IntPtr.Zero, IntPtr.Zero); } // does not wait, because a question may come up
  public static bool SetText(IntPtr window, string text) { IntPtr result; return SendMessageTimeout(window, 0x000C, IntPtr.Zero, text, 2, 5000, out result) != IntPtr.Zero; }
  // Adds text at the end of a text field, or puts it in the place of everything. These are messages to the field itself, so
  // its window does not come in front, as it does when UI Automation fills a field.
  public static bool Write(IntPtr field, string text, bool replace) {
    IntPtr result;
    var end = new IntPtr(int.MaxValue);
    if (SendMessageTimeout(field, 0x00B1, replace ? IntPtr.Zero : end, replace ? new IntPtr(-1) : end, 2, 5000, out result) == IntPtr.Zero) return false; // select
    if (SendMessageTimeout(field, 0x00C2, new IntPtr(1), text, 2, 5000, out result) == IntPtr.Zero) return false; // put it there, with undo
    SendMessageTimeout(field, 0x0115, new IntPtr(7), IntPtr.Zero, 2, 1000, out result); // keep the end in sight
    return true;
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint wait, out IntPtr result);
  // Is most of the window in sight? Five points of it are looked at.
  public static bool InSight(IntPtr window) {
    var b = Box(window); int seen = 0, w = b.Right - b.Left, h = b.Bottom - b.Top;
    foreach (var at in new[] { new[] { .5, .5 }, new[] { .2, .2 }, new[] { .8, .2 }, new[] { .2, .8 }, new[] { .8, .8 } }) {
      var hit = WindowFromPoint(new Point { X = b.Left + (int)(w * at[0]), Y = b.Top + (int)(h * at[1]) });
      if (hit != IntPtr.Zero && GetAncestor(hit, 3) == window) seen++;
    }
    return seen >= 3;
  }
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point at);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint one, uint other, bool on);
  [DllImport("user32.dll")] static extern bool IsGUIThread(bool make);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  public static bool InFront(IntPtr window) { var front = GetForegroundWindow(); return front != IntPtr.Zero && GetAncestor(front, 3) == window; }
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint which);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int what);
  // Nothing covers a part of it, except windows that are always on top, such as the taskbar.
  public static bool OnTop(IntPtr window) {
    var over = window;
    var a = Box(window);
    for (int i = 0; i < 1000; i++) {
      over = GetWindow(over, 3);
      if (over == IntPtr.Zero || (GetWindowLong(over, -20) & 8) != 0) return true;
      if (!IsWindowVisible(over) || IsIconic(over) || Cloaked(over)) continue;
      var b = Box(over);
      if (b.Left < a.Right && b.Right > a.Left && b.Top < a.Bottom && b.Bottom > a.Top) return false;
    }
    return false;
  }
  public static bool UnderMouse(IntPtr window) { Point at; if (!GetCursorPos(out at)) return false; var hit = WindowFromPoint(at); return hit != IntPtr.Zero && GetAncestor(hit, 3) == window; }

  // Keeps the app behind the work of the user. Windows brings an app in front when it opens, or when it opens a window of
  // its own. While a step runs, and a moment after it, the window the user was in gets the focus back at once.
  static readonly object door = new object();
  static string[] names = new string[0];
  static IntPtr home;
  static long until;
  const int Settle = 150; // how long a Store app needs after it is in its frame, while it opens
  static volatile bool opening;
  static bool running;
  public static volatile bool Stuck; // Windows did not let us give the focus back
  static long Tick() { return Stopwatch.GetTimestamp() * 1000 / Stopwatch.Frequency; }
  static bool Named(uint id) { try { using (var p = Process.GetProcessById((int)id)) return Array.IndexOf(names, p.ProcessName) >= 0; } catch { return false; } }
  static bool OfApp(IntPtr window) {
    uint id; GetWindowThreadProcessId(window, out id);
    if (Named(id)) return true;
    if (Class(window) == "ApplicationFrameWindow") foreach (var p in ProcessesIn(window)) if (Named(p)) return true;
    return false;
  }
  static bool Pressed(params int[] keys) { bool any = false; foreach (var key in keys) if ((GetAsyncKeyState(key) & 0x8001) != 0) any = true; return any; }
  // Did the user go to this window? With Alt, Tab or the Windows key, or with a click on it or on the taskbar.
  static bool ByUser(IntPtr window, bool keys, bool mouse) {
    if (keys) return true;
    Point at;
    if (!mouse || !GetCursorPos(out at)) return false;
    var hit = GetAncestor(WindowFromPoint(at), 3);
    return hit == GetAncestor(window, 3) || Class(hit).StartsWith("Shell_");
  }
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int how);
  [DllImport("user32.dll")] static extern uint SendInput(uint count, byte[] inputs, int size);
  static void GiveBack(IntPtr front, bool harder) {
    // Windows only lets a program set the focus that had the last input. This one is empty: no movement and no button.
    SendInput(1, new byte[40], IntPtr.Size == 8 ? 40 : 28);
    var app = GetAncestor(front, 3);
    uint id, mine = GetCurrentThreadId(), one = GetWindowThreadProcessId(front, out id), two = GetWindowThreadProcessId(home, out id);
    bool first = one != mine && AttachThreadInput(mine, one, true), second = two != mine && two != one && AttachThreadInput(mine, two, true);
    try { SetForegroundWindow(home); } finally { if (first) AttachThreadInput(mine, one, false); if (second) AttachThreadInput(mine, two, false); }
    // Windows still refuses. An app that goes down for a moment always lets go of the focus. It comes back without it.
    if (harder && GetForegroundWindow() != home) { ShowWindowAsync(app, 7); Thread.Sleep(40); SetForegroundWindow(home); ShowWindowAsync(app, 4); }
    SetWindowPos(app, home, 0, 0, 0, 0, 0x4013); // behind it, with the same size and place, without making it active
  }
  // The user asked for this app in Lufas and is still looking at Lufas: then the app may come in front, once.
  public static bool BringUp(IntPtr window, uint lufas) {
    lock (door) until = 0;
    for (int i = 0; i < 50; i++) { lock (door) if (!running) break; Thread.Sleep(10); }
    uint id, mine = GetCurrentThreadId();
    var front = GetForegroundWindow();
    if (GetAncestor(front, 3) == window) return true;
    uint one = GetWindowThreadProcessId(front, out id);
    if (front == IntPtr.Zero || id != lufas) return false;
    if (IsIconic(window)) ShowWindowAsync(window, 9);
    SendInput(1, new byte[40], IntPtr.Size == 8 ? 40 : 28); // see GiveBack
    bool joined = one != mine && AttachThreadInput(mine, one, true);
    try { SetForegroundWindow(window); } finally { if (joined) AttachThreadInput(mine, one, false); }
    return GetAncestor(GetForegroundWindow(), 3) == window;
  }
  public static void StayBehind(string process, int ms, bool opens = false) {
    opening = opens;
    lock (door) {
      until = Tick() + ms;
      if (Array.IndexOf(names, process) < 0) { var more = new List<string>(names); more.Add(process); names = more.ToArray(); }
      if (running) return;
      home = GetForegroundWindow();
      Stuck = false;
      if (home == IntPtr.Zero || OfApp(home)) return; // the user is looking at the app, so there is nothing to keep free
      running = true;
    }
    Pressed(1, 2, 4, 0x09, 0x12, 0x5B, 0x5C); // forgets what was pressed before
    var thread = new Thread(() => {
      RealPixels();
      IsGUIThread(true);
      long taken = 0, tried = 0, keys = -10000, mouse = -10000, since = 0;
      var was = IntPtr.Zero;
      while (true) {
        lock (door) { if (Tick() > until) { running = false; return; } }
        if (Pressed(0x09, 0x12, 0x5B, 0x5C)) keys = Tick();
        if (Pressed(1, 2, 4)) mouse = Tick();
        var front = GetForegroundWindow();
        if (front != was) { was = front; since = Tick(); }
        if (front == home || front == IntPtr.Zero) { taken = 0; Stuck = false; }
        else if (ByUser(front, Tick() - keys < 800, Tick() - mouse < 800)) {
          if (OfApp(front)) { lock (door) { running = false; until = 0; return; } } // the user wants to see the app
          home = front;
        }
        // A Store app that just opened is an empty frame first. Windows cancels the opening when that loses the focus, so wait for the app in it.
        else if (Class(front) == "ApplicationFrameWindow" && !OfApp(front)) { if (Tick() - since > 3000) home = front; }
        else if (OfApp(front) || !IsWindow(home)) {
          if (taken == 0) taken = Tick(); else if (Tick() - taken > 600 + Settle) Stuck = true;
          if (!IsWindow(home)) home = front;
          else if (Tick() - taken >= (opening && Class(front) == "ApplicationFrameWindow" ? Settle : 0)) {
            bool harder = Tick() - taken > 150 + Settle && Tick() - tried > 400;
            if (harder) tried = Tick();
            GiveBack(front, harder);
          }
        }
        else if (Tick() - since > 800) home = front; // something else came up and stayed
        Thread.Sleep(10);
      }
    });
    thread.IsBackground = true;
    thread.Start();
  }
}
'@
[Win]::RealPixels()

$A = [System.Windows.Automation.AutomationElement]
$apps = @{
  notepad = @{ start = 'notepad.exe'; process = 'Notepad' }
  calculator = @{ start = 'calc.exe'; process = 'CalculatorApp' }
}
$kinds = @{ Button = 'button'; SplitButton = 'button'; MenuItem = 'menu'; TabItem = 'tab'; CheckBox = 'checkbox'; RadioButton = 'choice'; ComboBox = 'list'; ListItem = 'item'; Edit = 'field'; Document = 'field'; Text = 'text'; Hyperlink = 'link' }
$inDialog = 'button', 'checkbox', 'choice', 'list', 'field', 'text', 'link' # not the names of all files in a Save window
$old = @{ Edit = 'field'; Button = 'button' }
$ofFile = '1001', '1148', 'FileTypeComboBox', '1', '2' # in a Save or Open window: the name, the type and the buttons
$seen = @() # the parts that the last answer listed
$tab = $null # the tab that was in front then

function Find-AppWindows($app) {
  $ids = @(Get-Process -Name $apps[$app].process -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
  if (-not $ids.Count) { return }
  foreach ($w in [Win]::All()) {
    if ([Win]::GetAncestor($w, 3) -ne $w -or -not [Win]::Title($w)) { continue }
    $id = [uint32]0
    [void][Win]::GetWindowThreadProcessId($w, [ref]$id)
    # A Store app such as Calculator lives in a frame that belongs to Windows.
    if ($ids -contains $id) { $w } elseif ([Win]::Class($w) -eq 'ApplicationFrameWindow') { foreach ($p in [Win]::ProcessesIn($w)) { if ($ids -contains $p) { $w; break } } }
  }
}

function Open-App($app) {
  $before = @(Find-AppWindows $app | ForEach-Object { $_.ToInt64() })
  [Win]::StayBehind($apps[$app].process, 20000, $true)
  Start-Process $apps[$app].start
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    $now = @(Find-AppWindows $app | ForEach-Object { $_.ToInt64() })
    $fresh = @($now | Where-Object { $before -notcontains $_ })
    if ($fresh.Count) { Start-Sleep -Milliseconds 700; return @{ window = $fresh[0]; existing = $false } }
    # It opened in a window that was there already.
    if ($i -ge 16 -and $now.Count) {
      $front = [Win]::GetForegroundWindow().ToInt64()
      return @{ window = $(if ($now -contains $front) { $front } else { $now[0] }); existing = $true }
    }
  }
  throw 'The app did not open.'
}

function Get-Handle($element) { if ($element.Current.ControlType -eq [System.Windows.Automation.ControlType]::Pane) { return [IntPtr]$element.Current.NativeWindowHandle }; return [IntPtr]::Zero }

function Get-Text($element, [int]$most = 200000) {
  $pattern = $null
  $handle = Get-Handle $element
  if ($handle -ne [IntPtr]::Zero) { return [Win]::GetText($handle) }
  if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { return [string]$pattern.Current.Value }
  if ($element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) { return [string]$pattern.DocumentRange.GetText($most) }
  return ''
}

# The parts of the window that can be read or used. While a question of the app is open, such as Save as, only that.
function Read-Window([IntPtr]$window) {
  if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }
  $own = @([Win]::All() | Where-Object { $_ -ne $window -and [Win]::GetAncestor($_, 3) -eq $window })
  $dialog = @($own | Where-Object { [Win]::Class($_) -eq '#32770' })[0]
  $roots = if ($dialog) { @($dialog) } else { @($window) + $own }
  $request = New-Object System.Windows.Automation.CacheRequest
  foreach ($property in $A::NameProperty, $A::ControlTypeProperty, $A::AutomationIdProperty, $A::IsEnabledProperty, $A::IsOffscreenProperty, $A::IsPasswordProperty, $A::ClassNameProperty) { $request.Add($property) }
  # A Save or Open window also lists the files in a folder of the user. Those are private, and there can be very many.
  $file = $false
  if ($dialog) { foreach ($id in '1001', '1148') { if ($A::FromHandle($dialog).FindFirst([System.Windows.Automation.TreeScope]::Subtree, (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, $id)))) { $file = $true } } }
  $script:seen = @()
  $script:tab = $null
  $found = @{}
  $parts = New-Object System.Collections.ArrayList
  $active = $request.Activate()
  try {
    foreach ($root in $roots) {
      try { $all = $A::FromHandle($root).FindAll([System.Windows.Automation.TreeScope]::Subtree, [System.Windows.Automation.Automation]::ControlViewCondition) } catch { continue }
      foreach ($element in $all) {
        $info = $element.Cached
        $kind = $kinds[$info.ControlType.ProgrammaticName -replace '^ControlType\.', '']
        # The old kind of parts, in a Save window for example, come as a pane. Their class says what they are.
        if ($info.ControlType -eq [System.Windows.Automation.ControlType]::Pane) { $kind = $old[$info.ClassName] }
        if (-not $kind -or $info.IsOffscreen -or ($dialog -and $inDialog -notcontains $kind) -or ($file -and $ofFile -notcontains $info.AutomationId)) { continue }
        $name = ([string]$info.Name).Trim()
        if (-not $name -and $kind -ne 'field') { if ($kind -eq 'text' -or -not $info.AutomationId) { continue }; $name = $info.AutomationId }
        try { $key = ($element.GetRuntimeId() -join '.') } catch { continue } # gone in the meantime
        if ($found[$key]) { continue }
        $found[$key] = $true
        $part = @{ ref = $script:seen.Count + 1; kind = $kind; name = $name; id = [string]$info.AutomationId; enabled = [bool]$info.IsEnabled; password = [bool]$info.IsPassword; long = $info.ControlType -eq [System.Windows.Automation.ControlType]::Document }
        if ($kind -eq 'field' -and -not $part.password) { try { $part.text = Get-Text $element } catch { $part.text = '' } }
        if ($kind -eq 'checkbox') { $state = $null; if ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$state)) { $part.on = $state.Current.ToggleState -eq 'On' } }
        if ($kind -eq 'tab') {
          $state = $null
          $part.key = $key
          $part.on = $element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$state) -and $state.Current.IsSelected
          if ($part.on) { $script:tab = $element }
        }
        $script:seen += $element
        [void]$parts.Add($part)
        if ($parts.Count -ge 150) { break }
      }
    }
  } finally { $active.Dispose() }
  return @{ title = [Win]::Title($window); dialog = $(if ($dialog) { [Win]::Title($dialog) } else { $null }); parts = $parts }
}

function Get-Part([int]$ref) {
  # The user went to another tab since the window was read. Nothing may happen there.
  if ($script:tab -and -not $script:tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { throw 'CHANGED' }
  if ($ref -lt 1 -or $ref -gt $script:seen.Count) { throw 'GONE' }
  return $script:seen[$ref - 1]
}

function Use-Part([int]$ref) {
  $element = Get-Part $ref
  if (-not $element.Current.IsEnabled) { throw 'OFF' }
  $p = $null
  $handle = Get-Handle $element
  if ($handle -ne [IntPtr]::Zero) { [Win]::Click($handle); return }
  $isMenu = $element.Current.ControlType -eq [System.Windows.Automation.ControlType]::MenuItem
  if ($isMenu -and $element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p) -and $p.Current.ExpandCollapseState -ne 'LeafNode') {
    if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse(); Start-Sleep -Milliseconds 200 }
    $p.Expand()
    return 'menu'
  }
  elseif ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke() }
  elseif ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle() }
  elseif ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select() }
  elseif ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$p)) { if ($p.Current.ExpandCollapseState -eq 'Expanded') { $p.Collapse() } else { $p.Expand() } }
  else { throw 'NOPRESS' }
}

# was: what the field held when it was read. If the user typed in it since then, their words must not get lost.
function Set-PartText([int]$ref, [string]$text, [string]$was) {
  $element = Get-Part $ref
  if ($element.Current.IsPassword) { throw 'PASSWORD' }
  if ((Get-Text $element) -cne $was) { throw 'CHANGED' }
  $text = $text -replace "`r`n|`r|`n", "`r`n"
  $p = $null
  $done = $false
  if ($element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$p) -and -not $p.Current.IsReadOnly) { try { $p.SetValue($text); $done = $true } catch {} }
  # Some text fields can be read in that way but not filled. They take the text as a message.
  if (-not $done -and $element.Current.NativeWindowHandle) { $done = [Win]::SetText([IntPtr]$element.Current.NativeWindowHandle, $text) }
  if (-not $done) { throw 'NOTYPE' }
  Start-Sleep -Milliseconds 150
  return @{ text = Get-Text $element }
}

function Get-Same([string]$text) { return $text -replace "`r`n|`r", "`n" }

# One piece of a longer text, so the user can see it being written. was: all that must be in the field now. When the user
# changed it, or has another tab in front, nothing is written.
function Add-PartText([int]$ref, [string]$text, [string]$was, [bool]$replace) {
  $element = Get-Part $ref
  if ($element.Current.IsPassword) { throw 'PASSWORD' }
  $field = [IntPtr]$element.Current.NativeWindowHandle
  if ($field -eq [IntPtr]::Zero -or [Win]::Class($field) -notmatch 'RichEdit') { return @{ other = $true } }
  if ((Get-Same (Get-Text $element)).TrimEnd("`n") -cne (Get-Same $was).TrimEnd("`n")) { throw 'CHANGED' }
  if (-not [Win]::Write($field, ((Get-Same $text) -replace "`n", "`r`n"), $replace)) { throw 'NOTYPE' }
  return @{ other = $false }
}

# Where a part is on the screen, so the user sees what is being used.
function Get-Spot([int]$ref) {
  try { $r = $script:seen[$ref - 1].Current.BoundingRectangle; if ($r.IsEmpty -or $r.Width -le 0) { return $null }; return @{ x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height } } catch { return $null }
}

function Answer($ask) {
  $window = [IntPtr][int64]$(if ($ask.window) { $ask.window } else { 0 })
  switch ($ask.do) {
    'folders' { return @{ home = $env:USERPROFILE; documents = [Environment]::GetFolderPath('MyDocuments'); desktop = [Environment]::GetFolderPath('Desktop') } }
    'open' { if (-not $apps.ContainsKey([string]$ask.app)) { throw 'This app is not allowed.' }; $made = Open-App $ask.app; [Win]::StayBehind($apps[$ask.app].process, 1500); $made.stuck = [Win]::Stuck; return $made }
    'spot' { return @{ spot = Get-Spot $ask.ref } }
    'read' { return Read-Window $window }
    'press' { if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }; [Win]::StayBehind($apps[$ask.app].process, 1500); $opens = [string](Use-Part $ask.ref); return @{ opens = $opens } }
    'type' { if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }; [Win]::StayBehind($apps[$ask.app].process, 1500); return Set-PartText $ask.ref $ask.text $ask.was }
    'write' { if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }; return Add-PartText $ask.ref $ask.text $ask.was ([bool]$ask.replace) }
    'show' { if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }; return @{ front = [Win]::BringUp($window, [uint32]$ask.lufas) } }
    'where' {
      if (-not [Win]::IsWindow($window)) { return @{ gone = $true } }
      $b = [Win]::Box($window)
      return @{ x = $b.Left; y = $b.Top; width = $b.Right - $b.Left; height = $b.Bottom - $b.Top; seen = -not [Win]::IsIconic($window) -and [Win]::InSight($window); away = [Win]::IsIconic($window) -or [Win]::Cloaked($window); front = [Win]::InFront($window); top = [Win]::OnTop($window); over = [Win]::UnderMouse($window); stuck = [Win]::Stuck }
    }
  }
  throw 'Unknown question'
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $ask = $null
  try {
    $ask = $line | ConvertFrom-Json
    $reply = @{ n = $ask.n; ok = Answer $ask }
  } catch {
    $problem = $_.Exception
    while ($problem.InnerException) { $problem = $problem.InnerException }
    $reply = @{ n = $ask.n; error = $(if ($problem -is [System.Windows.Automation.ElementNotAvailableException]) { 'GONE' } else { $problem.Message }) }
  }
  [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress -Depth 6))
}
