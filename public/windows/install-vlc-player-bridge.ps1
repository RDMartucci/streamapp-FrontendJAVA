param(
    [string]$ProtocolUrl,
    [string]$ServerOrigin,
    [switch]$Uninstall,
    [switch]$SkipUpdate
)

$ErrorActionPreference = 'Stop'
$protocolKey = 'HKCU:\Software\Classes\streamapp-player'
$installDirectory = Join-Path $env:LOCALAPPDATA 'StreamApp\PlayerBridge'
$installedScript = Join-Path $installDirectory 'streamapp-player-bridge.ps1'

function Find-VlcExecutable {
    $candidates = @()
    $registryLocations = @(
        'HKLM:\SOFTWARE\VideoLAN\VLC',
        'HKLM:\SOFTWARE\WOW6432Node\VideoLAN\VLC',
        'HKCU:\SOFTWARE\VideoLAN\VLC'
    )

    foreach ($location in $registryLocations) {
        $installPath = (Get-ItemProperty -LiteralPath $location -Name InstallDir -ErrorAction SilentlyContinue).InstallDir
        if ($installPath) {
            $candidates += Join-Path $installPath 'vlc.exe'
        }
    }

    $appPathLocations = @(
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\vlc.exe',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\vlc.exe',
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\vlc.exe'
    )
    foreach ($location in $appPathLocations) {
        $entry = Get-Item -LiteralPath $location -ErrorAction SilentlyContinue
        if ($entry) {
            $candidates += $entry.GetValue('')
        }
    }

    $programFiles = [Environment]::GetFolderPath('ProgramFiles')
    $programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
    $localPrograms = Join-Path $env:LOCALAPPDATA 'Programs'
    $candidates += @(
        (Join-Path $programFiles 'VideoLAN\VLC\vlc.exe'),
        (Join-Path $programFilesX86 'VideoLAN\VLC\vlc.exe'),
        (Join-Path $localPrograms 'VideoLAN\VLC\vlc.exe')
    )

    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return $candidate
        }
    }
    return $null
}

function Show-BridgeError([string]$Message) {
    try {
        Add-Type -AssemblyName System.Windows.Forms
        [void][System.Windows.Forms.MessageBox]::Show(
            $Message,
            'SVHome VLC Player',
            [System.Windows.Forms.MessageBoxButtons]::OK,
            [System.Windows.Forms.MessageBoxIcon]::Warning)
    } catch {
        Write-Error $Message
    }
}

