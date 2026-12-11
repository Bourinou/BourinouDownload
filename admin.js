// BourinouDownload : interface admin locale (http://localhost:3003), JAMAIS exposée sur internet.
// Caddy ne renvoie que vers 127.0.0.1:3002 ; ici on écoute sur 127.0.0.1:3003 et on refuse tout Host / Origin
// autre que localhost (contre le DNS rebinding et les requêtes envoyées par d'autres sites).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const asset = require('./assets');
const list = require('./list');
const settings = require('./settings');
const { pick } = require('./picker');
const { logs, transferList } = require('./transfers');

const PORT = 3003;
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const ORIGINS = HOSTS.map(h => 'http://' + h);
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:";

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};
const file = (res, name, type, extra = {}) => {
  const data = fs.readFileSync(path.join(__dirname, name)); // lu avant les en-têtes : une erreur donne un 500 propre
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(data);
};
const body = req => new Promise((ok, ko) => {
  let b = '';
  req.setEncoding('utf8');
  req.on('data', c => { b += c; if (b.length > 1e6) { ko(new Error('trop gros')); req.destroy(); } });
  req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { ko(e); } });
});

function openInBrowser(url) {
  if (process.platform === 'win32') execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true });
  else execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], () => {});
}

module.exports = function startAdmin({ publicUrl, localUrl }) {
  // La page publique peut demander /api/ping pour afficher « Ouvrir l'admin » sur CE PC seulement
  const PING_ORIGINS = [publicUrl, localUrl].filter(Boolean).map(u => new URL(u).origin);
  const state = () => {
    const { items, error } = list.load();
    return { error, publicUrl, localUrl, settings: settings.get(),
      items: items.map(i => ({ desc: i.desc, path: i.abs, state: i.state, size: i.size })) };
  };

  const routes = {
    'GET /': (req, res) => file(res, 'admin.html', 'text/html; charset=utf-8', { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': CSP }),
    'GET /admin-page.js': (req, res) => file(res, 'admin-page.js', 'text/javascript; charset=utf-8'),
    'GET /api/state': (req, res) => json(res, 200, state()),
    'GET /api/raw': (req, res) => json(res, 200, { text: list.readText() ?? '[\n]\n' }),
    'GET /api/logs': (req, res) => json(res, 200, logs),
    'GET /api/transfers': (req, res) => json(res, 200, transferList()),
    'POST /api/raw': async (req, res) => {
      const { text } = await body(req);
      let items;
      try { items = list.parse(text); } catch (e) { return json(res, 400, { error: 'JSON invalide : ' + e.message }); }
      list.save(items);
      json(res, 200, state());
    },
    'POST /api/save': async (req, res) => { list.save((await body(req)).items); json(res, 200, state()); },
    'POST /api/settings': async (req, res) => { settings.set(await body(req)); json(res, 200, state()); },
    'POST /api/pick': async (req, res) => json(res, 200, await pick((await body(req)).type)),
    'POST /api/quit': (req, res) => {
      json(res, 200, { ok: true });
      console.log('\n  Arrêt demandé depuis l\'admin.');
      setTimeout(() => process.exit(0), 300);
    },
  };

  const server = http.createServer(async (req, res) => {
    if (!HOSTS.includes(req.headers.host)) { res.writeHead(403); return res.end(); }
    const url = req.url.split('?')[0];
    if (url === '/api/ping' && (req.method === 'GET' || req.method === 'OPTIONS')) {
      const o = req.headers.origin;
      const cors = PING_ORIGINS.includes(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Private-Network': 'true',
        'Access-Control-Allow-Methods': 'GET', Vary: 'Origin' } : {};
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end('{"ok":true}');
    }
    // Toute modification vient de cette page : même origine, en JSON (un formulaire d'un autre site ne peut pas)
    if (req.method === 'POST' && (!ORIGINS.includes(req.headers.origin) || !/^application\/json/.test(req.headers['content-type'] || ''))) {
      res.writeHead(403); return res.end();
    }
    try {
      const route = routes[`${req.method} ${url}`];
      if (route) return await route(req, res);
      if (asset(req, res, url, { 'X-Content-Type-Options': 'nosniff' })) return;
      res.writeHead(404); res.end();
    } catch (e) {
      if (res.headersSent) res.destroy(); else json(res, 500, { error: e.message });
    }
  });
  server.on('error', e => console.error(e.code === 'EADDRINUSE' ? `  ⚠ Admin : le port ${PORT} est déjà pris` : e));
  server.listen(PORT, '127.0.0.1', () => { if (process.env.OPEN_ADMIN === '1') openInBrowser(`http://localhost:${PORT}`); });
};
