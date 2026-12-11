// ZIP « stocké » (sans compression) écrit pendant l'envoi : démarre tout de suite, va à la vitesse de l'upload, taille
// exacte connue d'avance (barre de progression côté navigateur). ZIP64 automatique au-delà de 4 Go. Reprise (Range).
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const M32 = 0xFFFFFFFF;

function dosTime(d) {
  const y = Math.min(2107, Math.max(1980, d.getFullYear()));
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

const headerLen = e => 30 + e.nameB.length + (e.z64 ? 20 : 0);
const descLen = e => (e.dir ? 0 : e.z64 ? 24 : 16);

// Place chaque entrée (liste de share.walk) dans le zip et calcule la taille totale. Modifie les entrées.
function plan(entries) {
  let off = 0;
  for (const e of entries) {
    e.nameB = Buffer.from(e.rel, 'utf8');
    e.z64 = e.size >= M32;
    e.off = off;
    off += headerLen(e) + e.size + descLen(e);
  }
  const cdStart = off;
  let cdSize = 0;
  for (const e of entries) {
    e.cdExtra = (e.z64 ? 16 : 0) + (e.off >= M32 ? 8 : 0);
    cdSize += 46 + e.nameB.length + (e.cdExtra ? 4 + e.cdExtra : 0);
  }
  const z64 = entries.length >= 0xFFFF || cdStart >= M32 || cdSize >= M32;
  return { cdStart, cdSize, z64, total: cdStart + cdSize + (z64 ? 76 : 0) + 22 };
}

function localHeader(e) {
  const b = Buffer.alloc(headerLen(e));
  const [t, d] = dosTime(e.mtime);
  b.writeUInt32LE(0x04034b50, 0); b.writeUInt16LE(e.z64 ? 45 : 20, 4);
  b.writeUInt16LE(e.dir ? 0x0800 : 0x0808, 6); // UTF-8 (+ descripteur après les données pour les fichiers)
  b.writeUInt16LE(0, 8); b.writeUInt16LE(t, 10); b.writeUInt16LE(d, 12);
  b.writeUInt32LE(0, 14); b.writeUInt32LE(e.z64 ? M32 : 0, 18); b.writeUInt32LE(e.z64 ? M32 : 0, 22);
  b.writeUInt16LE(e.nameB.length, 26); b.writeUInt16LE(e.z64 ? 20 : 0, 28);
  e.nameB.copy(b, 30);
  if (e.z64) { const x = 30 + e.nameB.length; b.writeUInt16LE(1, x); b.writeUInt16LE(16, x + 2); } // vraies tailles dans le descripteur
  return b;
}

function descriptor(e) {
  const b = Buffer.alloc(descLen(e));
  b.writeUInt32LE(0x08074b50, 0); b.writeUInt32LE(e.crc, 4);
  if (e.z64) { b.writeBigUInt64LE(BigInt(e.size), 8); b.writeBigUInt64LE(BigInt(e.size), 16); }
  else { b.writeUInt32LE(e.size, 8); b.writeUInt32LE(e.size, 12); }
  return b;
}

function centralDir(entries, p) {
  const parts = [];
  for (const e of entries) {
    const b = Buffer.alloc(46 + e.nameB.length + (e.cdExtra ? 4 + e.cdExtra : 0));
    const [t, d] = dosTime(e.mtime);
    b.writeUInt32LE(0x02014b50, 0); b.writeUInt16LE(45, 4); b.writeUInt16LE(e.cdExtra ? 45 : 20, 6);
    b.writeUInt16LE(e.dir ? 0x0800 : 0x0808, 8); b.writeUInt16LE(0, 10); b.writeUInt16LE(t, 12); b.writeUInt16LE(d, 14);
    b.writeUInt32LE(e.crc || 0, 16);
    b.writeUInt32LE(e.z64 ? M32 : e.size, 20); b.writeUInt32LE(e.z64 ? M32 : e.size, 24);
    b.writeUInt16LE(e.nameB.length, 28); b.writeUInt16LE(e.cdExtra ? 4 + e.cdExtra : 0, 30);
    b.writeUInt16LE(0, 32); b.writeUInt16LE(0, 34); b.writeUInt16LE(0, 36);
    b.writeUInt32LE(e.dir ? 0x10 : 0x20, 38);
    b.writeUInt32LE(e.off >= M32 ? M32 : e.off, 42);
    e.nameB.copy(b, 46);
    if (e.cdExtra) {
      let x = 46 + e.nameB.length;
      b.writeUInt16LE(1, x); b.writeUInt16LE(e.cdExtra, x + 2); x += 4;
      if (e.z64) { b.writeBigUInt64LE(BigInt(e.size), x); b.writeBigUInt64LE(BigInt(e.size), x + 8); x += 16; }
      if (e.off >= M32) b.writeBigUInt64LE(BigInt(e.off), x);
    }
    parts.push(b);
  }
  const n = entries.length;
  if (p.z64) {
    const r = Buffer.alloc(76);
    r.writeUInt32LE(0x06064b50, 0); r.writeBigUInt64LE(44n, 4); r.writeUInt16LE(45, 12); r.writeUInt16LE(45, 14);
    r.writeBigUInt64LE(BigInt(n), 24); r.writeBigUInt64LE(BigInt(n), 32);
    r.writeBigUInt64LE(BigInt(p.cdSize), 40); r.writeBigUInt64LE(BigInt(p.cdStart), 48);
    r.writeUInt32LE(0x07064b50, 56); r.writeBigUInt64LE(BigInt(p.cdStart + p.cdSize), 64); r.writeUInt32LE(1, 72);
    parts.push(r);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(p.z64 ? 0xFFFF : n, 8); end.writeUInt16LE(p.z64 ? 0xFFFF : n, 10);
  end.writeUInt32LE(p.z64 ? M32 : p.cdSize, 12); end.writeUInt32LE(p.z64 ? M32 : p.cdStart, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

// CRC déjà calculés (chemin|taille|date) : une reprise n'a pas à relire ce qui a déjà été envoyé. 100 000 au plus.
// partial : CRC du début d'un fichier dont l'envoi a été coupé ({ n: octets couverts, crc }) : la reprise continue
// de là au lieu de relire le fichier depuis zéro. Les deux sont gardés dans crc-cache.json (jamais publié), pour
// qu'un redémarrage du serveur ne fasse pas tout relire en silence avant le premier octet d'une reprise.
const CACHE_FILE = path.join(__dirname, 'crc-cache.json');
const crcCache = new Map();
const partial = new Map();
try {
  const saved = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  for (const [k, c] of saved.crc || []) if (typeof k === 'string' && Number.isInteger(c)) crcCache.set(k, c >>> 0);
  for (const [k, n, c] of saved.partial || []) if (typeof k === 'string' && n > 0 && Number.isInteger(c)) partial.set(k, { n, crc: c >>> 0 });
} catch {}
let dirty = false, saveTimer = null;
function saveCache() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.writeFileSync(CACHE_FILE + '.tmp', JSON.stringify({ crc: [...crcCache], partial: [...partial].map(([k, p]) => [k, p.n, p.crc]) }));
    fs.renameSync(CACHE_FILE + '.tmp', CACHE_FILE);
  } catch {}
}
function touch() { // écriture groupée, quelques secondes après le dernier changement, et à l'arrêt
  dirty = true;
  if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; saveCache(); }, 3000).unref();
}
process.on('exit', saveCache);
function rememberCrc(key, crc) {
  crcCache.set(key, crc);
  partial.delete(key);
  if (crcCache.size > 100000) crcCache.delete(crcCache.keys().next().value);
  touch();
}
function rememberPartial(key, n, crc) {
  partial.set(key, { n, crc });
  if (partial.size > 1000) partial.delete(partial.keys().next().value);
  touch();
}