function Quote-ProcessArgument([string]$Value) {
    $builder = [System.Text.StringBuilder]::new()
    [void]$builder.Append('"')
    $backslashes = 0
    foreach ($character in $Value.ToCharArray()) {
        if ($character -eq '\') {
            $backslashes++
            continue
        }
        if ($character -eq '"') {
            [void]$builder.Append(('\' * (2 * $backslashes + 1))).Append('"')
            $backslashes = 0
            continue
        }
        if ($backslashes -gt 0) {
            [void]$builder.Append(('\' * $backslashes))
            $backslashes = 0
        }
        [void]$builder.Append($character)
    }
    if ($backslashes -gt 0) {
        [void]$builder.Append(('\' * (2 * $backslashes)))
    }
    [void]$builder.Append('"')
    return $builder.ToString()
}

function Get-TrustedServerOrigin([string]$Value) {
    $uri = $null
    if (-not [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) `
        -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') {
        throw 'El origen SVHome debe ser una URL absoluta sin ruta, consulta ni credenciales.'
    }
    if ($uri.Scheme -ne 'https' -and -not ($uri.Scheme -eq 'http' -and $uri.IsLoopback)) {
        throw 'La actualización automática requiere HTTPS; HTTP solo se permite para localhost.'
    }
    return $uri.GetLeftPart([UriPartial]::Authority).TrimEnd('/')
}

function Update-InstalledBridge([Uri]$Stream) {
    $configPath = Join-Path $installDirectory 'bridge-config.json'
    if (-not (Test-Path -LiteralPath $configPath -PathType Leaf)) {
        throw 'Falta la configuración de actualización. Vuelve a ejecutar el instalador del puente.'
    }

    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
    $trustedOrigin = Get-TrustedServerOrigin ([string]$config.serverOrigin)
    if ($Stream.GetLeftPart([UriPartial]::Authority).TrimEnd('/') -ne $trustedOrigin) {
        throw 'El servidor de reproducción no coincide con el origen SVHome aprobado al instalar el puente.'
    }

    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{ 'Cache-Control' = 'no-cache' }
    $manifestUrl = "$trustedOrigin/windows/bridge-version.json"
    $manifest = Invoke-RestMethod -Uri $manifestUrl -Headers $headers -TimeoutSec 10 -UseBasicParsing
    if ([string]$manifest.version -notmatch '^\d+\.\d+\.\d+$' `
        -or [string]$manifest.sha256 -notmatch '^[A-Fa-f0-9]{64}$') {
        throw 'El manifiesto de actualización del puente no tiene un formato válido.'
    }

    if ((Test-Path -LiteralPath $installedScript -PathType Leaf) `
        -and (Get-FileHash -LiteralPath $installedScript -Algorithm SHA256).Hash -eq $manifest.sha256) {
        return $false
    }

    $temporaryScript = Join-Path $installDirectory 'streamapp-player-bridge.update.tmp'
    $backupScript = Join-Path $installDirectory 'streamapp-player-bridge.previous.ps1'
    try {
        Invoke-WebRequest -Uri "$trustedOrigin/windows/install-vlc-player-bridge.ps1" `
            -Headers $headers -OutFile $temporaryScript -TimeoutSec 15 -UseBasicParsing
        $downloadedHash = (Get-FileHash -LiteralPath $temporaryScript -Algorithm SHA256).Hash
        if ($downloadedHash -ne $manifest.sha256) {
            throw 'La huella del puente descargado no coincide con el manifiesto.'
        }

        if (Test-Path -LiteralPath $installedScript -PathType Leaf) {
            [IO.File]::Replace($temporaryScript, $installedScript, $backupScript, $true)
            Remove-Item -LiteralPath $backupScript -Force
        } else {
            [IO.File]::Move($temporaryScript, $installedScript)
        }
        return $true
    } finally {
        Remove-Item -LiteralPath $temporaryScript -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $backupScript -Force -ErrorAction SilentlyContinue
    }
}

if ($Uninstall) {
    Remove-Item -LiteralPath $protocolKey -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $installDirectory -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'Se quitó el puente de VLC de este usuario.'
    exit 0
}

if ($ProtocolUrl) {
    try {
        Add-Type -AssemblyName System.Web
        $request = [Uri]$ProtocolUrl
        if ($request.Scheme -ne 'streamapp-player' -or $request.Host -ne 'play') {
            throw 'El enlace no corresponde al protocolo de SVHome.'
        }

        $streamUrl = [System.Web.HttpUtility]::ParseQueryString($request.Query).Get('url')
        $title = [System.Web.HttpUtility]::ParseQueryString($request.Query).Get('title')
        $reportToken = [System.Web.HttpUtility]::ParseQueryString($request.Query).Get('reportToken')
        $resumePositionSeconds = [System.Web.HttpUtility]::ParseQueryString($request.Query).Get('resumePositionSeconds')
        $stream = [Uri]$streamUrl
        if ($stream.Scheme -notin @('http', 'https') -or $stream.AbsolutePath -notmatch '^/api/stream/[^/]+$') {
            throw 'El enlace no es una URL de streaming válida de SVHome.'
        }
        if ([string]::IsNullOrWhiteSpace($reportToken)) {
            throw 'Falta el token para registrar la reproducción.'
        }
        if (-not $SkipUpdate) {
            try {
                $bridgeUpdated = Update-InstalledBridge $stream
                if ($bridgeUpdated) {
                    $powershell = Join-Path $PSHOME 'powershell.exe'
                    $arguments = @(
                        '-NoProfile',
                        '-WindowStyle',
                        'Hidden',
                        '-ExecutionPolicy',
                        'Bypass',
                        '-File',
                        $installedScript,
                        $ProtocolUrl,
                        '-SkipUpdate'
                    ) | ForEach-Object { Quote-ProcessArgument $_ }
                    Start-Process -FilePath $powershell -ArgumentList ($arguments -join ' ') -ErrorAction Stop | Out-Null
                    exit 0
                }
            } catch {
                Show-BridgeError "No se pudo comprobar o aplicar la actualización del puente de VLC. Se continuará con la versión instalada.`n$($_.Exception.Message)"
            }
        }
        $resumePosition = 0
        if ($resumePositionSeconds -match '^\d+$') {
            $resumePosition = [long]$resumePositionSeconds
        }

        $vlc = Find-VlcExecutable
        if (-not $vlc) {
            throw 'No se encontró VLC. Instala VLC y vuelve a intentarlo.'
        }

        if ([string]::IsNullOrWhiteSpace($title)) {
            $title = 'SVHome'
        }

        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, 0)
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
        $listener.Stop()
        $password = [Guid]::NewGuid().ToString('N')
        $arguments = @(
            "--meta-title=$title",
            '--no-one-instance',
            '--extraintf=http',
            '--http-host=127.0.0.1',
            "--http-port=$port",
            "--http-password=$password"
        )
        if ($resumePosition -gt 0) {
            $arguments += "--start-time=$resumePosition"
        }
        $arguments += $stream.AbsoluteUri
        $quotedArguments = $arguments |
            ForEach-Object { Quote-ProcessArgument $_ }
        $process = Start-Process -FilePath $vlc -ArgumentList ($quotedArguments -join ' ') -PassThru
        $statusUrl = "http://127.0.0.1:$port/requests/status.json"
        $reportUrl = $stream.GetLeftPart([UriPartial]::Authority) + '/api/playback/report'
        $authorization = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(":$password"))
        $headers = @{ Authorization = "Basic $authorization" }
        $started = $false
        $lastPosition = $resumePosition
        $lastReportedAt = [DateTime]::UtcNow
        $monitorStartedAt = [DateTime]::UtcNow
        $monitorWarned = $false

        while (-not $process.HasExited) {
            try {
                $status = Invoke-RestMethod -Uri $statusUrl -Headers $headers -TimeoutSec 3 -UseBasicParsing
                $state = [string]$status.state
                if ($status.time -ne $null) {
                    $lastPosition = [long]$status.time
                }
                if ($state -eq 'playing' -and -not $started) {
                    Invoke-RestMethod -Uri $reportUrl -Method Post -ContentType 'application/json' `
                        -Body (@{ reportToken = $reportToken; event = 'started'; positionSeconds = $lastPosition } | ConvertTo-Json) `
                        -TimeoutSec 5 -UseBasicParsing | Out-Null
                    $started = $true
                    $lastReportedAt = [DateTime]::UtcNow
                } elseif ($started -and (($state -eq 'playing') -or ($state -eq 'paused')) `
                    -and ([DateTime]::UtcNow - $lastReportedAt).TotalSeconds -ge 10) {
                    Invoke-RestMethod -Uri $reportUrl -Method Post -ContentType 'application/json' `
                        -Body (@{ reportToken = $reportToken; event = 'progress'; positionSeconds = $lastPosition } | ConvertTo-Json) `
                        -TimeoutSec 5 -UseBasicParsing | Out-Null
                    $lastReportedAt = [DateTime]::UtcNow
                } elseif ($started -and $state -eq 'stopped') {
                    $stopPosition = $lastPosition
                    if ($status.length -ne $null -and [long]$status.length -gt 0 `
                        -and $lastPosition -ge ([long]$status.length - 5)) {
                        $stopPosition = 0
                    }
                    Invoke-RestMethod -Uri $reportUrl -Method Post -ContentType 'application/json' `
                        -Body (@{ reportToken = $reportToken; event = 'stopped'; positionSeconds = $stopPosition } | ConvertTo-Json) `
                        -TimeoutSec 5 -UseBasicParsing | Out-Null
                    break
                }
            } catch {
                if (-not $monitorWarned -and ([DateTime]::UtcNow - $monitorStartedAt).TotalSeconds -ge 45) {
                    Show-BridgeError 'No se pudo conectar al monitor local de VLC. La reproducción continuará, pero no se guardarán sus estadísticas ni posición.'
                    $monitorWarned = $true
                }
            }
            Start-Sleep -Seconds 5
        }

        if ($started -and -not $process.HasExited) {
            Invoke-RestMethod -Uri $reportUrl -Method Post -ContentType 'application/json' `
                -Body (@{ reportToken = $reportToken; event = 'stopped'; positionSeconds = $lastPosition } | ConvertTo-Json) `
                -TimeoutSec 5 -UseBasicParsing | Out-Null
        } elseif ($started) {
            Invoke-RestMethod -Uri $reportUrl -Method Post -ContentType 'application/json' `
                -Body (@{ reportToken = $reportToken; event = 'stopped'; positionSeconds = $lastPosition } | ConvertTo-Json) `
                -TimeoutSec 5 -UseBasicParsing | Out-Null
        }
    } catch {
        Show-BridgeError $_.Exception.Message
    }
    exit 0
}

$vlc = Find-VlcExecutable
if (-not $vlc) {
    Write-Warning 'No se encontró VLC en las ubicaciones habituales. Se instalará el protocolo, pero VLC debe estar instalado antes de reproducir.'
}

if ([string]::IsNullOrWhiteSpace($ServerOrigin)) {
    $ServerOrigin = Read-Host 'URL de SVHome (por ejemplo, https://svhome.example o http://localhost:3003)'
}
$trustedServerOrigin = Get-TrustedServerOrigin $ServerOrigin

New-Item -ItemType Directory -Path $installDirectory -Force | Out-Null
Copy-Item -LiteralPath $PSCommandPath -Destination $installedScript -Force
@{ serverOrigin = $trustedServerOrigin } |
    ConvertTo-Json -Compress |
    Set-Content -LiteralPath (Join-Path $installDirectory 'bridge-config.json') -Encoding UTF8

$powershell = Join-Path $PSHOME 'powershell.exe'
$command = '"{0}" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{1}" "%1"' -f $powershell, $installedScript
New-Item -Path $protocolKey -Force | Out-Null
Set-Item -LiteralPath $protocolKey -Value 'URL: SVHome VLC Player'
New-ItemProperty -LiteralPath $protocolKey -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
$commandKey = Join-Path $protocolKey 'shell\open\command'
New-Item -Path $commandKey -Force | Out-Null
Set-Item -LiteralPath $commandKey -Value $command

Write-Host 'Puente de VLC instalado para este usuario. Las actualizaciones se comprobarán al iniciar VLC desde SVHome.'