# Nexo TI — Agente de inventario para Windows (v5.1.4, RF-196/209/210)
# Requisitos: Windows PowerShell 5.1+ (incluido en Windows 10/11 y Server 2016+).
# No requiere modulos externos ni privilegios de administrador (sin permisos se
# omiten los datos que el SMBIOS protege).
#
# Configuracion (variables de entorno):
#   NEXOTI_URL   → URL base de Nexo TI (p. ej. https://inventario.empresa.com)
#   NEXOTI_TOKEN → token del agente (nxa_...), mostrado UNA vez al crearlo en
#                  Administracion → Agentes de inventario
#
# Ejecucion manual:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\nexoti-agent.ps1
# Programacion horaria (Programador de tareas, cada 1 hora):
#   Accion: powershell.exe -Argumentos: -NoProfile -ExecutionPolicy Bypass -File "C:\nexoti\nexoti-agent.ps1"
#
# v1.1 (RF-209): el software se lee de TODAS las fuentes con merge por nombre —
#   registro de desinstalacion de MAQUINA (64 y 32 bits), registro del USUARIO
#   (HKCU — Firefox/Chrome suelen instalarse por usuario) y apps de la tienda
#   (Appx sin frameworks). Antes solo se leia HKLM y se perdia el resto.
# v1.1 (RF-210): tras el reporte, el agente recoge comandos remotos pendientes,
#   los ejecuta con techo de tiempo y reporta el resultado — todo queda
#   registrado en la plataforma (quien lo envio, cuando, que devolvio).
#
# SEGURIDAD: el agente SOLO envia metadatos de hardware/software/usuario
# logueado y el resultado de los comandos que la Administracion le envia (con
# registro de auditoria en la plataforma). NUNCA envia credenciales ni documentos.

$ErrorActionPreference = "Stop"

# ---------- Configuracion ----------
$Url = $env:NEXOTI_URL
$Token = $env:NEXOTI_TOKEN
if (-not $Url -or -not $Token) {
    Write-Error "Define las variables de entorno NEXOTI_URL y NEXOTI_TOKEN antes de ejecutar el agente."
    exit 1
}
$Url = $Url.TrimEnd("/")
# TLS 1.2 para PowerShell 5.1 contra gateways HTTPS modernos
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

# ---------- Recoleccion (cada seccion degrada sin romper el reporte) ----------
function Get-CimSeguro([string]$Clase) {
    try { return @(Get-CimInstance -ClassName $Clase -ErrorAction Stop) } catch { return @() }
}

# Identidad: UUID SMBIOS y numero de serie del chasis
$CsProd = Get-CimSeguro Win32_ComputerSystemProduct | Select-Object -First 1
$Enclosure = Get-CimSeguro Win32_SystemEnclosure | Select-Object -First 1
$CsSys = Get-CimSeguro Win32_ComputerSystem | Select-Object -First 1
$Bios = Get-CimSeguro Win32_BIOS | Select-Object -First 1

$Identity = [ordered]@{}
if ($CsProd -and $CsProd.UUID) { $Identity.uuid = $CsProd.UUID }
if ($CsProd -and $CsProd.IdentifyingNumber) { $Identity.serialNumber = $CsProd.IdentifyingNumber }
elseif ($Bios -and $Bios.SerialNumber) { $Identity.serialNumber = $Bios.SerialNumber }
if ($Enclosure -and $Enclosure.SMBIOSAssetTag) { $Identity.assetTag = $Enclosure.SMBIOSAssetTag }
if ($CsSys -and $CsSys.Manufacturer) { $Identity.manufacturer = $CsSys.Manufacturer }
if ($CsSys -and $CsSys.Model) { $Identity.model = $CsSys.Model }
if ($env:COMPUTERNAME) { $Identity.hostname = $env:COMPUTERNAME }

# Hardware: CPU, RAM, discos
$Cpu = @(Get-CimSeguro Win32_Processor | ForEach-Object {
    $o = [ordered]@{ name = $_.Name.Trim() }
    if ($_.NumberOfCores) { $o.cores = [int]$_.NumberOfCores }
    [pscustomobject]$o
})
$Ram = @(Get-CimSeguro Win32_PhysicalMemory | ForEach-Object {
    $o = [ordered]@{}
    if ($_.PartNumber) { $o.name = $_.PartNumber.Trim() }
    if ($_.Capacity) { $o.capacityGb = [math]::Round($_.Capacity / 1GB) }
    [pscustomobject]$o
})
$Discos = @(Get-CimSeguro Win32_DiskDrive | ForEach-Object {
    $o = [ordered]@{}
    if ($_.Model) { $o.model = $_.Model.Trim() }
    if ($_.SerialNumber) { $o.serial = $_.SerialNumber.Trim() }
    if ($_.Size) { $o.capacityGb = [math]::Round($_.Size / 1GB) }
    [pscustomobject]$o
})

