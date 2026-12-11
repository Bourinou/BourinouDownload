// Mise en forme partagée par le serveur (require) et la page admin (<script src="/format.js">).
'use strict';
(function (out) {
  // Taille lisible : 1536 → « 1.5 Ko »
  out.human = function human(n) {
    if (n == null) return '';
    const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
  };
})(typeof module === 'object' ? module.exports : window);
