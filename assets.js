// Fichiers communs (page publique + admin). Liste fermée : style.css, format.js, fonts/*.woff2 et img/*, rien d'autre.
'use strict';
const fs = require('fs');
const path = require('path');

const FILES = {
  '/style.css': ['style.css', 'text/css; charset=utf-8', 'no-cache'],
  '/format.js': ['format.js', 'text/javascript; charset=utf-8', 'no-cache'],
};
for (const f of fs.readdirSync(path.join(__dirname, 'fonts'))) {
  if (/^[\w-]+\.woff2$/.test(f)) FILES['/fonts/' + f] = [path.join('fonts', f), 'font/woff2', 'public, max-age=604800'];
}
const IMG = { png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
for (const f of fs.readdirSync(path.join(__dirname, 'img'))) {
  const m = /^[\w-]+\.(png|gif|webp)$/.exec(f);
  if (m) FILES['/img/' + f] = [path.join('img', f), IMG[m[1]], 'no-cache'];
}

// Sert p s'il fait partie de la liste et renvoie true ; sinon ne fait rien et renvoie false.
module.exports = function asset(req, res, p, headers = {}) {
  const a = FILES[p];
  if (!a || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  let body;
  try { body = fs.readFileSync(path.join(__dirname, a[0])); } catch { return false; }
  res.writeHead(200, { ...headers, 'Content-Type': a[1], 'Content-Length': body.length, 'Cache-Control': a[2] });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
};