# Red: adaptadores fisicos con MAC + IPs de cada interfaz
$IpsPorIndice = @{}
try {
    Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop | ForEach-Object {
        $IpsPorIndice[[int]$_.InterfaceIndex] = @($IpsPorIndice[[int]$_.InterfaceIndex]) + $_.IPAddress
    }
} catch { <# sin Get-NetIPAddress: el agente reporta las MACs sin IPs #> }
$Nics = @(Get-CimSeguro Win32_NetworkAdapter | Where-Object { $_.MACAddress -and $_.PhysicalAdapter } | ForEach-Object {
    $ips = @()
    if ($IpsPorIndice.ContainsKey([int]$_.InterfaceIndex)) { $ips = @($IpsPorIndice[[int]$_.InterfaceIndex] | Where-Object { $_ }) }
    [pscustomobject][ordered]@{
        mac  = ($_.MACAddress -replace "-", ":").ToUpper()
        name = $_.NetConnectionID
        ips  = $ips
    }
})

# Sistema operativo y tiempo encendido
$OsCim = Get-CimSeguro Win32_OperatingSystem | Select-Object -First 1
$Os = $null
$Uptime = $null
if ($OsCim) {
    # Caption "Microsoft Windows 11 Pro" → version "11 Pro" (catalogo de SO de Nexo TI)
    $VersionCorta = $null
    if ($OsCim.Caption) { $VersionCorta = $OsCim.Caption -replace "^Microsoft\s+Windows\s+", "" }
    $Os = [ordered]@{ family = "Windows" }
    if ($VersionCorta) { $Os.version = $VersionCorta }
    elseif ($OsCim.Version) { $Os.version = $OsCim.Version }
    if ($OsCim.LastBootUpTime) { $Uptime = [int]((Get-Date) - $OsCim.LastBootUpTime).TotalSeconds }
}

# Software instalado (v1.1, RF-209): TODAS las fuentes con merge por nombre.
# Registro de desinstalacion de MAQUINA (64 y 32 bits) + las del USUARIO (HKCU
# — Firefox/Chrome suelen instalarse por usuario) + apps de la tienda (Appx
# sin frameworks). El registro gana sobre Appx; maximo 1000 items.
function Convertir-Limpio($Objeto) {
    # Elimina propiedades nulas/vacias para mantener el JSON compacto
    $limpio = [ordered]@{}
    foreach ($p in $Objeto.psobject.Properties) {
        if ($null -ne $p.Value -and "$($p.Value)" -ne "" -and @($p.Value).Count -gt 0) { $limpio[$p.Name] = $p.Value }
    }
    return $limpio
}
$SoftwareRaw = New-Object System.Collections.Generic.List[object]
$ClavesUninstall = @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*"
)
try {
    Get-ItemProperty $ClavesUninstall -ErrorAction SilentlyContinue |
        Where-Object { $_.DisplayName } |
        ForEach-Object {
            $o = [ordered]@{ name = $_.DisplayName.ToString().Trim() }
            if ($_.DisplayVersion) { $o.version = $_.DisplayVersion.ToString().Trim() }
            if ($_.Publisher) { $o.publisher = $_.Publisher.ToString().Trim() }
            $SoftwareRaw.Add([pscustomobject]$o)
        }
} catch { <# registro de software ilegible: se sigue con las demas fuentes #> }
try {
    Get-AppxPackage -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -and -not $_.IsFramework -and -not $_.NonRemovable } |
        ForEach-Object {
            $o = [ordered]@{ name = $_.Name.ToString().Trim() }
            if ($_.Version) { $o.version = $_.Version.ToString().Trim() }
            $SoftwareRaw.Add([pscustomobject]$o)
        }
} catch { <# sin Appx (p. ej. Windows Server sin tienda): no es error #> }
$Software = @(
    $SoftwareRaw |
        Group-Object { $_.name.ToLowerInvariant() } |
        ForEach-Object { $_.Group | Select-Object -First 1 } |
        Select-Object -First 1000 |
        ForEach-Object { Convertir-Limpio $_ }
)

# Usuario logueado
$Usuario = $null
if ($CsSys -and $CsSys.UserName) { $Usuario = $CsSys.UserName }

# ---------- Construccion del reporte canonico ----------
$Reporte = [ordered]@{
    collectedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
    agent       = [ordered]@{ version = "1.1.0"; platform = "windows" }
    identity    = $Identity
    hardware    = [ordered]@{
        cpu    = @($Cpu | ForEach-Object { Convertir-Limpio $_ })
        ram    = @($Ram | ForEach-Object { Convertir-Limpio $_ })
        disks  = @($Discos | ForEach-Object { Convertir-Limpio $_ })
        nics   = @($Nics | ForEach-Object { Convertir-Limpio $_ })
    }
    os          = $Os
    software    = @($Software | ForEach-Object { Convertir-Limpio $_ })
    loggedUser  = $Usuario
}
if ($Uptime) { $Reporte.uptimeSeconds = $Uptime }

$Json = $Reporte | ConvertTo-Json -Depth 6 -Compress

# ---------- Envio ----------
$EnvioOK = $false
try {
    $Respuesta = Invoke-RestMethod -Uri "$Url/api/agent/report" -Method Post `
        -Headers @{ Authorization = "Bearer $Token" } `
        -ContentType "application/json; charset=utf-8" `
        -Body ([System.Text.Encoding]::UTF8.GetBytes($Json)) -TimeoutSec 60
    $EnvioOK = $true
    switch ($Respuesta.outcome) {
        "creado"    { Write-Host "Nexo TI: activo nuevo creado $($Respuesta.assetId)." }
        "fusionado" { Write-Host "Nexo TI: reporte fusionado en activo existente (score $($Respuesta.score))." }
        "actualizado" { Write-Host "Nexo TI: activo actualizado." }
        default     { Write-Host "Nexo TI: respuesta recibida ($($Respuesta.outcome))." }
    }
    if ($Respuesta.duplicado) { Write-Host "Nexo TI: reporte duplicado (ya procesado antes)." }
} catch {
    $Detalle = ""
    if ($_.Exception.Response) {
        try {
            $Lector = New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())
            $Detalle = $Lector.ReadToEnd()
        } catch { $Detalle = $_.Exception.Message }
    } else { $Detalle = $_.Exception.Message }
    Write-Error "Nexo TI: fallo el envio del reporte. $Detalle"
}

# ---------- Comandos remotos (v1.1, RF-210) ----------
# Tras el reporte se consultan comandos pendientes (SIEMPRE: un fallo de red
# del reporte no impide recoger) y cada uno se ejecuta de forma independiente
# con techo de tiempo. El resultado (exit, salida, duracion) vuelve a la
# plataforma, donde queda registrado con quien lo envio y cuando.
function Invoke-NexotiComando {
    param([string]$CmdId, [string]$Cmd, [int]$TimeoutSec)
    $Ini = [DateTime]::UtcNow
    $Salida = [IO.Path]::GetTempFileName()
    $ErrorF = [IO.Path]::GetTempFileName()
    $Script = Join-Path $env:TEMP "nexoti-cmd-$PID.ps1"
    $TimedOut = $false
    $Code = $null
    try {
        # El comando se escribe a un .ps1 temporal y se ejecuta como archivo:
        # inmune a problemas de entrecomillado pase lo que contenga.
        Set-Content -Path $Script -Value $Cmd -Encoding UTF8
        $Proc = Start-Process -FilePath "powershell.exe" `
            -ArgumentList @("-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File","`"$Script`"") `
            -RedirectStandardOutput $Salida -RedirectStandardError $ErrorF `
            -PassThru -WindowStyle Hidden
        if (-not $Proc.WaitForExit($TimeoutSec * 1000)) {
            $TimedOut = $true
            try { $Proc.Kill() } catch { }
        } else {
            $Code = $Proc.ExitCode
        }
    } catch {
        $Code = -1
    } finally {
        Remove-Item $Script -ErrorAction SilentlyContinue
    }
    $Out = ""; $Err = ""
    try { $Out = [string](Get-Content $Salida -Raw -ErrorAction SilentlyContinue) } catch { }
    try { $Err = [string](Get-Content $ErrorF -Raw -ErrorAction SilentlyContinue) } catch { }
    Remove-Item $Salida, $ErrorF -ErrorAction SilentlyContinue
    if ($Out.Length -gt 60000) { $Out = $Out.Substring(0, 60000) }
    if ($Err.Length -gt 60000) { $Err = $Err.Substring(0, 60000) }
    $Dur = [int]([DateTime]::UtcNow - $Ini).TotalMilliseconds
    $Payload = @{
        commandId  = $CmdId
        exitCode   = $Code
        stdout     = $Out
        stderr     = $Err
        durationMs = $Dur
        timedOut   = $TimedOut
    }
    try {
        Invoke-RestMethod -Uri "$Url/api/agent/commands/result" -Method Post `
            -Headers @{ Authorization = "Bearer $Token" } `
            -ContentType "application/json; charset=utf-8" `
            -Body ([Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Compress))) `
            -TimeoutSec 30 | Out-Null
    } catch { <# el resultado es best-effort; el proximo reporte avisa del estado #> }
}

try {
    $Pendientes = Invoke-RestMethod -Uri "$Url/api/agent/commands" -Method Get `
        -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 30
    if ($Pendientes.commands) {
        foreach ($c in @($Pendientes.commands)) {
            $Tmo = 120
            try { $Tmo = [int]$c.timeoutSeconds } catch { $Tmo = 120 }
            if ($Tmo -lt 5 -or $Tmo -gt 600) { $Tmo = 120 }
            Invoke-NexotiComando -CmdId $c.id -Cmd $c.command -TimeoutSec $Tmo
        }
    }
} catch { <# sin comandos o sin conectividad: no es error del agente #> }

if ($EnvioOK) { exit 0 }
exit 2