// ---------- Plans figés ----------
// Le plan d'un zip (liste des fichiers, places, CRC déjà envoyés) est gardé en mémoire après un téléchargement : une
// reprise repart sur ce plan-là même si le dossier a changé depuis, tant que ce qui reste à envoyer a gardé sa taille.
//   - fichier déjà reçu en entier : peut avoir changé ou disparu (son CRC envoyé est retenu) ;
//   - fichier reçu en partie : doit être resté le même ;
//   - fichier pas encore envoyé : peut avoir changé de contenu, pas de taille (il part dans sa nouvelle version).
// Fichier ajouté depuis : absent de ce zip. Perdu au redémarrage du serveur (la reprise ne marche alors que si rien n'a changé).
const plans = new Map(); // etag → plan, du moins récemment utilisé au plus récent
const lastPlan = new Map(); // visiteur|dossier → etag du dernier zip qu'il a commencé
const PLANS_MAX = 12, PLAN_TTL = 12 * 3600 * 1000;

function freeze(root, entries, etag) {
  let m = plans.get(etag);
  if (!m || m.root !== root) {
    m = { root, etag, entries, p: plan(entries), modified: new Date(entries.reduce((t, e) => Math.max(t, e.mtime.getTime()), 0) || Date.now()) };
  }
  m.used = Date.now();
  plans.delete(etag); plans.set(etag, m);
  for (const [k, o] of plans) { if (o !== m && (plans.size > PLANS_MAX || m.used - o.used > PLAN_TTL)) plans.delete(k); else break; }
  return m;
}
function frozen(etag, root) {
  const m = etag && plans.get(etag);
  return m && m.root === root ? m : null;
}
const lastOf = (who, root) => lastPlan.get(who + '|' + root);
function note(who, root, etag) {
  const k = who + '|' + root;
  lastPlan.delete(k); lastPlan.set(k, etag);
  if (lastPlan.size > 2000) lastPlan.delete(lastPlan.keys().next().value);
}
// Le plan m peut-il encore servir à quelqu'un qui a déjà reçu les `start` premiers octets ?
async function usable(m, start) {
  const todo = m.entries.filter(e => !e.dir && !(e.off + headerLen(e) + e.size + descLen(e) <= start && e.crc !== undefined));
  let i = 0, ok = true;
  const worker = async () => {
    while (ok && i < todo.length) {
      const e = todo[i++];
      try {
        const st = await fs.promises.stat(e.abs);
        if (!st.isFile() || st.size !== e.size) ok = false;
        // déjà reçu au moins en partie (par lui ou par un autre sur ce plan) : il faut la même version
        else if ((e.off < start || e.seen !== undefined) && st.mtime.getTime() !== (e.seen ?? e.mtime.getTime())) ok = false;
      } catch { ok = false; }
    }
  };
  await Promise.all(Array.from({ length: 32 }, worker));
  if (ok) { m.used = Date.now(); plans.delete(m.etag); plans.set(m.etag, m); }
  return ok;
}
// Version du fichier servie par ce plan : celle vue au premier envoi (e.seen). Une autre version ensuite = erreur.
async function stamp(e) {
  let st;
  try { st = await fs.promises.stat(e.abs); } catch (err) { throw new Error(`${e.rel} est devenu illisible (${err.code})`); }
  if (st.size !== e.size) throw new Error(`${e.rel} a changé de taille`);
  const t = st.mtime.getTime();
  if (e.seen === undefined) e.seen = t;
  else if (e.seen !== t) throw new Error(`${e.rel} a été modifié pendant ce téléchargement`);
  return t;
}

