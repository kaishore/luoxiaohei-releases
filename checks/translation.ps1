# Black-box selection checks on a disposable, interactive Windows runner.
param([Parameter(Mandatory=$true)][string]$Helper,[switch]$CompareControls)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Test desktop required' }
# Windows PowerShell constructs its child pipe writer using the console's
# input code page. A Unicode preamble would consume the one-byte request.
[Console]::InputEncoding = New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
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
  if ((!$text.Focused -and !$text.IsKeyboardFocused) -or [PetSelection]::GetForegroundWindow() -ne $form.Handle -or $text.SelectedText -cne $Example) {
    throw 'Synthetic editor does not have foreground focus and the expected selection'
  }
}
function Read-Example {
  $env:PET_SYNTHETIC_PID="$PID"
  $child = New-Object Diagnostics.Process
  $child.StartInfo.FileName = $Helper
  $child.StartInfo.CreateNoWindow = $true
  $child.StartInfo.UseShellExecute = $false
  $child.StartInfo.RedirectStandardInput = $true
  $child.StartInfo.RedirectStandardOutput = $true
  try {
    if (!$child.Start()) { throw 'Failed to start selection helper' }
    $raw = $child.StandardOutput.ReadToEndAsync()
    $child.StandardInput.BaseStream.WriteByte(49)
    $child.StandardInput.BaseStream.Flush()
    $watch=[Diagnostics.Stopwatch]::StartNew()
    while (!$child.HasExited -and $watch.ElapsedMilliseconds -lt 5000) { Pump-Messages 12 }
    if (!$child.HasExited) { $child.Kill(); throw 'Native selection helper timed out' }
    if ($child.ExitCode -ne 0) { throw 'Native selection helper failed' }
    $line=$raw.GetAwaiter().GetResult()
    if (!$line -and $CompareControls) { return [pscustomobject]@{status='empty-output'} }
    if (!$line) { throw 'Native reader returned nothing' }
    $response=ConvertFrom-Json -InputObject $line
    return $response
  } finally { $child.Dispose() }
}
function Inspect-Example {
  # Query only flags on this disposable editor using the managed reference API.
  $program = @'
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$element = [Windows.Automation.AutomationElement]::FocusedElement
if (!$element -or $element.Current.ProcessId -ne __PROCESS__) { throw 'Not our synthetic editor' }
$details=@()
foreach($key in 'ControlType','HasKeyboardFocus','IsPassword','IsTextPatternAvailable') {
  $id=[Windows.Automation.AutomationElement].GetField($key+'Property').GetValue($null)
  $value=$element.GetCurrentPropertyValue($id,$true)
  if ($value -eq [Windows.Automation.AutomationElement]::NotSupported) { $value = 'unsupported' }
  $details+=($key+'='+$value)
}
$pattern=$null
if (!$element.Current.IsPassword -and $element.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern,[ref]$pattern)) {
  $ranges=$pattern.GetSelection()
  $details+=('ranges='+$ranges.Length)
  if ($ranges.Length -eq 1) { $details+=('sampleLength='+$ranges[0].GetText(5001).Length) }
}
Write-Host ($details -join ' ')
'@
  $payload=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($program.Replace('__PROCESS__',"$PID")))
  $reference=New-Object Diagnostics.Process
  $reference.StartInfo.FileName = 'powershell.exe'
  $reference.StartInfo.Arguments = "-NoProfile -NoLogo -NonInteractive -MTA -EncodedCommand $payload"
  $reference.StartInfo.CreateNoWindow = $true
  $reference.StartInfo.UseShellExecute = $false
  $reference.StartInfo.RedirectStandardOutput = $true
  try {
    if (!$reference.Start()) { throw 'No managed reference child' }
    $watch=[Diagnostics.Stopwatch]::StartNew()
    while (!$reference.HasExited -and $watch.ElapsedMilliseconds -lt 15000) { Pump-Messages 15 }
    if (!$reference.HasExited) { $reference.Kill(); throw 'Managed probe timed out' }
    if ($reference.ExitCode -ne 0) { throw 'Managed probe failed' }
    Write-Host ('Reference '+$reference.StandardOutput.ReadToEnd().Trim())
  } finally { $reference.Dispose() }
}
function Check-Example {
  Select-Example $sample
  $elapsed=[Diagnostics.Stopwatch]::StartNew()
  $item=Read-Example
  Write-Host ("Native latency "+$elapsed.ElapsedMilliseconds)
  if ($item.status) { Write-Host ('Flags '+($item | ConvertTo-Json -Compress)) }
  else { Write-Host ("Native matched="+($item.text -ceq $sample)+" status="+$item.problem) }
}
try {
  $form.Show()
  if ($CompareControls) {
    $seq = [PetSelection]::GetClipboardSequenceNumber()
    foreach ($control in 'plain','multiline','rich','wpf') {
      if ($control -eq 'multiline') { $text.Multiline=$true }
      if ($control -eq 'rich') {
        $form.Controls.Clear()
        $text=New-Object Windows.Forms.RichTextBox
        $text.Dock='Fill'
        $form.Controls.Add($text)
      }
      if ($control -eq 'wpf') {
        Add-Type -AssemblyName PresentationFramework
        Add-Type -AssemblyName WindowsFormsIntegration
        $form.Controls.Clear()
        $hostView=New-Object System.Windows.Forms.Integration.ElementHost
        $text=New-Object System.Windows.Controls.TextBox
        $hostView.Child=$text
        $hostView.Dock='Fill'
        $form.Controls.Add($hostView)
        $null=$hostView.Focus()
      }
      Write-Host "Control $control"
      Check-Example
      try { Inspect-Example } catch { Write-Host 'Managed reference unavailable' }
      Check-Example
    }
    if ([PetSelection]::GetClipboardSequenceNumber() -ne $seq) { throw 'Clipboard changed' }
    return
  }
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
