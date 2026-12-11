// files.json : la liste des fichiers et dossiers partagés. Lecture souple, écriture propre.
//   [{ "description": "Mon modpack", "path": "C:\Users\moi\modpack.zip" }, ...]  (ou { "description": "chemin", ... })
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = path.join(__dirname, 'files.json');
const BS = String.fromCharCode(92); // barre oblique inverse

// Secret local (jamais publié) mêlé aux identifiants des liens : sans lui, un visiteur pourrait tester des chemins
// (« C:\Users\<nom>\… ») contre un identifiant et deviner où le fichier est rangé.
const SECRET_FILE = path.join(__dirname, '.id-secret');
let secret;
try { secret = fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch {}
if (!/^[0-9a-f]{64}$/.test(secret || '')) {
  secret = crypto.randomBytes(32).toString('hex');
  try { fs.writeFileSync(SECRET_FILE, secret + '\n', { mode: 0o600 }); }
  catch (e) { console.error(`  ⚠ ${SECRET_FILE} impossible à écrire (${e.code}) : les liens directs changeront à chaque lancement.`); }
}
// Windows ignore la casse des chemins : on la retire pour comparer
const fold = process.platform === 'win32' ? s => s.toLowerCase() : s => s;

function readText() {
  try { return fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
}

// Texte de files.json → [{ desc, path }]. Chemins collés tels quels (« Copier en tant que chemin ») : chaque barre
// oblique inverse seule est doublée, les doubles restent. Un chemin réseau collé tel quel ("\\nas\partage") garde
// ses deux barres du début (reconnu à la barre simple qui suit le nom de la machine). Lève une erreur si le JSON est invalide.
function parse(text) {
  const escaped = String(text ?? '').replace(/^\uFEFF/, '')
    .replace(/"\\\\(?=[^"\\]+\\(?!\\))/g, '"' + BS.repeat(4))
    .replace(/\\{1,2}/g, m => m.length === 2 ? m : BS + BS);
  const data = JSON.parse(escaped);
  if (data !== null && typeof data !== 'object') throw new Error('une liste [ … ] est attendue');
  const pairs = Array.isArray(data)
    ? data.map(o => [o && (o.description ?? o.desc ?? o.nom), o && (o.path ?? o.chemin)])
    : Object.entries(data || {});
  return pairs.filter(([, p]) => typeof p === 'string' && p.trim())
    .map(([desc, p]) => ({ desc: String(desc ?? '').trim(), path: p.trim() }));
}

// Éléments servis : identifiant stable (empreinte du chemin et du secret local), nom, état sur le disque
function load() {
  const text = readText();
  if (text === null) return { items: [], error: 'files.json introuvable' };
  let entries;
  try { entries = parse(text); } catch (e) { return { items: [], error: 'files.json invalide : ' + e.message }; }
  return {
    error: null,
    items: entries.map(({ desc, path: p }) => {
      const abs = path.resolve(p);
      let st = null;
      try { st = fs.statSync(abs); } catch {}
      const name = path.basename(abs) || abs.replace(/[\\/:]+/g, '') || 'dossier';
      return {
        id: crypto.createHmac('sha256', secret).update(fold(abs)).digest('hex').slice(0, 12),
        desc: desc || name, abs, name,
        size: st && st.isFile() ? st.size : null,
        state: !st ? 'absent' : st.isFile() ? 'ok' : st.isDirectory() ? 'dossier' : 'autre',
      };
    }),
  };
}

// Description : guillemets → apostrophes, barres obliques inverses → /, contrôles → espaces. Chemin : sans guillemets.
const cleanDesc = d => String(d ?? '').slice(0, 300).replace(/[\\"\x00-\x1f]/g, c => c === '"' ? "'" : c === BS ? '/' : ' ').trim();
const cleanPath = p => String(p ?? '').slice(0, 1000).trim().replace(/^"+|"+$/g, '').replace(/["\x00-\x1f]/g, '').trim();

// Réécrit files.json avec des barres obliques inverses simples (comme « Copier en tant que chemin »). L'ancienne
// version va dans files.json.bak ; une version illisible (cassée à la main) va dans files.json.casse, que les
// enregistrements suivants n'écrasent pas.
function save(items) {
  if (!Array.isArray(items) || items.length > 1000) throw new Error('liste invalide ou trop longue');
  const rows = items.map(i => ({ d: cleanDesc(i.desc), p: cleanPath(i.path) })).filter(i => i.p)
    .map(i => `  { "description": ${JSON.stringify(i.d)}, "path": "${i.p}" }`);
  const old = readText();
  if (old !== null) {
    let readable = true;
    try { parse(old); } catch { readable = false; }
    fs.writeFileSync(FILE + (readable ? '.bak' : '.casse'), old, 'utf8');
  }
  fs.writeFileSync(FILE + '.tmp', '[\n' + rows.join(',\n') + (rows.length ? '\n' : '') + ']\n', 'utf8');
  fs.renameSync(FILE + '.tmp', FILE);
}

module.exports = { load, parse, readText, save, fold };
