// Réglages de l'admin, dans settings.json (jamais publié) : limites de téléchargement. 0 = pas de limite.
'use strict';
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'settings.json');
const DEFAULTS = { perVisitor: 3, total: 0, maxMbps: 0 };
const MAX = { perVisitor: 100, total: 1000, maxMbps: 100000 };

// Garde les seules clés connues, en nombres >= 0 bornés (débit au dixième de Mb/s, le reste en entiers)
function clean(o) {
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    const v = Number(o && o[k]);
    if (Number.isFinite(v) && v >= 0) out[k] = Math.min(MAX[k], k === 'maxMbps' ? Math.round(v * 10) / 10 : Math.floor(v));
  }
  return out;
}

let current;
try { current = clean(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { current = { ...DEFAULTS }; }

module.exports = {
  get: () => current,
  set(changes) {
    // Champ vidé dans l'admin : la valeur actuelle est gardée (vide ne veut pas dire « sans limite »)
    const filled = Object.fromEntries(Object.entries(changes || {}).filter(([, v]) => v !== '' && v != null));
    current = clean({ ...current, ...filled });
    fs.writeFileSync(FILE, JSON.stringify(current, null, 2) + '\n');
    return current;
  },
};
