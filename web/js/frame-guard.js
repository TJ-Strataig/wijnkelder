// Bescherming tegen clickjacking. GitHub Pages kan geen X-Frame-Options of CSP-header sturen, en frame-ancestors
// in een <meta>-tag wordt door browsers genegeerd. Daarom: is deze pagina in een frame van een andere pagina geladen,
// dan wordt niets getoond (css: html.framed) en proberen we de app als hoofdvenster te openen.
// Gewoon script (geen module), synchroon in <head>, zodat het vóór het tekenen van de pagina draait.
(function () {
  var framed;
  try { framed = window.top !== window.self; } catch (e) { framed = true; }
  if (!framed) return;
  document.documentElement.classList.add('framed');
  try { window.top.location.replace(window.location.href); } catch (e) { /* bijv. sandbox zonder top-navigatie: blijft verborgen */ }
})();
