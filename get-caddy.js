// Télécharge Caddy avec le module DNS Cloudflare (service officiel de caddyserver.com) dans internet/.
//   node get-caddy.js [dossier]
'use strict';
const fs = require('fs');
const path = require('path');

const os = { win32: 'windows', darwin: 'darwin', linux: 'linux', freebsd: 'freebsd' }[process.platform];
const arch = { x64: 'amd64', arm64: 'arm64', arm: 'arm' }[process.arch];
if (!os || !arch) { console.error(`Plateforme non gérée : ${process.platform} ${process.arch}`); process.exit(1); }
const dir = path.resolve(__dirname, process.argv[2] || 'internet');
const file = path.join(dir, os === 'windows' ? 'caddy.exe' : 'caddy');
const url = `https://caddyserver.com/api/download?os=${os}&arch=${arch}&p=github.com%2Fcaddy-dns%2Fcloudflare`;

(async () => {
  console.log(`Téléchargement de Caddy (${os} ${arch})…`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()), { mode: 0o755 });
  console.log(`OK : ${file}`);
})().catch(e => { console.error('Échec :', e.message); process.exit(1); });
