// Accès aux dossiers partagés : rien ne doit en sortir (pas de .., pas de :, pas de raccourci ou jonction qui mène
// ailleurs), et les fichiers système Windows restent cachés.
'use strict';
const fs = require('fs');
const path = require('path');
const { fold } = require('./list');

// Caractères interdits dans un nom demandé : ceux de Windows sous Windows ; ailleurs ils sont permis dans les noms de fichiers
const BAD = process.platform === 'win32' ? /[\\:*?"<>|\x00-\x1f]/ : /\x00/;
const SKIP = new Set(['desktop.ini', 'thumbs.db']);
const hidden = name => SKIP.has(name.toLowerCase());

// Chemin relatif demandé par le navigateur → chemin absolu DANS le dossier partagé, sinon null.
function resolveIn(root, rel) {
  const segs = rel.split('/').filter(Boolean);
  if (segs.some(s => s === '.' || s === '..' || hidden(s) || BAD.test(s))) return null;
  const abs = path.join(root, ...segs);
  try {
    const top = fs.realpathSync.native(root), real = fs.realpathSync.native(abs);
    const a = fold(real), b = fold(top);
    if (a !== b && !a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)) return null;
    // Vrai nom, pas le nom court Windows (DESKTO~1.INI) : les fichiers système restent cachés
    if (real.slice(top.length).split(/[\\/]/).some(hidden)) return null;
  } catch { return null; }
  return abs;
}

// Contenu d'un dossier pour sa page : sous-dossiers puis fichiers, triés ; raccourcis et fichiers système ignorés
function listDir(abs) {
  let ents = [];
  try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch {}
  const list = [];
  for (const e of ents) {
    if (e.isSymbolicLink() || hidden(e.name)) continue;
    let st;
    try { st = fs.statSync(path.join(abs, e.name)); } catch { continue; }
    if (st.isDirectory() || st.isFile()) list.push({ name: e.name, dir: st.isDirectory(), size: st.size });
  }
  return list.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' }));
}

// Tout le contenu d'un dossier, récursif et asynchrone (un très gros dossier ne fige pas le serveur).
// [{ rel: 'sous/fichier.txt' (ou 'sous/' pour un dossier), abs, size, mtime, dir }]
async function walk(root) {
  const out = [];
  const rec = async (dir, rel) => {
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.isSymbolicLink() || hidden(e.name)) continue;
      const abs = path.join(dir, e.name), r = rel + e.name;
      let st;
      try { st = await fs.promises.stat(abs); } catch { continue; }
      if (st.isDirectory()) { out.push({ rel: r + '/', abs, size: 0, mtime: st.mtime, dir: true }); await rec(abs, r + '/'); }
      else if (st.isFile()) out.push({ rel: r, abs, size: st.size, mtime: st.mtime, dir: false });
    }
  };
  await rec(root, '');
  return out;
}

// Liste pour un zip : sans les fichiers qu'on ne peut pas ouvrir maintenant (verrouillés par un programme, droits
// refusés, supprimés entre-temps). Mieux vaut un zip sans eux qu'un téléchargement coupé en arrivant dessus.
// Les noms écartés sont dans la propriété skipped de la liste.
async function walkZip(root) {
  const all = await walk(root);
  const bad = new Set();
  let i = 0;
  const worker = async () => {
    while (i < all.length) {
      const e = all[i++];
      if (e.dir) continue;
      try { await (await fs.promises.open(e.abs, 'r')).close(); } catch { bad.add(e); }
    }
  };
  await Promise.all(Array.from({ length: 32 }, worker));
  const ok = bad.size ? all.filter(e => !bad.has(e)) : all;
  ok.skipped = [...bad].map(e => e.rel);
  return ok;
}

// Même liste gardée quelques secondes et partagée entre requêtes simultanées (HEAD répétés, page d'accueil).
// Les téléchargements, eux, relisent toujours le disque : un fichier modifié ne doit pas donner un zip faux.
function cached(ttl, scan = walk) {
  const cache = new Map(); // dossier → { at, p }
  return root => {
    const now = Date.now();
    for (const [k, v] of cache) if (now - v.at > ttl) cache.delete(k);
    if (!cache.has(root)) {
      const p = scan(root);
      cache.set(root, { at: now, p });
      p.catch(() => cache.delete(root));
    }
    return cache.get(root).p;
  };
}
const walkCached = cached(30000, walkZip); // HEAD d'un zip : même liste que le téléchargement

// Téléchargements : liste relue à chaque fois, mais un seul parcours pour les demandes simultanées du même dossier
// (des requêtes en rafale ne lancent pas autant de parcours du disque).
const walking = new Map(); // dossier → parcours en cours
function walkShared(root) {
  if (!walking.has(root)) {
    const p = walkZip(root).finally(() => walking.delete(root));
    walking.set(root, p);
  }
  return walking.get(root);
}
const walkSlow = cached(120000);

// Nombre de fichiers et taille d'un dossier pour l'accueil, ou null tant que le calcul (en arrière-plan) n'est pas fini
const info = new Map();
function folderInfo(abs) {
  walkSlow(abs).then(all => info.set(abs, { n: all.filter(e => !e.dir).length, size: all.reduce((s, e) => s + e.size, 0) }))
    .catch(() => info.delete(abs));
  return info.get(abs) || null;
}

module.exports = { resolveIn, listDir, walk, walkCached, walkShared, folderInfo };
