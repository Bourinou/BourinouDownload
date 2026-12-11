// Script de la page admin (admin.html), servi à part : la CSP de l'admin n'autorise aucun script écrit dans la page.
'use strict';
const $ = s => document.querySelector(s);
let items = [], saveTimer = null, saving = Promise.resolve();

async function api(url, body) {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('erreur ' + r.status));
  return j;
}
// human() vient de /format.js (partagé avec le serveur)
const base = p => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
const pill = (t) => { $('#pill').textContent = t; };
const ICON = { ok: '📄', dossier: '📁', absent: '🚫', autre: '❓' };
const STATUS = it => it.state === 'ok' ? ['ok', '✓ fichier · ' + human(it.size)]
  : it.state === 'dossier' ? ['ok', '✓ dossier (téléchargé en .zip)']
  : it.state === 'absent' ? ['ko', '✗ introuvable sur le PC'] : it.state ? ['ko', '✗ pas un fichier ni un dossier'] : ['', '…'];

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids) e.append(k);
  return e;
}

function render() {
  const list = $('#list'); list.textContent = '';
  if (!items.length) return list.append(el('p', { className: 'vide', textContent: 'Rien de partagé pour l\'instant : ajoute un fichier ou un dossier' }));
  items.forEach((it, i) => {
    const [cls, txt] = STATUS(it);
    const desc = el('input', { value: it.desc, placeholder: 'Description (ce que tes potes voient)' });
    desc.oninput = () => { it.desc = desc.value; schedule(600); };
    const p = el('input', { value: it.path, className: 'p', spellcheck: false, title: 'Chemin sur ce PC (jamais montré à tes potes)' });
    p.onchange = () => {
      const v = p.value.trim().replace(/^"+|"+$/g, '');
      if (!v) { items.splice(i, 1); render(); return schedule(0); }
      it.path = v; it.state = null; schedule(0, true);
    };
    const btn = (t, title, fn, dis) => el('button', { className: 'ico', textContent: t, title, disabled: !!dis, onclick: fn });
    const move = d => () => { [items[i], items[i + d]] = [items[i + d], items[i]]; render(); schedule(0); };
    list.append(el('div', { className: 'row' + (cls === 'ko' ? ' bad' : '') },
      el('span', { className: 'i', textContent: ICON[it.state] || '⏳' }),
      desc,
      el('div', { className: 'acts' },
        btn('↑', 'Monter', move(-1), i === 0),
        btn('↓', 'Descendre', move(1), i === items.length - 1),
        btn('✕', 'Retirer de la liste (le fichier n\'est pas supprimé)', () => { items.splice(i, 1); render(); schedule(0); })),
      p,
      el('span', { className: 'st ' + cls, textContent: txt })));
  });
}

