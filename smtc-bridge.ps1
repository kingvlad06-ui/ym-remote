$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSession, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]

# Volume (master) via CoreAudio COM
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int NotImpl1(); int NotImpl2();
  int GetChannelCount(out uint pnChannelCount);
  int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int GetMasterVolumeLevel(out float pfLevelDB);
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
  int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int NotImpl1();
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
}
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
public static class Vol {
  static IAudioEndpointVolume GetVol() {
    var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice dev; enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
    Guid iid = typeof(IAudioEndpointVolume).GUID;
    object o; dev.Activate(ref iid, 23, IntPtr.Zero, out o);
    return (IAudioEndpointVolume)o;
  }
  public static float Get() { float v; GetVol().GetMasterVolumeLevelScalar(out v); return v; }
  public static void Set(float v) { if (v<0) v=0; if (v>1) v=1; GetVol().SetMasterVolumeLevelScalar(v, Guid.Empty); }
  public static bool GetMute() { bool m = false; try { GetVol().GetMute(out m); } catch { } return m; }
  public static void SetMute(bool m) { GetVol().SetMute(m, Guid.Empty); }
}
"@

# Key sending to Yandex Music window
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WinSend {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetFocus();
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr hWndParent, EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr LoadKeyboardLayout(string pwszKLID, uint Flags);
  [DllImport("user32.dll")] public static extern IntPtr ActivateKeyboardLayout(IntPtr HKL, uint Flags);
  [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint idThread);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public struct POINT { public int X; public int Y; }
  public static IntPtr FocusRenderer(IntPtr hwnd) {
    IntPtr found = IntPtr.Zero;
    EnumChildWindows(hwnd, delegate(IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var sb = new System.Text.StringBuilder(256);
      GetClassName(h, sb, sb.Capacity);
      string cls = sb.ToString();
      if (cls.IndexOf("Chrome_WidgetWin", StringComparison.OrdinalIgnoreCase) >= 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    if (found == IntPtr.Zero) found = hwnd;
    SetFocus(found);
    return found;
  }
}
"@

$script:TrackStates = @{}
$script:StateFile = Join-Path $PSScriptRoot 'like-state.json'
try {
    if (Test-Path $script:StateFile) {
        $obj = Get-Content $script:StateFile -Raw | ConvertFrom-Json
        foreach ($p in $obj.PSObject.Properties) {
            $script:TrackStates[$p.Name] = @{ liked = $p.Value.liked; disliked = $p.Value.disliked }
        }
    }
} catch {}
$script:AppVolumeCache = $null
$script:AppMutedCache = $null
$script:ShuffleOverride = $null
$script:RepeatOverride = $null
$script:LastMeasureAt = [DateTime]::MinValue
$script:LastMeasureKey = ''

function Save-TrackStates {
    try { $script:TrackStates | ConvertTo-Json -Depth 4 | Set-Content -Path $script:StateFile -Encoding UTF8 } catch {}
}

function Get-TrackKey($artist, $title, $duration) {
    return ([string]$artist + '|' + [string]$title + '|' + [int][math]::Round([double]$duration))
}

function Detect-Layout($rect) {
    $w = $rect.Right - $rect.Left
    $h = $rect.Bottom - $rect.Top
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen((New-Object System.Drawing.Point -ArgumentList @($rect.Left, $rect.Top)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size -ArgumentList @($w, $h)))
    $g.Dispose()
    $cx = [int]($w * 0.575); $cy = [int]($h * 0.933)
    $yellow = 0
    for ($dy = -34; $dy -le 34; $dy += 2) {
        for ($dx = -34; $dx -le 34; $dx += 2) {
            $c = $bmp.GetPixel($cx + $dx, $cy + $dy)
            if ($c.R -gt 200 -and $c.G -gt 150 -and $c.B -lt 90) { $yellow++ }
        }
    }
    $bmp.Dispose()
    if ($yellow -lt 80) { return 'vibe' } else { return 'bottom' }
}

function Measure-Buttons($rect, $layout) {
    $w = $rect.Right - $rect.Left
    $h = $rect.Bottom - $rect.Top
    if ($layout -eq 'vibe') { $lx = 0.906; $dx = 0.594; $ry = 0.686 } else { $lx = 0.705; $dx = 0.441; $ry = 0.933 }
    $half = [int](22 * $w / 1666.0)
    if ($half -lt 10) { $half = 10 }
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen((New-Object System.Drawing.Point -ArgumentList @($rect.Left, $rect.Top)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size -ArgumentList @($w, $h)))
    $g.Dispose()
    $scale = ($half / 22.0) * ($half / 22.0)
    $countL = 0; $countD = 0
    $likeCx = [int]($lx * $w); $disCx = [int]($dx * $w); $cy2 = [int]($ry * $h)
    for ($yy = -$half; $yy -lt $half; $yy++) {
        for ($xx = -$half; $xx -lt $half; $xx++) {
            $c = $bmp.GetPixel($likeCx + $xx, $cy2 + $yy)
            if ([math]::Min($c.R, [math]::Min($c.G, $c.B)) -gt 140) { $countL++ }
            $c2 = $bmp.GetPixel($disCx + $xx, $cy2 + $yy)
            if ([math]::Min($c2.R, [math]::Min($c2.G, $c2.B)) -gt 140) { $countD++ }
        }
    }
    $bmp.Dispose()
    $disThr = 170 * $scale
    if ($layout -eq 'vibe') { $disThr = 95 * $scale }
    return @{ liked = ($countL -gt 180 * $scale); disliked = ($countD -gt $disThr); likeCount = $countL; dislikeCount = $countD }
}

function Get-Manager {
    return Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
}

function Get-TargetSession($manager) {
    $sessions = $manager.GetSessions()
    if ($null -eq $sessions) { return $null }
    $target = $null
    foreach ($s in $sessions) {
        $id = [string]$s.SourceAppUserModelId
        # Prefer Yandex Music desktop app (name may be Cyrillic; check ASCII too)
        if ($id -match '(?i)yandex.*music|music.*yandex') { $target = $s; break }
        # Heuristic: non-browser music-like session (Yandex Music exe name is Cyrillic, so fallback helps)
        if ($id -match '(?i)music' -and $null -eq $target) { $target = $s }
    }
    if ($null -eq $target) {
        foreach ($s in $sessions) {
            $id = [string]$s.SourceAppUserModelId
            if ($id -notmatch '(?i)opera|chrome|firefox|edge|browser|spotify') { $target = $s; break }
        }
    }
    return $target
}

function Get-YmWindow($preferredName) {
    $procs = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($preferredName) {
        foreach ($p in $procs) {
            if ([string]$p.ProcessName -eq $preferredName) { return $p }
        }
    }
    # Fallback by common ASCII names
    foreach ($p in $procs) {
        $pn = [string]$p.ProcessName
        $wt = [string]$p.MainWindowTitle
        if ($pn -match '(?i)yandex.*music|music.*yandex') { return $p }
        if ($wt -match '(?i)yandex.*music|music.*yandex') { return $p }
    }
    # Fallback: find window whose process name matches any non-browser SMTC session
    try {
        $mgr = Get-Manager
        $sess = Get-TargetSession $mgr
        if ($sess) {
            $name = ([string]$sess.SourceAppUserModelId -replace '\.exe$','')
            foreach ($p in $procs) {
                if ([string]$p.ProcessName -eq $name) { return $p }
            }
        }
    } catch {}
    return $null
}

function Invoke-AppVolumeUi([object]$setLevel, [string]$preferredName) {
    $ym = Get-YmWindow $preferredName
    if ($null -eq $ym) { return @{ ok = $false; error = 'ym_window_not_found' } }
    $fg = [WinSend]::GetForegroundWindow()
    $ymTid = [WinSend]::GetWindowThreadProcessId($ym.MainWindowHandle, [ref]([uint32]0))
    $curTid = [WinSend]::GetCurrentThreadId()
    $attached = $false
    $curPos = New-Object WinSend+POINT
    [WinSend]::GetCursorPos([ref]$curPos) | Out-Null
    $resultLevel = $null
    $layout = 'bottom'
    try {
        if ($ymTid -ne $curTid) { $attached = [WinSend]::AttachThreadInput($curTid, $ymTid, $true) }
        if ([WinSend]::IsIconic($ym.MainWindowHandle)) { [WinSend]::ShowWindow($ym.MainWindowHandle, 9) | Out-Null }
        [WinSend]::BringWindowToTop($ym.MainWindowHandle) | Out-Null
        for ($i = 0; $i -lt 10; $i++) {
            [WinSend]::SetForegroundWindow($ym.MainWindowHandle) | Out-Null
            if ([WinSend]::GetForegroundWindow() -eq $ym.MainWindowHandle) { break }
            Start-Sleep -Milliseconds 50
        }
        Start-Sleep -Milliseconds 200
        $rect = New-Object WinSend+RECT
        $w = 0; $h = 0
        for ($tryN = 0; $tryN -lt 4; $tryN++) {
            [WinSend]::GetWindowRect($ym.MainWindowHandle, [ref]$rect) | Out-Null
            $w = $rect.Right - $rect.Left
            $h = $rect.Bottom - $rect.Top
            if ($w -ge 400 -and $h -ge 300) { break }
            Start-Sleep -Milliseconds 300
        }
        if ($w -lt 400 -or $h -lt 300) { return @{ ok = $false; error = 'window_too_small' } }
        # harmless pre-click on title bar to activate window
        [WinSend]::SetCursorPos([int]($rect.Left + $w * 0.5), [int]($rect.Top + 14)) | Out-Null
        Start-Sleep -Milliseconds 80
        [WinSend]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 50
        [WinSend]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 250
        $layout = Detect-Layout $rect
        if ($layout -eq 'vibe') {
            $iconRx = 0.540; $iconRy = 0.685
            $trackRx = 0.538; $trackTopRy = 0.399; $trackBotRy = 0.630
        } else {
            $iconRx = 0.970; $iconRy = 0.933
            $trackRx = 0.965; $trackTopRy = 0.668; $trackBotRy = 0.899
        }
        # hover volume icon to reveal app slider popup
        [WinSend]::SetCursorPos([int]($rect.Left + $iconRx * $w), [int]($rect.Top + $iconRy * $h)) | Out-Null
        Start-Sleep -Milliseconds 900
        if ($null -ne $setLevel) {
            $lvl = [double]$setLevel
            if ($lvl -lt 0) { $lvl = 0 }
            if ($lvl -gt 1) { $lvl = 1 }
            $clickY = [int]($rect.Top + ($trackBotRy - $lvl * ($trackBotRy - $trackTopRy)) * $h)
            $clickX = [int]($rect.Left + $trackRx * $w)
            [WinSend]::SetCursorPos($clickX, $clickY) | Out-Null
            Start-Sleep -Milliseconds 100
            [WinSend]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 60
            [WinSend]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 400
            # move back over slider area so popup stays open for measurement
            [WinSend]::SetCursorPos($clickX, $clickY) | Out-Null
            Start-Sleep -Milliseconds 250
        }
        # measure fill proportion from screenshot (white fill from bottom of track upward)
        try {
            $bmp = New-Object System.Drawing.Bitmap $w, $h
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.CopyFromScreen((New-Object System.Drawing.Point -ArgumentList @($rect.Left, $rect.Top)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size -ArgumentList @($w, $h)))
            $g.Dispose()
            $cx = [int]($trackRx * $w)
            $botY = [int]($trackBotRy * $h)
            $topY = [int]($trackTopRy * $h)
            $fillTop = $botY
            for ($yy = $botY; $yy -ge $topY; $yy--) {
                $c = $bmp.GetPixel($cx, $yy)
                if ([math]::Min($c.R, [math]::Min($c.G, $c.B)) -le 200) { $fillTop = $yy + 1; break }
                $fillTop = $yy
                if ($yy -eq $topY) { $fillTop = $topY }
            }
            $bmp.Dispose()
            # white fill extends about half a thumb (~12px at 1666w) above the clicked point; correct for it
            $fillTop = $fillTop + [int](12 * $w / 1666.0)
            if ($botY -gt $topY) {
                $resultLevel = [math]::Round((($botY - $fillTop) / [double]($botY - $topY)) * 100)
                if ($resultLevel -lt 0) { $resultLevel = 0 }
                if ($resultLevel -gt 100) { $resultLevel = 100 }
                $script:AppVolumeCache = $resultLevel
            }
        } catch {}
    } finally {
        [WinSend]::SetCursorPos($curPos.X, $curPos.Y) | Out-Null
        if ($fg -ne [IntPtr]::Zero -and $fg -ne $ym.MainWindowHandle) {
            [WinSend]::SetForegroundWindow($fg) | Out-Null
        }
        if ($attached) { [WinSend]::AttachThreadInput($curTid, $ymTid, $false) | Out-Null }
    }
    return @{ ok = $true; appVolume = $resultLevel; layout = $layout }
}

function Click-YmButton([string]$kind, [string]$preferredName) {
    $ym = Get-YmWindow $preferredName
    if ($null -eq $ym) { return @{ ok = $false; error = 'ym_window_not_found' } }
    $fg = [WinSend]::GetForegroundWindow()
    $ymTid = [WinSend]::GetWindowThreadProcessId($ym.MainWindowHandle, [ref]([uint32]0))
    $curTid = [WinSend]::GetCurrentThreadId()
    $attached = $false
    $curPos = New-Object WinSend+POINT
    [WinSend]::GetCursorPos([ref]$curPos) | Out-Null
    $layout = 'unknown'
    $clickX = 0; $clickY = 0
    $detLiked = $null; $detDisliked = $null
    try {
        if ($ymTid -ne $curTid) { $attached = [WinSend]::AttachThreadInput($curTid, $ymTid, $true) }
        if ([WinSend]::IsIconic($ym.MainWindowHandle)) { [WinSend]::ShowWindow($ym.MainWindowHandle, 9) | Out-Null }
        [WinSend]::BringWindowToTop($ym.MainWindowHandle) | Out-Null
        for ($i = 0; $i -lt 10; $i++) {
            [WinSend]::SetForegroundWindow($ym.MainWindowHandle) | Out-Null
            if ([WinSend]::GetForegroundWindow() -eq $ym.MainWindowHandle) { break }
            Start-Sleep -Milliseconds 50
        }
        Start-Sleep -Milliseconds 200
        $rect = New-Object WinSend+RECT
        $w = 0; $h = 0
        for ($tryN = 0; $tryN -lt 4; $tryN++) {
            [WinSend]::GetWindowRect($ym.MainWindowHandle, [ref]$rect) | Out-Null
            $w = $rect.Right - $rect.Left
            $h = $rect.Bottom - $rect.Top
            if ($w -ge 400 -and $h -ge 300) { break }
            Start-Sleep -Milliseconds 300
        }
        if ($w -lt 400 -or $h -lt 300) { return @{ ok = $false; error = 'window_too_small' } }
        $isVibe = $false
        try { $isVibe = ((Detect-Layout $rect) -eq 'vibe') } catch {}
        # Button centers as fractions of window rect (measured on this PC, window 1666x1040)
        if ($isVibe) {
            $layout = 'vibe'
            if ($kind -eq 'appMute') { $rx = 0.540; $ry = 0.685 }
            elseif ($kind -eq 'like') { $rx = 0.906; $ry = 0.686 }
            elseif ($kind -eq 'repeat') { $rx = 0.934; $ry = 0.686 }
            elseif ($kind -eq 'shuffle') { return @{ ok = $false; error = 'no_shuffle_button_in_vibe'; layout = $layout } }
            else { $rx = 0.594; $ry = 0.686 }
        } else {
            $layout = 'bottom'
            if ($kind -eq 'appMute') { $rx = 0.970; $ry = 0.933 }
            elseif ($kind -eq 'like') { $rx = 0.705; $ry = 0.933 }
            elseif ($kind -eq 'shuffle') { $rx = 0.491; $ry = 0.933 }
            elseif ($kind -eq 'repeat') { $rx = 0.653; $ry = 0.933 }
            else { $rx = 0.441; $ry = 0.933 }
        }
        $clickX = [int]($rect.Left + $rx * $w)
        $clickY = [int]($rect.Top + $ry * $h)
        # Harmless pre-click on title bar: first click after activating a window can be consumed by focus change
        [WinSend]::SetCursorPos([int]($rect.Left + $w * 0.5), [int]($rect.Top + 14)) | Out-Null
        Start-Sleep -Milliseconds 80
        [WinSend]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 50
        [WinSend]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 250
        [WinSend]::SetCursorPos($clickX, $clickY) | Out-Null
        Start-Sleep -Milliseconds 100
        [WinSend]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 60
        [WinSend]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 450
        if ($isVibe -and $kind -eq 'repeat') {
            [WinSend]::SetCursorPos([int]($rect.Left + 0.878 * $w), [int]($rect.Top + 0.278 * $h)) | Out-Null
            Start-Sleep -Milliseconds 100
            [WinSend]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 60
            [WinSend]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
            Start-Sleep -Milliseconds 500
        }
        # Window is in front now: read actual like/dislike state from screen and remember it for this track
        try {
            $mgrC = Get-Manager
            $sessC = Get-TargetSession $mgrC
            if ($sessC) {
                $propsC = Await ($sessC.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
                $tlC = $sessC.GetTimelineProperties()
                $keyC = Get-TrackKey $propsC.Artist $propsC.Title $tlC.EndTime.TotalSeconds
                $det = Measure-Buttons $rect $layout
                $detLiked = [bool]$det.liked
                $detDisliked = [bool]$det.disliked
                $script:TrackStates[$keyC] = @{ liked = $detLiked; disliked = $detDisliked }
                Save-TrackStates
                $script:LastMeasureAt = Get-Date
                $script:LastMeasureKey = $keyC
            }
        } catch {}
    } finally {
        [WinSend]::SetCursorPos($curPos.X, $curPos.Y) | Out-Null
        if ($fg -ne [IntPtr]::Zero -and $fg -ne $ym.MainWindowHandle) {
            [WinSend]::SetForegroundWindow($fg) | Out-Null
        }
        if ($attached) { [WinSend]::AttachThreadInput($curTid, $ymTid, $false) | Out-Null }
    }
    return @{ ok = $true; method = 'click'; button = $kind; layout = $layout; x = $clickX; y = $clickY; liked = $detLiked; disliked = $detDisliked; window = $ym.MainWindowTitle; process = $ym.ProcessName }
}

function Get-VolumeInfo() {
    try {
        $vol = [math]::Round([double]([Vol]::Get()) * 100)
        $muted = [bool]([Vol]::GetMute())
        return @{ volume = $vol; muted = $muted }
    } catch {
        return @{ volume = $null; muted = $false }
    }
}

function Get-Status($manager) {
    $s = Get-TargetSession $manager
    $vi = Get-VolumeInfo
    if ($null -eq $s) {
        return @{ ok = $true; found = $false; volume = $vi.volume; muted = $vi.muted }
    }
    $props = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
    $info = $s.GetPlaybackInfo()
    $timeline = $s.GetTimelineProperties()
    $status = $info.PlaybackStatus.ToString()
    $pos = [double]$timeline.Position.TotalSeconds
    $end = [double]$timeline.EndTime.TotalSeconds
    $trackKey = Get-TrackKey $props.Artist $props.Title $end
    $liked = $null; $disliked = $null
    if ($script:TrackStates.ContainsKey($trackKey)) {
        $liked = $script:TrackStates[$trackKey].liked
        $disliked = $script:TrackStates[$trackKey].disliked
    }
    try {
        $ymWin = Get-YmWindow ([string]$s.SourceAppUserModelId -replace '\.exe$','')
        if ($ymWin -and [WinSend]::GetForegroundWindow() -eq $ymWin.MainWindowHandle) {
            $now = Get-Date
            if ($trackKey -ne $script:LastMeasureKey -or ($now - $script:LastMeasureAt).TotalSeconds -gt 5) {
                $rect2 = New-Object WinSend+RECT
                [WinSend]::GetWindowRect($ymWin.MainWindowHandle, [ref]$rect2) | Out-Null
                $layout2 = Detect-Layout $rect2
                $det2 = Measure-Buttons $rect2 $layout2
                $liked = [bool]$det2.liked
                $disliked = [bool]$det2.disliked
                $script:TrackStates[$trackKey] = @{ liked = $liked; disliked = $disliked }
                Save-TrackStates
                $script:LastMeasureAt = $now
                $script:LastMeasureKey = $trackKey
            }
        }
    } catch {}
    $shuffleVal = $null
    if ($null -ne $script:ShuffleOverride) { $shuffleVal = $script:ShuffleOverride }
    else { try { $shuffleVal = [bool]$info.IsShuffleActive } catch {} }
    $repeatVal = 'None'
    if ($null -ne $script:RepeatOverride) { $repeatVal = $script:RepeatOverride }
    else { try { $m = [string]$info.AutoRepeatMode; if (-not [string]::IsNullOrEmpty($m)) { $repeatVal = $m } } catch {} }
    return @{
        ok = $true
        found = $true
        app = $s.SourceAppUserModelId
        title = $props.Title
        artist = $props.Artist
        album = $props.AlbumTitle
        status = $status
        playing = ($status -eq 'Playing')
        position = $pos
        duration = $end
        canNext = [bool]$info.Controls.IsNextEnabled
        canPrev = [bool]$info.Controls.IsPreviousEnabled
        canSeek = [bool]$info.Controls.IsPlaybackPositionEnabled
        canToggle = [bool]$info.Controls.IsPlayPauseToggleEnabled
        volume = $vi.volume
        muted = $vi.muted
        liked = $liked
        disliked = $disliked
        shuffle = $shuffleVal
        repeatMode = $repeatVal
        appVolume = $script:AppVolumeCache
        appMuted = $script:AppMutedCache
    }
}

$manager = Get-Manager

# Signal ready
Write-Output '{"ok":true,"ready":true}'
[Console]::Out.Flush()

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if ($line -eq '') { continue }
    try {
        $cmd = $null
        try { $cmd = $line | ConvertFrom-Json } catch { $cmd = $null }
        $action = [string]$cmd.action
        $result = $null

        try { $manager = Get-Manager } catch { }

        switch ($action) {
            'status' {
                $result = Get-Status $manager
            }
            'next' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $r = Await ($s.TrySkipNextAsync()) ([bool])
                    Start-Sleep -Milliseconds 300
                    $result = Get-Status $manager
                    $result.actionResult = $r
                }
            }
            'prev' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $r = Await ($s.TrySkipPreviousAsync()) ([bool])
                    Start-Sleep -Milliseconds 300
                    $result = Get-Status $manager
                    $result.actionResult = $r
                }
            }
            'toggle' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $r = Await ($s.TryTogglePlayPauseAsync()) ([bool])
                    Start-Sleep -Milliseconds 200
                    $result = Get-Status $manager
                    $result.actionResult = $r
                }
            }
            'play' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $r = Await ($s.TryPlayAsync()) ([bool])
                    Start-Sleep -Milliseconds 200
                    $result = Get-Status $manager
                    $result.actionResult = $r
                }
            }
            'pause' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $r = Await ($s.TryPauseAsync()) ([bool])
                    Start-Sleep -Milliseconds 200
                    $result = Get-Status $manager
                    $result.actionResult = $r
                }
            }
            'seek' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $posSec = [double]$cmd.position
                    $ticks = [long]($posSec * 10000000)
                    $r = Await ($s.TryChangePlaybackPositionAsync($ticks)) ([bool])
                    Start-Sleep -Milliseconds 150
                    $result = Get-Status $manager
                    $result.actionResult = $r
                }
            }
            'volume' {
                $vi = Get-VolumeInfo
                $result = @{ ok = $true; volume = $vi.volume; muted = $vi.muted }
            }
            'setVolume' {
                $v = [double]$cmd.value
                if ($v -gt 1) { $v = $v / 100.0 }
                if ($v -lt 0) { $v = 0 }
                if ($v -gt 1) { $v = 1 }
                [Vol]::Set([float]$v)
                $result = Get-Status $manager
            }
            'volumeUp' {
                $cur = [double]([Vol]::Get())
                $step = 0.05
                $nv = [math]::Min(1.0, $cur + $step)
                [Vol]::Set([float]$nv)
                $result = Get-Status $manager
            }
            'volumeDown' {
                $cur = [double]([Vol]::Get())
                $step = 0.05
                $nv = [math]::Max(0.0, $cur - $step)
                [Vol]::Set([float]$nv)
                $result = Get-Status $manager
            }
            'muteToggle' {
                $m = [bool]([Vol]::GetMute())
                [Vol]::SetMute(-not $m)
                $result = Get-Status $manager
            }
            'like' {
                $s = Get-TargetSession $manager
                $pref = $null
                if ($s) { $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','') }
                $send = Click-YmButton 'like' $pref
                $result = Get-Status $manager
                $result.likeAction = $send
            }
            'appVolume' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','')
                    $meas = Invoke-AppVolumeUi $null $pref
                    $result = Get-Status $manager
                    $result.appVolumeAction = $meas
                }
            }
            'setAppVolume' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $v = [double]$cmd.value
                    if ($v -gt 1) { $v = $v / 100.0 }
                    $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','')
                    $meas = Invoke-AppVolumeUi $v $pref
                    $result = Get-Status $manager
                    $result.appVolumeAction = $meas
                }
            }
            'appMuteToggle' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','')
                    $send = Click-YmButton 'appMute' $pref
                    $result = Get-Status $manager
                    $result.appMuteAction = $send
                }
            }
            'dislike' {
                $s = Get-TargetSession $manager
                $pref = $null
                if ($s) { $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','') }
                $send = Click-YmButton 'dislike' $pref
                $result = Get-Status $manager
                $result.dislikeAction = $send
            }
            'shuffleToggle' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $cur = $false
                    if ($null -ne $script:ShuffleOverride) { $cur = [bool]$script:ShuffleOverride }
                    else { try { $cur = [bool]$s.GetPlaybackInfo().IsShuffleActive } catch {} }
                    $r = Await ($s.TryChangeShuffleActiveAsync(-not $cur)) ([bool])
                    Start-Sleep -Milliseconds 600
                    $st2 = Get-Status $manager
                    $fallback = $null
                    if ($st2.shuffle -ne (-not $cur)) {
                        $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','')
                        $fallback = Click-YmButton 'shuffle' $pref
                        Start-Sleep -Milliseconds 500
                    }
                    $script:ShuffleOverride = (-not $cur)
                    $result = Get-Status $manager
                    $result.actionResult = $r
                    $result.fallback = $fallback
                }
            }
            'repeatCycle' {
                $s = Get-TargetSession $manager
                if ($null -eq $s) { $result = @{ ok = $false; error = 'no_session' } }
                else {
                    $curMode = 'None'
                    if ($null -ne $script:RepeatOverride) { $curMode = $script:RepeatOverride }
                    else { try { $m0 = [string]$s.GetPlaybackInfo().AutoRepeatMode; if (-not [string]::IsNullOrEmpty($m0)) { $curMode = $m0 } } catch {} }
                    $modeType = ($s.GetType().GetMethods() | Where-Object { $_.Name -eq 'TryChangeAutoRepeatModeAsync' } | Select-Object -First 1).GetParameters()[0].ParameterType
                    $nextMode = [Enum]::Parse($modeType, 'List')
                    $expected = 'List'
                    if ($curMode -eq 'List') { $nextMode = [Enum]::Parse($modeType, 'Track'); $expected = 'Track' }
                    elseif ($curMode -eq 'Track') { $nextMode = [Enum]::Parse($modeType, 'None'); $expected = 'None' }
                    $r = Await ($s.TryChangeAutoRepeatModeAsync($nextMode)) ([bool])
                    Start-Sleep -Milliseconds 600
                    $st2 = Get-Status $manager
                    $fallback = $null
                    if ($st2.repeatMode -ne $expected) {
                        $pref = ([string]$s.SourceAppUserModelId -replace '\.exe$','')
                        $fallback = Click-YmButton 'repeat' $pref
                        Start-Sleep -Milliseconds 500
                    }
                    if ($fallback -and $fallback.layout -eq 'vibe') {
                        if ($expected -eq 'Track') { $script:RepeatOverride = 'Track' } else { $script:RepeatOverride = 'None' }
                        if ($curMode -eq 'Track') { $script:RepeatOverride = 'None' }
                    } else {
                        $script:RepeatOverride = $expected
                    }
                    $result = Get-Status $manager
                    $result.actionResult = $r
                    $result.fallback = $fallback
                }
            }
            default {
                $result = @{ ok = $false; error = 'unknown_action'; action = $action }
            }
        }

        if ($null -ne $cmd -and $null -ne $cmd.id) { $result['id'] = $cmd.id }
        $json = $result | ConvertTo-Json -Compress -Depth 6
        Write-Output $json
        [Console]::Out.Flush()
    }
    catch {
        $err = @{ ok = $false; error = $_.Exception.Message }
        if ($null -ne $cmd -and $null -ne $cmd.id) { $err['id'] = $cmd.id }
        $json = $err | ConvertTo-Json -Compress -Depth 4
        Write-Output $json
        [Console]::Out.Flush()
    }
}
