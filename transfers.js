// Téléchargements : places (limites de l'admin), débit maximal, suivi en direct (barres de l'admin) et historique.
'use strict';
const dns = require('dns');
const settings = require('./settings');
const { human } = require('./format');

// IP du visiteur : Caddy la met dans X-Forwarded-For (en remplaçant celle que le visiteur aurait inventée)
const ip = req => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

// ---------- Historique (100 dernières lignes) ----------
const logs = [];
function log(...a) {
  const line = [new Date().toLocaleTimeString('fr-FR'), ...a].join(' ');
  console.log(line);
  logs.push(line);
  if (logs.length > 100) logs.shift();
}

// ---------- Places ----------
const active = new Map(); // ip → téléchargements en cours
let running = 0;

// null s'il reste une place pour ce visiteur, sinon la phrase à lui afficher
function refusal(who) {
  const { perVisitor, total } = settings.get();
  if (perVisitor && (active.get(who) || 0) >= perVisitor) {
    return `${perVisitor} téléchargement${perVisitor > 1 ? 's' : ''} à la fois au maximum : attends qu’un des tiens se termine puis réessaie.`;
  }
  if (total && running >= total) return 'Trop de téléchargements en cours en ce moment : réessaie dans un petit moment.';
  return null;
}

// Prend une place pour cette réponse (rendue à sa fermeture) ; renvoie null, ou la raison du refus
function take(req, res) {
  const who = ip(req), why = refusal(who);
  if (why) return why;
  active.set(who, (active.get(who) || 0) + 1);
  running++;
  res.once('close', () => {
    running--;
    const n = active.get(who) - 1;
    if (n > 0) active.set(who, n); else active.delete(who);
  });
  return null;
}

// ---------- Débit maximal (tous téléchargements confondus) ----------
// Seau de jetons : il se remplit au débit réglé (1 s de réserve au plus) ; chaque morceau envoyé en consomme.
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bucket = { tokens: 0, at: Date.now() };
async function throttle(n) {
  for (;;) {
    const rate = settings.get().maxMbps * 125000; // Mb/s → octets/s
    if (!rate) return;
    const now = Date.now();
    bucket.tokens = Math.min(rate, bucket.tokens + (now - bucket.at) * rate / 1000);
    bucket.at = now;
    if (bucket.tokens >= Math.min(n, rate)) { bucket.tokens -= n; return; }
    await sleep(Math.max(5, Math.ceil((Math.min(n, rate) - bucket.tokens) * 1000 / rate)));
  }
}

// Écrit buf dans la réponse en respectant le débit et la contre-pression (attend que le client suive)
async function send(res, buf) {
  await throttle(buf.length);
  if (res.destroyed) throw new Error('fermé');
  if (res.write(buf)) return;
  await new Promise((ok, ko) => {
    const done = err => { res.off('drain', onDrain); res.off('close', onClose); err ? ko(err) : ok(); };
    const onDrain = () => done(), onClose = () => done(new Error('fermé'));
    res.on('drain', onDrain); res.on('close', onClose);
  });
}

// ---------- Suivi en direct ----------
// On ne voit que l'IP publique : on la rend parlante avec l'appareil (User-Agent) et le fournisseur (DNS inverse).
// Ces textes viennent du visiteur : réduits à des caractères sûrs avant l'admin.
function device(ua = '') {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux|X11/.test(ua) ? 'Linux' : '';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : /curl|Wget|aria2|IDM|Download|Motrix|JDownloader/i.test(ua) ? ((ua.match(/^[\w.-]{1,24}/) || [])[0] || 'outil') : '';
  return [br, os].filter(Boolean).join(' · ') || 'appareil inconnu';
}
const ISP = [[/proxad\.net$|free\.fr$/, 'Free'], [/wanadoo\.fr$|orange\.(fr|net)$|abo\.orange/, 'Orange'], [/sfr\.net$|numericable|neufbox/, 'SFR'],
  [/bbox\.fr$|bouyguestelecom/, 'Bouygues'], [/red-by-sfr|sosh/, 'SFR/Sosh']];
const LOCAL = /^(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^::1$/;
const ispCache = new Map(); // 1000 IP au plus
function isp(addr) {
  if (!ispCache.has(addr)) {
    ispCache.set(addr, Promise.race([dns.promises.reverse(addr), sleep(3000).then(() => Promise.reject())])
      .then(([h]) => { const n = ISP.find(([re]) => re.test(h)); return n ? n[1] : h.split('.').slice(-2).join('.').replace(/[^\w.-]/g, '').slice(0, 40) || null; })
      .catch(() => (LOCAL.test(addr) ? 'réseau local' : null)));
    if (ispCache.size > 1000) ispCache.delete(ispCache.keys().next().value);
  }
  return ispCache.get(addr);
}

const transfers = new Map(); // id → { name, kind, total, start, sent, ip, device, isp, began, last, speed, state }
let nextId = 1;
// Suit ce qui part réellement dans la réponse (tout passe par res.write) et l'écrit dans l'historique
function track(req, res, name, kind, total, start) {
  const t = { id: nextId++, name, kind, total, start, sent: 0, ip: ip(req), device: device(req.headers['user-agent']),
    isp: null, began: Date.now(), last: Date.now(), speed: 0, state: 'en cours', mark: [Date.now(), 0] };
  if (start === 0) log(`${kind === 'zip' ? '🗜 ' : '⬇ '} ${t.ip}  ${name} (${human(total)})`);
  else log(`↻  ${t.ip}  ${name} (reprise à ${human(start)} sur ${human(total)})`);
  transfers.set(t.id, t);
  isp(t.ip).then(h => { t.isp = h; });
  const write = res.write.bind(res);
  res.write = (c, ...a) => {
    t.sent += c.length;
    const now = t.last = Date.now();
    if (now - t.mark[0] >= 1000) { const s = (t.sent - t.mark[1]) * 1000 / (now - t.mark[0]); t.speed = t.speed ? t.speed * 0.6 + s * 0.4 : s; t.mark = [now, t.sent]; }
    return write(c, ...a);
  };
  res.on('finish', () => { t.state = 'fini'; t.last = Date.now(); });
  res.on('close', () => { if (t.state === 'en cours') { t.state = 'coupé'; t.last = Date.now(); } });
  // Terminés gardés 30 min, et 30 au plus ; ceux en cours restent toujours
  const ended = [...transfers.values()].filter(x => x.state !== 'en cours');
  ended.forEach((x, i) => { if (Date.now() - x.last > 1800000 || ended.length - i > 30) transfers.delete(x.id); });
}
const transferList = () => [...transfers.values()].reverse()
  .map(({ mark, ...t }) => ({ ...t, speed: t.state === 'en cours' && Date.now() - t.last < 5000 ? t.speed : 0 }));

module.exports = { ip, log, logs, refusal, take, send, track, transferList };
