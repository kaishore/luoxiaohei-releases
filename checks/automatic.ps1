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
  public static void Button(int x,int y,IntPtr target,bool down) {
    if (down && GetAncestor(WindowFromPoint(new Point{ X=x,Y=y }),2)!=target)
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
function Click-Point([Drawing.Point]$p) {
  Move-ToPoint $p.X $p.Y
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
$box.Font=[Drawing.Font]::new('Segoe UI',14)
$box.AutoWordSelection=$false
$box.Dock='Fill'
$expect='Please send me the document before noon.'
$box.Text="Skip this line.\n$expect\nSkip this line.".Replace('\n', [Environment]::NewLine)
$form.Controls.Add($box)
try {
  $form.Show()
  Pump 240
  $top=$box.PointToScreen([Drawing.Point]::new(16,9))
  Click-Point $top
  $form.TopMost=$false
  Pump 160
  $seq=[PetDrag]::GetClipboardSequenceNumber()
  Check-Focus
  $n=$box.Text.IndexOf($expect)
  $from=$box.PointToScreen($box.GetPositionFromCharIndex($n))
  $to=$box.PointToScreen($box.GetPositionFromCharIndex($n+$expect.Length))
  if ($n -le 0 -or $to.X -lt ($from.X+80) -or $to.Y -ne $from.Y) { throw 'Unexpected text geometry' }
  $y=$from.Y+9
  Move-ToPoint ($from.X+1) $y
  [PetDrag]::Button(($from.X+1),$y,$form.Handle,$true)
  try {
    Pump 120
    Move-ToPoint ($from.X+36) $y
    Move-ToPoint $to.X $y
  } finally { [PetDrag]::Button($to.X,$y,$form.Handle,$false) }
  Pump 120
  if ($box.SelectedText -cne $expect) { throw "Incorrect mouse selection ($($box.SelectedText.Length) characters)" }
  Check-Focus
  [IO.File]::WriteAllText((Join-Path $Sync 'drag'),"$($to.X) $y")
  Wait-Reply 'shown'
  if ($box.SelectedText -cne $expect) { throw 'Selection was removed' }
  Click-Point $top
  Check-Focus
  if ($box.SelectionLength -ne 0) { throw 'The second click did not collapse the selection' }
  [IO.File]::WriteAllText((Join-Path $Sync 'click'),'ok')
  Wait-Reply 'hidden'
  Write-Host 'Automatic drag retained the exact selection, original focus and clipboard. Click outside dismissed the card.'
} finally { $form.Dispose() }
