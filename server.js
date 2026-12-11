// BourinouDownload : page publique qui sert les fichiers et dossiers de files.json, derrière Caddy (dossier internet/).
// Chemin : ami → https://ton-domaine → box (port 443) → Caddy → ce serveur (127.0.0.1:3002, jamais ouvert sur internet).
// Seuls les éléments de files.json sont servis (accès par identifiant) ; dans un dossier partagé, rien ne peut en sortir.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const asset = require('./assets');
const list = require('./list');
const settings = require('./settings');
const share = require('./share');
const zip = require('./zip');
const transfers = require('./transfers');
const { human } = require('./format');

// zlib.crc32 (zips) : Node 20.15+ ou 22.2+ ; absent de Node 21 et des versions plus anciennes
if (typeof require('zlib').crc32 !== 'function') {
  console.error(`\n  Node ${process.versions.node} est trop ancien : il faut Node 20.15 ou plus (22.2 ou plus pour la branche 22).\n`);
  process.exit(1);
}

const PORT = 3002;
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };

// ---------- Pages ----------
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Un nom de fichier NTFS peut contenir un demi-caractère UTF-16 isolé, que encodeURIComponent refuse : on le remplace
const enc = s => encodeURIComponent(String(s).toWellFormed());
const encPath = rel => rel.split('/').map(enc).join('/');
const ICONS = { zip: '📦', rar: '📦', '7z': '📦', exe: '⚙️', msi: '⚙️', mp4: '🎬', mkv: '🎬', webm: '🎬', mov: '🎬', mp3: '🎵', wav: '🎵', flac: '🎵', ogg: '🎵', png: '🖼️', jpg: '🖼️', jpeg: '🖼️', gif: '🖼️', webp: '🖼️', pdf: '📄', txt: '📄', docx: '📄', iso: '💿' };
const icon = n => { const ext = (n.split('.').pop() || '').toLowerCase(); return Object.hasOwn(ICONS, ext) ? ICONS[ext] : '📄'; };
const STATE_TXT = { absent: 'introuvable sur le PC', autre: 'pas un fichier ni un dossier' };
const badge = '<span class="badge">02</span>'; // 02 = Kagamine Rin & Len (thème des pages)

// Une ligne de la liste : zone cliquable (icône, titre, détail) puis boutons. dl = lien de téléchargement.
const row = ({ href, dl, ico, title, small, buttons = '' }) => `<div class="carte"><a class="m" href="${href}"${dl ? ' data-dl' : ''}><span class="i">${ico}</span>
  <span class="t"><b>${esc(title)}</b><small>${small}</small></span></a>${buttons}</div>`;
const button = (href, text, cls = 'btn', title = '') => `<a class="${cls}" href="${href}" data-dl${title ? ` title="${title}"` : ''}>${text}</a>`;

// Script des pages publiques (constant) : son empreinte va dans la Content-Security-Policy, aucun autre script ne peut tourner
const PAGE_JS = `// Téléchargements : on demande d'abord s'il reste une place. Plus de place = un message ici,
// pas un téléchargement raté dans le navigateur.
document.addEventListener('click', async e => {
  const a = e.target.closest('a[data-dl]');
  if (!a || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  let why = null;
  try { why = (await (await fetch('/places', { cache: 'no-store' })).json()).why; } catch {}
  if (!why) { location.href = a.href; return; }
  const t = document.getElementById('toast');
  t.textContent = why;
  t.hidden = false; clearTimeout(t.timer); t.timer = setTimeout(() => { t.hidden = true; }, 6000);
});
// « Ouvrir l'admin » seulement sur le PC qui partage : ce navigateur a été marqué (lien « Voir la page » de l'admin, ?moi)
// et l'admin répond sur localhost. Chez les autres, aucun test : pas de demande d'accès au réseau local.
(() => {
  const q = new URLSearchParams(location.search);
  if (q.has('moi')) { localStorage.setItem('bd-moi', '1'); history.replaceState(null, '', location.pathname); }
  if (q.has('pasmoi')) { localStorage.removeItem('bd-moi'); history.replaceState(null, '', location.pathname); }
  if (!localStorage.getItem('bd-moi')) return;
  fetch('http://localhost:3003/api/ping', { signal: AbortSignal.timeout(2000) })
    .then(r => r.ok && r.json()).then(j => { if (j && j.ok) document.getElementById('admin').hidden = false; }).catch(() => {});
})();
`;
const CSP = "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' http://localhost:3003; "
  + `script-src 'sha256-${crypto.createHash('sha256').update(PAGE_JS).digest('base64')}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;

function layout(title, sub, body) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · BourinouDownload</title>
<meta name="robots" content="noindex,nofollow">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>📦</text></svg>">
<link rel="stylesheet" href="/style.css">
</head><body>
<nav class="nav"><a class="logo" href="/">Bourinou</a><span class="sp"></span><a class="btn sec" id="admin" href="http://localhost:3003" hidden>Ouvrir l'admin</a><span class="tag">Téléchargements</span></nav>
<main>
${body.replace('%SUB%', () => sub)}
</main>
<footer>© 2026 Dimitri PAPE. Tous droits réservés.</footer>
<div class="toast" id="toast" role="status" hidden></div>
<script>${PAGE_JS}</script>
</body></html>`;
}