function schedule(delay, rerender) {
  pill('Enregistrement…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saving = saving.then(() => save(rerender)); }, delay);
}
async function save(rerender) {
  try {
    const s = await api('/api/save', { items: items.map(({ desc, path }) => ({ desc, path })) });
    // Met à jour les statuts sans toucher aux champs (pour ne pas perdre la saisie en cours)
    s.items.forEach((x, i) => { if (items[i]) Object.assign(items[i], { state: x.state, size: x.size }); });
    if (rerender || document.activeElement === document.body) render(); else refreshStatuses();
    showErr(null);
    pill('Enregistré ✓');
    loadRaw();
  } catch (e) { pill(''); showErr('Enregistrement impossible : ' + e.message); }
}
function refreshStatuses() {
  document.querySelectorAll('#list .row').forEach((row, i) => {
    const it = items[i]; if (!it) return;
    const [cls, txt] = STATUS(it);
    row.className = 'row' + (cls === 'ko' ? ' bad' : '');
    row.querySelector('.i').textContent = ICON[it.state] || '⏳';
    const st = row.querySelector('.st'); st.className = 'st ' + cls; st.textContent = txt;
  });
}
function showErr(t) { $('#err').textContent = ''; if (t) $('#err').append(el('div', { className: 'err', textContent: '⚠️ ' + t })); }

async function add(type) {
  const b = type === 'folder' ? $('#addDir') : $('#addFile');
  $('#addDir').disabled = $('#addFile').disabled = true;
  const old = b.textContent; b.textContent = 'Choisis dans la fenêtre qui s’ouvre…';
  try {
    let { paths, manual } = await api('/api/pick', { type });
    // Pas de sélecteur sur ce système : chemin complet tapé à la main
    if (manual) { const p = prompt(type === 'folder' ? 'Chemin complet du dossier à partager :' : 'Chemin complet du fichier à partager :'); paths = p && p.trim() ? [p.trim().replace(/^"+|"+$/g, '')] : []; }
    const have = new Set(items.map(x => x.path.toLowerCase()));
    for (const p of paths) if (!have.has(p.toLowerCase())) { items.push({ desc: base(p), path: p, state: null }); have.add(p.toLowerCase()); }
    if (paths.length) { render(); schedule(0, true); }
  } catch (e) { showErr('Sélection impossible : ' + e.message); }
  finally { b.textContent = old; $('#addDir').disabled = $('#addFile').disabled = false; }
}

// Éditeur JSON brut : rechargé après chaque enregistrement, sauf pendant qu'on tape dedans
async function loadRaw() {
  if (document.activeElement === $('#raw')) return;
  try { $('#raw').value = (await api('/api/raw')).text; } catch {}
}
$('#saveRaw').onclick = async () => {
  const msg = $('#rawMsg');
  try {
    const s = await api('/api/raw', { text: $('#raw').value });
    items = s.items; render(); showErr(null);
    msg.textContent = 'JSON enregistré ✓'; msg.style.color = 'var(--ok)';
    $('#raw').blur(); loadRaw();
  } catch (e) { msg.textContent = e.message; msg.style.color = 'var(--ko)'; }
};

// Limites : enregistrées à chaque changement (0 = pas de limite)
const LIMITS = ['perVisitor', 'total', 'maxMbps'];
function showSettings(s) { for (const k of LIMITS) if (document.activeElement !== $('#' + k)) $('#' + k).value = s[k]; }
for (const k of LIMITS) {
  $('#' + k).onchange = async () => {
    pill('Enregistrement…');
    try { showSettings((await api('/api/settings', { [k]: $('#' + k).value })).settings); pill('Enregistré ✓'); showErr(null); }
    catch (e) { pill(''); showErr('Limite non enregistrée : ' + e.message); }
  };
}

// Barres de téléchargement : rafraîchies chaque seconde
const dur = s => s < 60 ? Math.ceil(s) + ' s' : s < 3600 ? Math.floor(s / 60) + ' min ' + String(Math.floor(s % 60)).padStart(2, '0') : Math.floor(s / 3600) + ' h ' + String(Math.floor(s % 3600 / 60)).padStart(2, '0');
const heure = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
async function transfers() {
  let l; try { l = await api('/api/transfers'); } catch { return; }
  const box = $('#dls'); box.textContent = '';
  if (!l.length) return box.append(el('p', { className: 'vide', textContent: 'Personne ne télécharge pour l’instant… OwO' }));
  for (const t of l) {
    const done = t.start + t.sent, pc = t.total ? Math.min(100, done * 100 / t.total) : 100;
    const cls = t.state === 'fini' ? ' fini' : t.state === 'coupé' ? ' coupe' : '';
    const etat = t.state === 'fini' ? '✓ fini à ' + heure(t.last) + ' (' + dur((t.last - t.began) / 1000) + ')'
      : t.state === 'coupé' ? '✗ coupé à ' + heure(t.last) + ' (il peut reprendre)'
      : t.speed > 0 ? human(t.speed) + '/s · encore ~' + dur((t.total - done) / t.speed) : 'en attente…';
    const bar = el('div', { className: 'barre' }, el('i'));
    bar.firstChild.style.width = pc.toFixed(1) + '%';
    box.append(el('div', { className: 'dl' + cls },
      el('div', { className: 'dl-h' }, el('b', { textContent: (t.kind === 'zip' ? '🗜️ ' : '⬇️ ') + t.name }),
        el('span', { className: 'dl-pc', textContent: Math.floor(pc) + '%' })),
      el('div', { className: 'dl-qui' }, document.createTextNode(t.device + (t.isp ? ' · ' + t.isp : '') + ' '),
        el('small', { textContent: '(' + t.ip + ')' + (t.start ? ' · reprise' : '') })),
      bar,
      el('div', { className: 'dl-pied' }, el('span', { textContent: human(done) + ' / ' + human(t.total) }), el('span', { textContent: etat }))));
  }
}

async function logs() {
  try {
    const l = await api('/api/logs');
    if (l.length) $('#logs').textContent = l.slice().reverse().join('\n');
  } catch {}
}

$('#addFile').onclick = () => add('file');
$('#addDir').onclick = () => add('folder');
$('#copy').onclick = async () => { try { await navigator.clipboard.writeText($('#link').textContent); $('#copy').textContent = 'Copié ✓'; setTimeout(() => $('#copy').textContent = 'Copier', 1500); } catch {} };
$('#quit').onclick = async () => {
  if (!confirm('Éteindre le partage ? Tes potes ne pourront plus télécharger (les téléchargements en cours seront coupés).')) return;
  try { await api('/api/quit', {}); } catch {}
  $('#app').className = 'off';
  $('#app').innerHTML = '<div class="cadre"><h1>Partage éteint 💤</h1><p class="sous">Tu peux fermer cet onglet. Relance-le avec le raccourci BourinouDownload</p></div>';
  document.querySelectorAll('nav .btn, #pill').forEach(e => e.remove());
};

(async () => {
  try {
    const s = await api('/api/state');
    items = s.items;
    $('#link').textContent = s.publicUrl || 'Pas de lien internet (voir .env et internet/ dans le README)';
    if (!s.publicUrl) $('#copy').hidden = true;
    $('#view').href = (s.publicUrl || s.localUrl) + '/?moi'; // ?moi : ce navigateur montrera « Ouvrir l'admin » sur la page publique
    if (s.error) showErr(s.error + ' : enregistrer ici le remplacera (l\'ancien est gardé dans files.json.casse).');
    showSettings(s.settings);
    render();
  } catch (e) { showErr('Serveur injoignable : ' + e.message); }
  loadRaw();
  logs(); setInterval(logs, 3000);
  transfers(); setInterval(transfers, 1000);
})();
