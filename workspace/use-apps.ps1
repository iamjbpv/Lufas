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
using System.Runtime.InteropServices;
using System.Text;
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
  // Is most of the window in sight? Five points of it are looked at.
  public static bool InSight(IntPtr window) {
    var b = Box(window); int seen = 0, w = b.Right - b.Left, h = b.Bottom - b.Top;
    foreach (var at in new[] { new[] { .5, .5 }, new[] { .2, .2 }, new[] { .8, .2 }, new[] { .2, .8 }, new[] { .8, .8 } }) {
      var hit = WindowFromPoint(new Point { X = b.Left + (int)(w * at[0]), Y = b.Top + (int)(h * at[1]) });
      if (hit != IntPtr.Zero && GetAncestor(hit, 3) == window) seen++;
    }
    return seen >= 3;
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

function Answer($ask) {
  $window = [IntPtr][int64]$(if ($ask.window) { $ask.window } else { 0 })
  switch ($ask.do) {
    'folders' { return @{ home = $env:USERPROFILE; documents = [Environment]::GetFolderPath('MyDocuments'); desktop = [Environment]::GetFolderPath('Desktop') } }
    'open' { if (-not $apps.ContainsKey([string]$ask.app)) { throw 'This app is not allowed.' }; return Open-App $ask.app }
    'read' { return Read-Window $window }
    'press' { if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }; return @{ opens = [string](Use-Part $ask.ref) } }
    'type' { if (-not [Win]::IsWindow($window)) { throw 'CLOSED' }; return Set-PartText $ask.ref $ask.text $ask.was }
    'where' {
      if (-not [Win]::IsWindow($window)) { return @{ gone = $true } }
      $b = [Win]::Box($window)
      return @{ x = $b.Left; y = $b.Top; width = $b.Right - $b.Left; height = $b.Bottom - $b.Top; seen = -not [Win]::IsIconic($window) -and [Win]::InSight($window) }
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