function homePage({ items, error }) {
  const rows = items.map(f => {
    if (f.state === 'ok') {
      const href = `/f/${f.id}/${enc(f.name)}`;
      return row({ href, dl: true, ico: icon(f.name), title: f.desc, small: `${esc(f.name)} · ${human(f.size)}`, buttons: button(href, 'Télécharger') });
    }
    if (f.state === 'dossier') {
      const info = share.folderInfo(f.abs), zipHref = `/z/${f.id}/`;
      return row({ href: zipHref, dl: true, ico: '📁', title: f.desc,
        small: `${esc(f.name)}.zip · ${info ? `${info.n} fichier(s) · ${human(info.size)}` : 'taille en calcul…'} · une fois téléchargé : clic droit → Extraire tout`,
        buttons: `<a class="btn sec" href="/d/${f.id}/" title="Voir le contenu et prendre des fichiers un par un">Ouvrir</a>${button(zipHref, 'Télécharger')}` });
    }
    return `<div class="carte off"><span class="i">🚫</span>
  <span class="t"><b>${esc(f.desc)}</b><small>${esc(f.name)} · ${STATE_TXT[f.state]}</small></span></div>`;
  }).join('\n');
  const { perVisitor } = settings.get();
  return layout('Accueil', `Clique pour télécharger${perVisitor ? ` (${perVisitor} à la fois max)` : ''}`,
    `<div class="cadre avec-mascotte"><img class="mascotte" src="/img/rinlen.webp" alt="">${badge}<h1>Fichiers partagés</h1><p class="sous">%SUB%</p></div>
${error ? '<div class="err">⚠️ Liste momentanément indisponible, réessaie dans un moment.</div>' : ''}
${rows || (error ? '' : '<p class="vide">Rien à télécharger pour l\'instant… OwO</p>')}`);
}

function dirPage(item, rel, abs) {
  const base = `/d/${item.id}/` + (rel ? encPath(rel) + '/' : '');
  const rows = share.listDir(abs).map(x => x.dir
    ? row({ href: `${base}${enc(x.name)}/`, ico: '📁', title: x.name, small: 'dossier',
      buttons: button(`/z/${item.id}/${encPath(rel ? rel + '/' + x.name : x.name)}`, '.zip', 'btn sec', 'Ce dossier en .zip') })
    : row({ href: base + enc(x.name), dl: true, ico: icon(x.name), title: x.name, small: human(x.size),
      buttons: button(base + enc(x.name), 'Télécharger') })).join('\n');
  // Fil d'Ariane : Accueil / Dossier partagé / sous / dossier
  const segs = rel ? rel.split('/') : [];
  let crumbs = `<a href="/">Accueil</a> / <a href="/d/${item.id}/">${esc(item.desc)}</a>`;
  segs.forEach((s, i) => { crumbs += ` / <a href="/d/${item.id}/${encPath(segs.slice(0, i + 1).join('/'))}/">${esc(s)}</a>`; });
  const title = segs.length ? segs[segs.length - 1] : item.desc;
  return layout(title, crumbs, `<div class="cadre">${badge}<h1>📁 ${esc(title)}</h1><p class="sous">%SUB%</p></div>
${button(`/z/${item.id}/${rel ? encPath(rel) : ''}`, 'Tout télécharger (.zip)', 'btn big')}
${rows || '<p class="vide">Dossier vide… OwO</p>'}`);
}

// Plus de place : une page normale (pas un téléchargement raté), au cas où le script de la page n'a pas pu prévenir
const busyPage = why => layout('Patience', esc(why), `<div class="cadre">${badge}<h1>Un peu de patience</h1>
<p class="sous">%SUB%</p></div><a class="btn big" href="/">Retour à la liste</a>`);

