// Fenêtre de choix du système pour l'admin (fichiers multiples ou un dossier). Une seule ouverte à la fois.
//   Windows : PowerShell (au premier plan) ; macOS : osascript ; Linux : zenity, sinon kdialog.
//   pick(type) → { paths: [...] } (vide si annulé), ou { manual: true } s'il n'y a pas de fenêtre de choix (chemin à taper).
'use strict';
const { execFile } = require('child_process');

const WIN_PS = type => `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; FormBorderStyle = 'None'; Opacity = 0; StartPosition = 'CenterScreen'; Width = 1; Height = 1 }
$owner.Show()
# Lancé en arrière-plan (icône de la zone de notification), Windows refuse de passer devant le navigateur :
# un appui simulé sur Alt lève ce verrou, puis la fenêtre (et donc le sélecteur) passe au premier plan.
Add-Type -Namespace BD -Name Fg -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
[BD.Fg]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [BD.Fg]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
[void][BD.Fg]::SetForegroundWindow($owner.Handle); $owner.Activate()
$paths = @()
if ('${type}' -eq 'folder') {
  $d = New-Object System.Windows.Forms.FolderBrowserDialog
  $d.Description = 'Dossier à partager'
  if ($d.PSObject.Properties['UseDescriptionForTitle']) { $d.UseDescriptionForTitle = $true }
  if ($d.ShowDialog($owner) -eq 'OK') { $paths = @($d.SelectedPath) }
} else {
  $d = New-Object System.Windows.Forms.OpenFileDialog -Property @{ Multiselect = $true; Title = 'Fichier(s) à partager' }
  if ($d.ShowDialog($owner) -eq 'OK') { $paths = @($d.FileNames) }
}
$owner.Close()
ConvertTo-Json -InputObject @($paths) -Compress`;

function pickWindows(type) {
  const enc = Buffer.from(WIN_PS(type), 'utf16le').toString('base64');
  const run = exe => new Promise((ok, ko) => execFile(exe, ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', enc],
    { windowsHide: true, maxBuffer: 1 << 22 }, (err, out) => err ? ko(err) : ok(out)));
  // pwsh 7 = sélecteur de dossier moderne ; sinon Windows PowerShell
  return run('pwsh.exe').catch(e => e.code === 'ENOENT' ? run('powershell.exe') : Promise.reject(e))
    .then(out => {
      const v = JSON.parse(out.trim() || '[]');
      return { paths: (Array.isArray(v) ? v : [v]).filter(p => typeof p === 'string' && p) };
    });
}

const OSA_FILES = [
  'set l to choose file with prompt "Fichier(s) à partager" with multiple selections allowed',
  'set o to ""',
  'repeat with f in l',
  'set o to o & POSIX path of f & linefeed',
  'end repeat',
  'o',
].join('\n');
const UNIX = {
  darwin: t => [['osascript', ['-e', t === 'folder' ? 'POSIX path of (choose folder with prompt "Dossier à partager")' : OSA_FILES]]],
  linux: t => [
    ['zenity', ['--file-selection', '--separator=\n', ...(t === 'folder' ? ['--directory', '--title=Dossier à partager'] : ['--multiple', '--title=Fichier(s) à partager'])]],
    ['kdialog', t === 'folder' ? ['--getexistingdirectory', '.'] : ['--getopenfilename', '.', '--multiple', '--separate-output']],
  ],
};
// Un chemin par ligne. Annulé = code d'erreur 1 (zenity, kdialog, parfois avec des avertissements GTK/Qt sans
// importance) ou -128 (osascript) ; programme absent ou sans écran = on essaie le suivant.
const NO_SCREEN = /cannot open display|unable to init|could not connect to display|no protocol specified/i;
function pickUnix(type) {
  const tools = (UNIX[process.platform] || UNIX.linux)(type);
  const tryAt = i => i >= tools.length ? Promise.resolve({ manual: true }) : new Promise(ok => execFile(tools[i][0], tools[i][1], { maxBuffer: 1 << 22 },
    (err, out, errOut) => {
      const msg = String(errOut || '').trim();
      const failed = process.platform === 'darwin' ? msg && !/-128/.test(msg) : NO_SCREEN.test(msg) || (typeof err?.code === 'number' && err.code > 1);
      if (err && (err.code === 'ENOENT' || failed)) return ok(tryAt(i + 1));
      ok({ paths: err ? [] : out.split(/\r?\n/).map(p => p.length > 1 ? p.replace(/\/$/, '') : p).filter(Boolean) });
    }));
  return tryAt(0);
}

let busy = false;
async function pick(type) {
  if (busy) throw new Error('Une fenêtre de choix est déjà ouverte (regarde dans la barre des tâches ou avec Alt+Tab)');
  busy = true;
  try { return await (process.platform === 'win32' ? pickWindows : pickUnix)(type === 'folder' ? 'folder' : 'file'); }
  finally { busy = false; }
}

module.exports = { pick };
