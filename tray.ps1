# BourinouDownload pour Windows : icône dans la zone de notification, sans aucune fenêtre (lancé par BourinouDownload.vbs, ou par BourinouDownload.exe au démarrage de Windows).
# Lance start.js (Caddy + server.js, caché). Double-clic sur l'icône = admin ; clic droit = menu.
# Le bouton « Éteindre » de l'admin arrête start.js : l'icône le voit et s'en va aussi.
param([switch]$Silencieux)  # -Silencieux : lancé par Windows au démarrage, pas de bulle de notification
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$Dir = $PSScriptRoot
$AdminUrl = 'http://localhost:3003'
$LocalUrl = 'http://localhost:3002'

# Une seule icône : si BourinouDownload tourne déjà, on rouvre juste l'admin
$first = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\BourinouDownloadTray', [ref]$first)
if (-not $first) { Start-Process $AdminUrl; exit }

function Test-Port([int[]]$Ports) { [bool](Get-NetTCPConnection -LocalPort $Ports -State Listen -ErrorAction SilentlyContinue) }
# Arrête le node de CE dossier qui écoute sur ces ports (jamais un autre programme node)
function Stop-NodeOn([int[]]$Ports) {
  Get-NetTCPConnection -LocalPort $Ports -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" -ErrorAction SilentlyContinue
    if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -and $p.CommandLine.IndexOf($Dir, [StringComparison]::OrdinalIgnoreCase) -ge 0) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
  }
}
function Request-Quit { try { Invoke-RestMethod -Method Post -Uri "$AdminUrl/api/quit" -Headers @{ Origin = $AdminUrl } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null } catch {} }

# Un ancien BourinouDownload lancé dans un terminal : on lui demande de s'éteindre proprement, sinon on l'arrête
if (Test-Port 3003) { Request-Quit; Start-Sleep -Milliseconds 2500 }
Stop-NodeOn 3002, 3003

# start.js tourne sans fenêtre ; sa sortie va dans server.log et server-erreurs.log
Remove-Item Env:PUBLIC_URL, Env:OPEN_ADMIN -ErrorAction SilentlyContinue
# Lancé par .NET et non par Start-Process, qui lit [ et ] comme des jokers dans les chemins : le dossier peut en contenir.
$psi = New-Object System.Diagnostics.ProcessStartInfo('node', 'start.js')
$psi.WorkingDirectory = $Dir; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
# BD_LOG : start.js écrit lui-même server.log et server-erreurs.log (le serveur ne dépend pas de ce script pour sa sortie)
$psi.EnvironmentVariables['BD_LOG'] = '1'
try { $node = [System.Diagnostics.Process]::Start($psi) }
catch {
  [System.Windows.Forms.MessageBox]::Show("Impossible de lancer Node.js : $($_.Exception.InnerException.Message)`n`nInstalle Node.js (nodejs.org) puis relance BourinouDownload.", 'BourinouDownload', 'OK', 'Error') | Out-Null
  exit 1
}

# Lien public : demandé à l'admin (start.js le calcule depuis .env)
$script:PublicUrl = $null
function Get-PublicUrl {
  if (-not $script:PublicUrl) { try { $script:PublicUrl = (Invoke-RestMethod "$AdminUrl/api/state" -TimeoutSec 2).publicUrl } catch {} }
  $script:PublicUrl
}

# --- Démarrage avec Windows : un raccourci dans le dossier Démarrage (visible et désactivable dans
# Paramètres > Applications > Démarrage, ou le Gestionnaire des tâches > Applications de démarrage) ---
$StartupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'BourinouDownload.lnk'
$ApprovedKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder'
function Test-Autostart {
  if (-not (Test-Path -LiteralPath $StartupLnk)) { return $false }
  # Windows note « désactivé » dans StartupApproved (1er octet impair) sans supprimer le raccourci
  $v = (Get-ItemProperty $ApprovedKey -Name 'BourinouDownload.lnk' -ErrorAction SilentlyContinue).'BourinouDownload.lnk'
  -not ($v -and ($v[0] -band 1))
}
# Windows affiche dans « Démarrage » le nom du programme visé par le raccourci : on vise donc un petit
# BourinouDownload.exe (compilé ici, une fois) qui ne fait que relancer ce script, au lieu de wscript.exe.
$LauncherExe = Join-Path $Dir 'BourinouDownload.exe'
function New-Launcher {
  if (Test-Path -LiteralPath $LauncherExe) { return }
  $csc = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
  $cs = Join-Path $env:TEMP 'BourinouDownload-launcher.cs'
  Set-Content -LiteralPath $cs -Encoding UTF8 -Value @'
using System.Diagnostics;
using System.IO;
using System.Reflection;
[assembly: AssemblyTitle("BourinouDownload")]
[assembly: AssemblyProduct("BourinouDownload")]
[assembly: AssemblyVersion("1.0.0.0")]
static class Launcher {
  static void Main(string[] args) {
    string d = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
    string extra = args.Length > 0 ? " " + args[0] : "";
    var p = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File \"" + Path.Combine(d, "tray.ps1") + "\"" + extra);
    p.UseShellExecute = false; p.CreateNoWindow = true; p.WorkingDirectory = d;
    Process.Start(p);
  }
}
'@
  & $csc /nologo /target:winexe "/win32icon:$Dir\icon.ico" "/out:$LauncherExe" $cs | Out-Null
  Remove-Item -LiteralPath $cs -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $LauncherExe)) { throw 'compilation du lanceur impossible' }
}
function Write-StartupLnk {
  New-Launcher
  $l = (New-Object -ComObject WScript.Shell).CreateShortcut($StartupLnk)
  $l.TargetPath = $LauncherExe
  $l.Arguments = '-Silencieux'
  $l.WorkingDirectory = $Dir
  $l.IconLocation = "$Dir\icon.ico"
  $l.Description = 'BourinouDownload : partage de fichiers (icône de la zone de notification)'
  $l.Save()
}
function Set-Autostart([bool]$On) {
  if ($On) {
    Write-StartupLnk
    Remove-ItemProperty $ApprovedKey -Name 'BourinouDownload.lnk' -ErrorAction SilentlyContinue  # ré-active si Windows l'avait désactivé
  } else {
    Remove-Item -LiteralPath $StartupLnk -Force -ErrorAction SilentlyContinue
    Remove-ItemProperty $ApprovedKey -Name 'BourinouDownload.lnk' -ErrorAction SilentlyContinue
  }
}
# Première fois : on l'active par défaut (ensuite le choix de l'utilisateur est respecté)
$AutostartMarker = Join-Path $Dir '.autostart-configure'
try {
  if (-not (Test-Path -LiteralPath $AutostartMarker)) { if (-not (Test-Path -LiteralPath $StartupLnk)) { Set-Autostart $true }; Set-Content -LiteralPath $AutostartMarker 'ok' }
  # Raccourci d'une ancienne version (wscript.exe) : mis à jour sans toucher à l'état activé/désactivé
  elseif ((Test-Path -LiteralPath $StartupLnk) -and ((New-Object -ComObject WScript.Shell).CreateShortcut($StartupLnk).TargetPath -ne $LauncherExe)) { Write-StartupLnk }
} catch {}