// ---------- Envois ----------
const disposition = name => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${enc(name)}`;

// Range (reprise des téléchargements). If-Range : on ne reprend que si le fichier/dossier n'a pas changé.
// Complète head (Content-Length, Content-Range) et renvoie { start, end, code }, ou null (416 déjà envoyé).
function pickRange(req, res, size, head) {
  let start = 0, end = size - 1, code = 200;
  const ir = req.headers['if-range'];
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && size > 0 && (m[1] || m[2]) && !(m[1] && m[2] && +m[2] < +m[1]) && (!ir || ir === head.ETag || ir === head['Last-Modified'])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], size - 1); }
    else start = Math.max(0, size - +m[2]);
    if (start > end || start >= size) { res.writeHead(416, { ...SEC, 'Content-Range': `bytes */${size}` }); res.end(); return null; }
    code = 206; head['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  head['Content-Length'] = size ? end - start + 1 : 0;
  return { start, end, code };
}

// Commun aux fichiers et aux zips : plage demandée, place libre, en-têtes, suivi, puis body(start, end, out) envoie les octets
async function deliver(req, res, { name, label, kind, size, type, etag, modified, body }) {
  const head = { ...SEC, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    ETag: etag, 'Last-Modified': modified.toUTCString(), 'Content-Disposition': disposition(name) };
  const r = pickRange(req, res, size, head);
  if (!r) return;
  if (req.method === 'HEAD' || size === 0) { res.writeHead(r.code, head); return res.end(); }
  const why = transfers.take(req, res);
  if (why) return html(req, res, busyPage(why), 429);
  res.writeHead(r.code, head);
  transfers.track(req, res, label, kind, size, r.start);
  const streams = new Set();
  res.once('close', () => { for (const s of streams) s.destroy(); });
  try {
    await body(r.start, r.end, buf => transfers.send(res, buf), streams);
    res.end();
  } catch (err) {
    if (!res.destroyed) { transfers.log(`⚠  ${label} interrompu : ${err.message}`); res.destroy(); }
  }
}

function sendFile(req, res, abs, label) {
  let st;
  try { st = fs.statSync(abs); } catch { return notFound(res); }
  // Verrouillé par un autre programme : une vraie réponse d'erreur, pas un téléchargement coupé dès le début
  try { fs.closeSync(fs.openSync(abs, 'r')); } catch {
    res.writeHead(503, { ...SEC, 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '30' });
    return res.end('Fichier momentanément illisible (utilisé par un autre programme) : réessaie dans un moment.');
  }
  return deliver(req, res, {
    name: path.basename(abs), label, kind: 'fichier', size: st.size, type: 'application/octet-stream',
    etag: `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`, modified: st.mtime,
    body: async (start, end, out, streams) => {
      const s = fs.createReadStream(abs, { start, end });
      streams.add(s);
      let n = 0;
      for await (const c of s) { n += c.length; await out(c); }
      if (n !== end - start + 1) throw new Error('le fichier a changé de taille pendant l\'envoi');
    },
  });
}

async function sendZip(req, res, root, name, label) {
  // HEAD : liste gardée quelques secondes ; téléchargement : liste relue (un fichier modifié ne doit pas donner un zip faux)
  // Plus de place : refus avant de parcourir le disque. Des demandes simultanées du même dossier partagent un seul parcours.
  const head = req.method === 'HEAD', who = transfers.ip(req);
  if (!head) { const why = transfers.refusal(who); if (why) return html(req, res, busyPage(why), 429); }
  // Reprise : on repart du plan du zip déjà commencé (celui de l'If-Range ; sans If-Range, le dernier que ce visiteur a
  // commencé pour ce dossier), s'il tient encore, même si le dossier a changé depuis. Voir « Plans figés » dans zip.js.
  let m = null;
  const from = /^bytes=(\d+)-/.exec(req.headers.range || '');
  if (!head && from && +from[1] > 0) {
    const ir = req.headers['if-range'];
    m = zip.frozen(ir || zip.lastOf(who, root), root);
    if (m && !(await zip.usable(m, +from[1]))) m = null;
    if (res.destroyed) return;
  }
  if (!m) {
    const entries = await (head ? share.walkCached(root) : share.walkShared(root));
    if (res.destroyed) return;
    if (entries.skipped.length && !head) {
      transfers.log(`⚠  ${label}.zip : ${entries.skipped.length} fichier(s) illisible(s) laissé(s) de côté : ${entries.skipped.slice(0, 5).join(', ')}${entries.skipped.length > 5 ? '…' : ''}`);
    }
    // Le zip est identique tant que le dossier ne change pas : ETag = empreinte de la liste (nom, taille, date)
    const sig = root + '\n' + entries.map(e => `${e.rel}|${e.size}|${e.mtime.getTime()}`).join('\n');
    const etag = '"z' + crypto.createHash('sha1').update(sig).digest('hex').slice(0, 20) + '"';
    m = head ? { etag, entries, p: zip.plan(entries), modified: new Date(entries.reduce((t, e) => Math.max(t, e.mtime.getTime()), 0) || Date.now()) }
      : zip.freeze(root, entries, etag);
  }
  if (!head) zip.note(who, root, m.etag);
  return deliver(req, res, {
    name, label: label + '.zip', kind: 'zip', size: m.p.total, type: 'application/zip', etag: m.etag, modified: m.modified,
    body: (start, end, out, streams) => zip.stream(m.entries, m.p, start, end, out, streams),
  });
}

// ---------- Routes ----------
function html(req, res, body, code = 200) {
  res.writeHead(code, { ...SEC, 'Content-Security-Policy': CSP, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
}
function notFound(res) {
  res.writeHead(404, { ...SEC, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Introuvable (le fichier a peut-être été retiré de la liste).');
}

function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...SEC, Allow: 'GET, HEAD' }); return res.end(); }
  let p = '';
  try { p = new URL(req.url, 'http://x').pathname; } catch {}
  if (p === '/') return html(req, res, homePage(list.load()));
  if (p === '/places') {
    res.writeHead(200, { ...SEC, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ why: transfers.refusal(transfers.ip(req)) }));
  }
  if (asset(req, res, p, SEC)) return;

  const m = /^\/([fdz])\/([0-9a-f]{12})(?:\/(.*))?$/.exec(p);
  const item = m && list.load().items.find(x => x.id === m[2]);
  if (!item) return notFound(res);
  if (m[1] === 'f') return item.state === 'ok' ? sendFile(req, res, item.abs, item.name) : notFound(res);
  if (item.state !== 'dossier') return notFound(res);

  // Segments décodés un par un : un %2F ne peut pas créer de séparateur
  let segs;
  try { segs = (m[3] || '').split('/').filter(Boolean).map(decodeURIComponent); } catch { return notFound(res); }
  if (segs.some(s => s.includes('/'))) return notFound(res);
  const rel = segs.join('/');
  const abs = share.resolveIn(item.abs, rel);
  let st;
  try { st = abs && fs.statSync(abs); } catch {}
  if (!st) return notFound(res);
  const label = rel ? `${item.name}/${rel}` : item.name;

  if (m[1] === 'z') return st.isDirectory() ? sendZip(req, res, abs, (segs[segs.length - 1] || item.name) + '.zip', label) : notFound(res);
  if (st.isDirectory()) {
    if (!p.endsWith('/')) { res.writeHead(301, { ...SEC, Location: p + '/' }); return res.end(); }
    return html(req, res, dirPage(item, rel, abs));
  }
  if (st.isFile()) return sendFile(req, res, abs, label);
  notFound(res);
}

// Une erreur imprévue sur une requête ne doit jamais arrêter le serveur
const server = http.createServer((req, res) => {
  const fail = err => {
    transfers.log(`⚠  erreur sur ${req.url} : ${err && err.message}`);
    if (res.headersSent) return res.destroy();
    res.writeHead(500, { ...SEC, 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Erreur du serveur.');
  };
  try { Promise.resolve(handle(req, res)).catch(fail); } catch (err) { fail(err); }
});
server.requestTimeout = 0; // gros téléchargements lents : pas de coupure
// Arrêt demandé (Ctrl+C…) : sortie normale, pour que le cache des CRC soit enregistré
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) { try { process.on(sig, () => process.exit(0)); } catch {} }

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `\n  Le port ${PORT} est déjà pris (BourinouDownload déjà ouvert ?)\n` : e);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  const publicUrl = process.env.PUBLIC_URL || null;
  require('./admin')({ publicUrl, localUrl: `http://localhost:${PORT}` });
  const { items, error } = list.load();
  console.log('\n  BourinouDownload');
  console.log('  Admin      : http://localhost:3003  (sur ce PC seulement)');
  console.log(`  Page       : http://localhost:${PORT}`);
  console.log(publicUrl ? `  À partager : ${publicUrl}` : '  Pas de lien internet (voir .env et internet/ dans le README)');
  if (error) console.log(`  ⚠ ${error}`);
  else {
    const ok = i => i.state === 'ok' || i.state === 'dossier';
    console.log(`  ${items.filter(ok).length}/${items.length} élément(s) dispo (files.json relu à chaque visite, pas besoin de relancer) :`);
    for (const i of items) console.log(`    ${ok(i) ? '✓' : '✗'} ${i.state === 'dossier' ? '📁 ' : ''}${i.desc}  →  ${i.abs}${ok(i) ? '' : '  (' + STATE_TXT[i.state] + ')'}`);
  }
  console.log('');
});