// Envoie les octets [start, end] du zip par out(buffer) (asynchrone). Lève une erreur si un fichier change pendant l'envoi.
async function stream(entries, p, start, end, out, streams) {
  const send = async (b, pos) => { // b commence à la position pos du zip : on n'envoie que ce qui tombe dans [start, end]
    const lo = Math.max(start, pos) - pos, hi = Math.min(end + 1, pos + b.length) - pos;
    if (hi > lo) await out(lo === 0 && hi === b.length ? b : b.subarray(lo, hi));
  };
  const read = async (e, from, to, each) => { // lit e.abs de from à to (inclus), avec contrôle de taille
    const st = fs.createReadStream(e.abs, { start: from, end: to });
    streams.add(st);
    let n = 0;
    try { for await (const c of st) { await each(c, n); n += c.length; } }
    catch (err) { // erreur du disque (fichier verrouillé, supprimé…) : on nomme le fichier ; une coupure du visiteur passe telle quelle
      if (err && err.code && err.syscall) throw new Error(`${e.rel} est devenu illisible (${err.code})`);
      throw err;
    } finally { streams.delete(st); }
    if (n !== to - from + 1) throw new Error(`${e.rel} a changé de taille pendant l'envoi`);
  };
  for (const e of entries) {
    if (e.off > end) return;
    const dataAt = e.off + headerLen(e);
    // Entrée entièrement avant la plage, et répertoire central (qui porte les CRC) hors plage : rien à lire
    if (dataAt + e.size + descLen(e) <= start && p.cdStart > end) continue;
    if (dataAt > start) await send(localHeader(e), e.off);
    if (e.dir) continue;
    if (dataAt > end) return;
    // Déjà reçu en entier et CRC envoyé retenu : rien à relire, même si le fichier a changé ou disparu depuis
    if (dataAt + e.size + descLen(e) <= start && e.crc !== undefined) continue;
    const key = `${e.abs}|${e.size}|${await stamp(e)}`;
    // CRC connu, ou inutile (la plage demandée s'arrête avant le descripteur qui le porte) : on ne lit que la partie à envoyer
    if (e.crc !== undefined || crcCache.has(key) || dataAt + e.size > end) {
      if (e.crc === undefined && crcCache.has(key)) e.crc = crcCache.get(key);
      const from = Math.max(0, start - dataAt), to = Math.min(e.size - 1, end - dataAt);
      if (e.size > 0 && to >= from) await read(e, from, to, (c, n) => send(c, dataAt + from + n));
    } else { // sinon le fichier est lu pour son CRC (la partie avant une reprise est lue, pas envoyée)
      // Envoi déjà commencé puis coupé : le CRC des `done` premiers octets est connu, on reprend la lecture de là
      // (ou d'avant, s'il faut renvoyer des octets situés avant ce point : ils sont envoyés sans être recomptés).
      const known = partial.get(key);
      let crc = known ? known.crc : 0, done = known ? Math.min(known.n, e.size) : 0;
      const from = Math.min(Math.max(0, start - dataAt), done);
      try {
        if (from < e.size) await read(e, from, e.size - 1, (c, n) => {
          const pos = from + n;
          if (pos + c.length > done) { crc = zlib.crc32(pos >= done ? c : c.subarray(done - pos), crc); done = pos + c.length; }
          return send(c, dataAt + pos);
        });
      } catch (err) {
        if (done > 0 && done < e.size) rememberPartial(key, done, crc >>> 0);
        throw err;
      }
      e.crc = crc >>> 0;
      rememberCrc(key, e.crc);
    }
    await send(descriptor(e), dataAt + e.size);
  }
  if (p.cdStart <= end) await send(centralDir(entries, p), p.cdStart);
}

module.exports = { plan, stream, freeze, frozen, usable, lastOf, note };
