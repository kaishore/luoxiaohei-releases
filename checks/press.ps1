# Approach the pet or click the requested control on the disposable Windows test desktop.
param([int] $X, [int] $Y, [long] $ExpectedWindow, [switch] $ApproachOnly)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or $ExpectedWindow -le 0) { throw 'Test desktop required' }
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PetPointer {
    [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr w);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w, uint flag);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
    public static void Move() {
        mouse_event(1, 1, 0, 0, UIntPtr.Zero);
    }
    public static bool PressIfTarget(int x, int y, long expected) {
        Point position;
        if (!GetCursorPos(out position) || position.X != x || position.Y != y) return false;
        if (GetAncestor(WindowFromPoint(position), 2).ToInt64() != expected) return false;
        mouse_event(2, 0, 0, 0, UIntPtr.Zero);
        mouse_event(4, 0, 0, 0, UIntPtr.Zero);
        return true;
    }
}
'@
if (![PetPointer]::IsWindow([IntPtr]::new($ExpectedWindow))) { throw 'Missing companion window' }
if (![PetPointer]::SetCursorPos($X, $Y)) { throw 'Pointer move failed' }
if ($ApproachOnly) {
    [PetPointer]::Move()
    exit 0
}
for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 50
    if ([PetPointer]::PressIfTarget($X, $Y, $ExpectedWindow)) {
        Write-Host 'Windows confirmed the companion window under the pointer.'
        exit 0
    }
}
throw 'The expected window did not receive the pointer.'
