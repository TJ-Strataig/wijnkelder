// Service worker: maakt de app installeerbaar en laadt de schil offline. API-verzoeken worden nooit gecachet.
const CACHE_PREFIX = 'wijnkelder-shell-';
const CACHE = 'wijnkelder-shell-v68';
const SHELL = [
  './', './index.html', './config.js', './manifest.webmanifest', './css/app.css', './css/app.css?v=68', './icons/icon-192.png', './icons/icon-192.png?v=48', './icons/icon.svg?v=48', './icons/logo-goud.svg', './icons/logo-bordeaux.svg', './icons/apple-touch-icon.png?v=48',
  './js/app.js', './js/frame-guard.js', './js/api.js', './js/auth.js', './js/util.js', './js/tabs.js', './js/update.js', './js/tour.js', './js/thumb.js', './js/pairings.js', './js/data.js',
  './js/views/login.js', './js/views/cellar.js', './js/views/wine.js', './js/views/add.js', './js/views/history.js',
  './js/views/pairing.js', './js/views/stats.js', './js/views/wishlist.js', './js/views/admin.js', './js/views/settings.js', './js/views/map.js', './js/views/locations.js', './js/views/bulk.js', './js/views/tonight.js', './js/views/chat.js', './js/views/insights.js', './js/views/manage.js', './js/photos.js', './js/views/producers.js', './js/views/connect.js', './js/views/overview.js', './js/aiReview.js', './js/confidence.js', './js/bottleSize.js', './js/cellarPlace.js', './js/drinkWindow.js', './js/drinkNow.js', './js/drinkPlan.js', './js/drinkRow.js', './js/views/plan.js', './js/views/dinner.js', './js/bulkActions.js', './js/minimap.js', './js/lightbox.js', './js/share.js', './js/views/news.js', './js/views/scan.js', './js/views/import.js', './js/views/demo.js', './js/views/move.js', './js/views/demoAdmin.js', './js/spreadsheet.js',
];

// Bij publicatie gevuld met de SHA-256 van elk bestand (api/scripts/sw-integrity.mjs). Levert het netwerk nog een oud
// bestand, dan mislukt de installatie en blijft de vorige versie werken tot de volgende controle.
const INTEGRITY = {};

const shellRequest = (url) => new Request(url, { cache: 'reload', ...(INTEGRITY[url] ? { integrity: INTEGRITY[url] } : {}) });

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map(shellRequest))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// De app start altijd uit de lokale opslag en wacht dus nooit op het netwerk. Elke publicatie is één geheel met een eigen
// cache: een nieuwe versie wordt op de achtergrond volledig opgehaald en pas daarna gebruikt (zie js/update.js).
async function fromShell(request) {
  try {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request.mode === 'navigate' ? './index.html' : request);
    if (cached) return cached;
  } catch (error) { console.warn('Lokale opslag niet leesbaar', error); }
  return fetch(request, { cache: 'no-cache' });
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return; // API en foto's: altijd live
  e.respondWith(fromShell(e.request));
});

// Pushmeldingen
self.addEventListener('push', (e) => {
  let data = {}; try { data = e.data ? e.data.json() : {}; } catch { data = { title: 'Wijnkelder', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Wijnkelder', { body: data.body || '', icon: './icons/icon-192.png', badge: './icons/icon-192.png', data: { link: data.link || '#/kelder' }, tag: data.tag || 'wijnkelder' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL('./' + (e.notification.data?.link || '#/kelder'), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.registration.scope)) { c.navigate(target); return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
