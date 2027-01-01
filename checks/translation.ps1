# Black-box selection checks on a disposable, interactive Windows runner.
param([Parameter(Mandatory=$true)][string]$Helper)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Test desktop required' }
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PetSelection {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
  public static void Translate() {
    byte[] keys = {0x11,0x12,0x54};
    foreach (byte key in keys) keybd_event(key,0,0,UIntPtr.Zero);
    Array.Reverse(keys);
    foreach (byte key in keys) keybd_event(key,0,2,UIntPtr.Zero);
  }
}
'@
function Pump-Messages([int]$Millis) {
  $clock=[Diagnostics.Stopwatch]::StartNew()
  do {
    [Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 10
  } while ($clock.ElapsedMilliseconds -lt $Millis)
}
$form = New-Object Windows.Forms.Form
$form.Text = 'Selected text test'
$form.Width = 600
$text = New-Object Windows.Forms.TextBox
$text.Dock = 'Top'
$form.Controls.Add($text)
$sample = 'Please send me the document before noon.'
function Select-Example([string]$Example) {
  $text.Text = 'SKIP ' + $Example + ' ALSO SKIP'
  $form.Activate()
  $null=$text.Focus()
  $text.Select(5,$Example.Length)
  Pump-Messages 150
  if (!$text.Focused -or [PetSelection]::GetForegroundWindow() -ne $form.Handle -or $text.SelectedText -cne $Example) {
    throw 'Synthetic editor does not have foreground focus and the expected selection'
  }
}
function Read-Example {
  $child = New-Object Diagnostics.Process
  $child.StartInfo.FileName = $Helper
  $child.StartInfo.CreateNoWindow = $true
  $child.StartInfo.UseShellExecute = $false
  $child.StartInfo.RedirectStandardInput = $true
  $child.StartInfo.RedirectStandardOutput = $true
  try {
    if (!$child.Start()) { throw 'Failed to start selection helper' }
    $raw = $child.StandardOutput.ReadToEndAsync()
    $child.StandardInput.Write('1')
    $child.StandardInput.Flush()
    $watch=[Diagnostics.Stopwatch]::StartNew()
    while (!$child.HasExited -and $watch.ElapsedMilliseconds -lt 5000) { Pump-Messages 12 }
    if (!$child.HasExited) { $child.Kill(); throw 'Native selection helper timed out' }
    if ($child.ExitCode -ne 0) { throw 'Native selection helper failed' }
    return ($raw.GetAwaiter().GetResult() | ConvertFrom-Json)
  } finally { $child.Dispose() }
}
try {
  $form.Show()
  Select-Example $sample
  $seq = [PetSelection]::GetClipboardSequenceNumber()
  $item = Read-Example
  if ($item.text -cne $sample) { throw "Only the selected substring should be returned ($($item.problem))" }
  Select-Example ''
  $empty=Read-Example
  if ($empty.text -or !$empty.problem) { throw 'Empty selection must not return a value' }
  Select-Example ('a' * 5001)
  $oversize=Read-Example
  if ($oversize.text -or $oversize.problem -ne 'long') { throw 'Oversized selection was not rejected' }
  $text.UseSystemPasswordChar=$true
  Select-Example 'private synthetic value'
  $masked=Read-Example
  if ($masked.text -or $masked.problem -ne 'unavailable') { throw 'Password control was not rejected' }
  $text.UseSystemPasswordChar=$false
  Select-Example $sample
  [PetSelection]::Translate()
  $timer=[Diagnostics.Stopwatch]::StartNew()
  while ([PetSelection]::GetForegroundWindow() -eq $form.Handle -and $timer.ElapsedMilliseconds -lt 5000) { Pump-Messages 25 }
  if ([PetSelection]::GetClipboardSequenceNumber() -ne $seq) { throw 'Reading a selection must preserve the clipboard' }
  Write-Host 'Native selection, empty, oversized and protected controls passed. Sent Ctrl+Alt+T.'
} finally { $form.Dispose() }
