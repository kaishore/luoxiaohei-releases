# Only on the disposable Windows desktop. The mouse stays over this fixture.
param([Parameter(Mandatory=$true)][string]$Sync)
$ErrorActionPreference='Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Test desktop required' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PetDrag {
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flag);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr target);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
  public static bool Hit(int x, int y, IntPtr target) {
    Point p;
    return GetCursorPos(out p) && p.X==x && p.Y==y && GetAncestor(WindowFromPoint(p),2)==target;
  }
  public static string Inspect(int x,int y,IntPtr target) {
    Point p;
    if (!GetCursorPos(out p)) return "cursor unavailable";
    return String.Format("cursor=({0},{1}) focused={2} overEditor={3}",p.X,p.Y,
      GetForegroundWindow()==target, GetAncestor(WindowFromPoint(p),2)==target);
  }
  public static void Button(int x,int y,IntPtr target,bool down) {
    if (down && !Hit(x,y,target))
      throw new Exception("Not over the fixture");
    mouse_event(down ? 2u : 4u,0,0,0,UIntPtr.Zero);
  }
}
'@
function Pump([int]$ms) {
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do { [Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 8 } while ($clock.ElapsedMilliseconds -lt $ms)
}
function Move-ToPoint([int]$x, [int]$y) {
  if (![PetDrag]::SetCursorPos($x,$y)) { throw 'Cannot move the test pointer' }
  Pump 85
}
function Confirm-Target([int]$x, [int]$y, [string]$step) {
  for ($i=0; $i -lt 30; $i++) {
    if ([PetDrag]::Hit($x,$y,$form.Handle)) { return }
    Pump 50
  }
  throw "Fixture hit test failed for $step. Visible=$([PetDrag]::IsWindowVisible($form.Handle)) target=$x,$y $([PetDrag]::Inspect($x,$y,$form.Handle))"
}
function Click-Point([Drawing.Point]$p) {
  Move-ToPoint $p.X $p.Y
  Confirm-Target $p.X $p.Y "click"
  [PetDrag]::Button($p.X,$p.Y,$form.Handle,$true)
  try { Pump 95 } finally { [PetDrag]::Button($p.X,$p.Y,$form.Handle,$false) }
  Pump 170
}
function Check-Focus {
  if ([PetDrag]::GetForegroundWindow() -ne $form.Handle -or !$box.Focused) { throw 'Fixture lost foreground focus' }
  if ([PetDrag]::GetClipboardSequenceNumber() -ne $seq) { throw 'Clipboard changed during an automatic translation' }
}
function Wait-Reply([string]$name) {
  $timer=[Diagnostics.Stopwatch]::StartNew()
  while (!(Test-Path (Join-Path $Sync $name))) {
    Pump 20
    Check-Focus
    if ($timer.ElapsedMilliseconds -gt 30000) { throw "Timeout waiting for $name" }
  }
}
$form=New-Object Windows.Forms.Form
$form.Text='Offline selection fixture'
$form.StartPosition='CenterScreen'
$form.Size=[Drawing.Size]::new(620,300)
$form.TopMost=$true
$box=New-Object Windows.Forms.RichTextBox
$box.Font=[Drawing.Font]::new('Consolas',13)
$box.AutoWordSelection=$false
$box.Dock='Fill'
$expect='Please send me the document before noon.'
$box.Text="Skip this line.\n     $expect     X\nSkip this line.".Replace('\n', [Environment]::NewLine)
$form.Controls.Add($box)
try {
  $form.Show()
  $form.Activate()
  $null=$box.Focus()
  Pump 240
  Write-Host "Automatic fixture visible=$([PetDrag]::IsWindowVisible($form.Handle))"
  $top=$box.PointToScreen([Drawing.Point]::new(16,9))
  Click-Point $top
  # The settings panel is itself always on top. Keep this editor on
  # the same level until the outside-click assertion has completed.
  $form.BringToFront()
  Pump 160
  $seq=[PetDrag]::GetClipboardSequenceNumber()
  Check-Focus
  $n=$box.Text.IndexOf($expect)
  $from=$box.PointToScreen($box.GetPositionFromCharIndex($n))
  $to=$box.PointToScreen($box.GetPositionFromCharIndex($n+$expect.Length))
  if ($n -le 0 -or $to.X -lt ($from.X+80) -or $to.Y -ne $from.Y) { throw 'Unexpected text geometry' }
  $y=$from.Y+9
  Move-ToPoint ($from.X+1) $y
  Confirm-Target ($from.X+1) $y "drag"
  Write-Host "Automatic drag origin verified. $([PetDrag]::Inspect(($from.X+1),$y,$form.Handle))"
  [PetDrag]::Button(($from.X+1),$y,$form.Handle,$true)
  try {
    Pump 120
    Move-ToPoint ($from.X+36) $y
    # Rich Edit may extend the selection through the trailing spaces
    # when the pointer reaches the last word. Do not adjust the range.
    Move-ToPoint $to.X $y
  } finally { [PetDrag]::Button($to.X,$y,$form.Handle,$false) }
  Pump 120
  Write-Host "Automatic drag selected $($box.SelectedText.Length) characters at $($box.SelectionStart), expected start $n."
  $raw=$box.SelectedText
  if ($box.SelectionStart -ne $n -or $raw.TrimEnd([char]32) -cne $expect) { throw "Incorrect mouse selection ($($box.SelectedText.Length) characters)" }
  Check-Focus
  [IO.File]::WriteAllText((Join-Path $Sync 'drag'),"$($to.X) $y")
  Wait-Reply 'shown'
  if ($box.SelectedText -cne $raw -or $box.SelectionStart -ne $n) { throw 'Selection changed after the drag' }
  Click-Point $top
  Check-Focus
  if ($box.SelectionLength -ne 0) { throw 'The second click did not collapse the selection' }
  [IO.File]::WriteAllText((Join-Path $Sync 'click'),'ok')
  Wait-Reply 'hidden'
  Write-Host 'Automatic drag retained the exact selection, original focus and clipboard. Click outside dismissed the card.'
  # Double-click a single word in the same text control. The editor
  # determines the range, including optional trailing whitespace.
  $word=$box.Text.IndexOf('document')
  if ($word -lt 0) { throw 'Missing word in the test editor' }
  $center=$box.PointToScreen($box.GetPositionFromCharIndex($word+4))
  Move-ToPoint $center.X $y
  Confirm-Target $center.X $y 'word'
  for ($i=0; $i -lt 2; $i++) {
    [PetDrag]::Button($center.X,$y,$form.Handle,$true)
    try { Pump 80 } finally { [PetDrag]::Button($center.X,$y,$form.Handle,$false) }
    Pump 80
  }
  Check-Focus
  $one=$box.SelectedText
  if ($box.SelectionStart -ne $word -or $one.TrimEnd([char]32) -cne 'document') {
    throw "Unexpected word range start=$($box.SelectionStart) length=$($one.Length)"
  }
  [IO.File]::WriteAllText((Join-Path $Sync 'word'),"$($center.X) $y")
  Wait-Reply 'translated'
  if ($box.SelectedText -cne $one -or $box.SelectionStart -ne $word) { throw 'Word changed while reading' }
  Write-Host 'Automatic double-click retained the exact word, editor focus and clipboard.'
} finally { $form.Dispose() }
