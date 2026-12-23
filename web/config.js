// Instellingen van de webapp. Pas API_BASE aan naar het adres van je Cloudflare Worker.
// Zet hetzelfde adres ook in de Content-Security-Policy in index.html (img-src en connect-src); setup.sh en setup.ps1 doen dat zelf.
// Voorbeeld: "https://wijnkelder-api.jouwnaam.workers.dev"
export const API_BASE = 'https://wijnkelder-api.rotman-tije.workers.dev';
export const COPYRIGHT = '© 2026 Tije Rotman. Alle rechten voorbehouden.';
export const CURRENCY = 'EUR';
// Adres van de app Wijnnotities (proefnotities); gebruikt voor links vanuit de historie en de wijnpagina.
export const WIJNNOTITIES_URL = 'https://wijnnotities.pages.dev/';
