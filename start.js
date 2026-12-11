// BourinouDownload : lance Caddy (lien internet HTTPS, si .env le configure) puis server.js. Windows, macOS et Linux.
//   node start.js           (ajoute --admin pour ouvrir l'admin dans le navigateur)
// Ctrl+C ou le bouton « Éteindre » de l'admin arrêtent tout, Caddy compris (sauf s'il sert encore un autre site).
// Seul le Caddy de CADDY_DIR est lancé, réutilisé ou arrêté : un autre Caddy de la machine n'est jamais touché.
'use strict';
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, execFile } = require('child_process');

const DIR = __dirname;
const WIN = process.platform === 'win32';

// Lancé par l'icône Windows (aucune console) : la sortie de ce script et de server.js va dans server.log et
// server-erreurs.log. Journal impossible à ouvrir (verrouillé) : on tourne quand même, sans journal.
let outLog = 'inherit', errLog = 'inherit';
if (process.env.BD_LOG === '1') {
  const open = name => { try { return fs.openSync(path.join(DIR, name), 'w'); } catch { return 'ignore'; } };
  outLog = open('server.log'); errLog = open('server-erreurs.log');
  const to = fd => (...a) => { if (fd !== 'ignore') try { fs.writeSync(fd, a.join(' ') + '\n'); } catch {} };
  console.log = to(outLog); console.error = to(errLog);
  process.on('uncaughtException', e => { console.error(e && e.stack || e); process.exit(1); });
}

// .env : lignes NOM=valeur (guillemets possibles), # pour les commentaires. Aucune dépendance npm.
function readEnv(file) {
  const out = {};
  let txt;
  try { txt = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of txt.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|(.*?))(?:\s+#.*)?\s*$/);
    if (m) out[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

const env = readEnv(path.join(DIR, '.env'));
const domain = (env.DOWNLOAD_DOMAIN || '').trim();
const port = Number(env.DOWNLOAD_PORT) || 443;
const caddyDir = path.resolve(DIR, env.CADDY_DIR || 'internet');
const shared = (env.CADDY_SHARED_PORTS || '').split(/[\s,;]+/).map(Number).filter(p => p > 0 && p < 65536);
const caddyBin = path.join(caddyDir, WIN ? 'caddy.exe' : 'caddy');
const caddyfile = path.join(caddyDir, 'Caddyfile');
// Un Caddy partagé a son propre .env (jeton, domaines de tous ses sites) ; sinon celui de ce dossier
const caddyEnv = fs.existsSync(path.join(caddyDir, '.env')) ? path.join(caddyDir, '.env') : path.join(DIR, '.env');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const listening = p => new Promise(ok => {
  const s = net.connect({ host: '127.0.0.1', port: p });
  const end = v => { s.destroy(); ok(v); };
  s.setTimeout(800, () => end(false));
  s.once('connect', () => end(true));
  s.once('error', () => end(false));
});
const sharedInUse = async () => (await Promise.all(shared.map(listening))).some(Boolean);

// Processus de CE caddy (même fichier), qu'il ait été lancé par ce script ou par un autre site du même Caddy
const caddyPids = () => new Promise(ok => {
  const pids = out => String(out || '').split(/\s+/).map(Number).filter(Boolean);
  if (!WIN) return execFile('pgrep', ['-f', '--', caddyBin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')], (e, out) => ok(pids(out)));
  const ps = `Get-CimInstance Win32_Process -Filter "Name='caddy.exe'" | Where-Object ExecutablePath -eq '${caddyBin.replace(/'/g, "''")}' | ForEach-Object ProcessId`;
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (e, out) => ok(pids(out)));
});
// Lance Caddy (détaché : il peut servir d'autres sites après nous). null s'il n'a pas pu démarrer : un caddy qui
// n'est pas un programme valide (téléchargement coupé) fait échouer spawn tout de suite.
function launchCaddy(mode) {
  try {
    const log = fs.openSync(path.join(caddyDir, 'caddy.log'), mode);
    const caddy = spawn(caddyBin, ['run', '--config', caddyfile, '--adapter', 'caddyfile', '--envfile', caddyEnv],
      { cwd: caddyDir, stdio: ['ignore', log, log], detached: true, windowsHide: true });
    fs.closeSync(log);
    caddy.on('error', e => console.error('  ⚠ Caddy :', e.message));
    caddy.unref();
    return caddy;
  } catch (e) { console.error('  ⚠ Caddy :', e.message); return null; }
}
const stopCaddy = async () => { for (const pid of await caddyPids()) { try { process.kill(pid); } catch {} } };

(async () => {
  let publicUrl = null, caddyDown = false;
  if (!domain) console.log('  Pas de DOWNLOAD_DOMAIN dans .env : local seulement.');
  else if (!fs.existsSync(caddyBin) || !fs.existsSync(caddyfile)) console.log(`  Pas de Caddy dans ${caddyDir} (node get-caddy.js) : local seulement.`);
  else {
    if ((await caddyPids()).length) console.log('  Caddy tourne déjà : on s\'en sert.');
    else {
      const caddy = launchCaddy('w');
      if (caddy) await sleep(1500);
      if (!caddy || caddy.exitCode !== null) { caddyDown = true; console.error(`  ⚠ Caddy s'est arrêté, voir ${path.join(caddyDir, 'caddy.log')} : local seulement.`); }
    }
    // Caddy arrêté dès le départ : pas de lien public à annoncer
    if (!caddyDown) publicUrl = port === 443 ? `https://${domain}` : `https://${domain}:${port}`;
  }

  const srv = spawn(process.execPath, [path.join(DIR, 'server.js')], {
    cwd: DIR, stdio: [outLog === 'inherit' ? 'inherit' : 'ignore', outLog, errLog], windowsHide: true,
    env: { ...process.env, PUBLIC_URL: publicUrl || '', OPEN_ADMIN: process.argv.includes('--admin') ? '1' : '' },
  });
  let stopping = false;
  // Caddy arrêté en cours de route (plantage, fermé à la main) : le lien public ne répond plus. On le relance,
  // trois fois au plus, et on le dit dans le journal.
  if (publicUrl) {
    let relaunches = 0;
    const watch = setInterval(async () => {
      if (stopping || await listening(port) || (await caddyPids()).length) return;
      if (stopping) return;
      if (relaunches >= 3) { clearInterval(watch); return console.error(`  ⚠ Caddy ne tient pas : le lien public ne marche plus, voir ${path.join(caddyDir, 'caddy.log')}`); }
      relaunches++;
      console.error(`  ⚠ Caddy s'est arrêté : relance (${relaunches}/3).`);
      launchCaddy('a');
    }, 30000);
    watch.unref();
  }
  srv.on('exit', async code => {
    if (stopping) return;
    stopping = true;
    // Caddy reste allumé tant qu'un autre site qu'il sert tourne (CADDY_SHARED_PORTS)
    // ni si une autre instance de BourinouDownload tient encore le port 3002 (double lancement)
    if (publicUrl && !(await sharedInUse()) && !(await listening(3002))) await stopCaddy();
    process.exit(code ?? 1);
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) { try { process.on(sig, () => srv.kill()); } catch {} }
})();