# --- Icône et menu ---
$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = New-Object System.Drawing.Icon("$Dir\icon.ico")
$tray.Text = 'BourinouDownload : double-clic pour l''admin'
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$miAdmin = $menu.Items.Add('Ouvrir l''admin')
$miAdmin.Font = New-Object System.Drawing.Font($miAdmin.Font, [System.Drawing.FontStyle]::Bold)
$miCopy = $menu.Items.Add('Copier le lien public')
$miView = $menu.Items.Add('Voir la page')
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$miAuto = New-Object System.Windows.Forms.ToolStripMenuItem('Démarrer avec Windows')
$miAuto.CheckOnClick = $false
[void]$menu.Items.Add($miAuto)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$miQuit = $menu.Items.Add('Éteindre le partage')
$tray.ContextMenuStrip = $menu
$menu.Add_Opening({ $miAuto.Checked = Test-Autostart; $u = Get-PublicUrl; $miCopy.Enabled = [bool]$u; $miCopy.Text = $(if ($u) { 'Copier le lien public' } else { 'Pas de lien internet' }) })

function Stop-All {
  $timer.Stop()
  # Arrêt propre : start.js éteint aussi Caddy s'il ne sert plus rien ; sinon arrêt forcé
  if (-not $node.HasExited) {
    Request-Quit
    if (-not $node.WaitForExit(5000)) {
      # server.js arrêté de force : on laisse à start.js le temps d'éteindre Caddy avant de l'arrêter lui aussi
      Stop-NodeOn 3002, 3003
      if (-not $node.WaitForExit(8000)) { Stop-Process -Id $node.Id -Force -ErrorAction SilentlyContinue }
    }
  }
  $tray.Visible = $false
  $tray.Dispose()
  [System.Windows.Forms.Application]::Exit()
}

$miAdmin.Add_Click({ Start-Process $AdminUrl })
$miView.Add_Click({ $u = Get-PublicUrl; Start-Process $(if ($u) { $u } else { $LocalUrl }) })
$miCopy.Add_Click({
  $u = Get-PublicUrl
  if ($u) { try { [System.Windows.Forms.Clipboard]::SetText($u); $tray.ShowBalloonTip(2500, 'Lien copié', $u, 'Info') } catch {} }
})
$miAuto.Add_Click({ try { Set-Autostart (-not (Test-Autostart)) } catch {} })
$miQuit.Add_Click({ Stop-All })
$tray.Add_MouseDoubleClick({ if ($_.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Start-Process $AdminUrl } })

# server.js arrêté (bouton « Éteindre » de l'admin, ou erreur) : l'icône s'en va ; erreur au démarrage = message
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 1500
$timer.Add_Tick({
  if (-not $node.HasExited) { return }
  $timer.Stop()
  if ($node.ExitCode -ne 0) {
    $err = ''
    try { $err = (Get-Content -LiteralPath "$Dir\server-erreurs.log", "$Dir\server.log" -Tail 12 -ErrorAction SilentlyContinue) -join "`n" } catch {}
    [System.Windows.Forms.MessageBox]::Show("Le serveur s'est arrêté (code $($node.ExitCode)).`n`n$err", 'BourinouDownload', 'OK', 'Error') | Out-Null
  }
  Stop-All
})
$timer.Start()

$tray.Visible = $true
if (-not $Silencieux) { $tray.ShowBalloonTip(3000, 'BourinouDownload est lancé', 'Double-clic sur l''icône pour l''admin, clic droit pour le lien public.', 'Info') }
[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex()
