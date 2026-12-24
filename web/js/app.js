// Startpunt van de webapp: routering, navigatie, thema en sessiebewaking.
import { el, clear, toast, modal, fmtDateTime } from './util.js';
import { api } from './api.js';
import { session } from './api.js';
import { logout } from './auth.js';
import { COPYRIGHT } from '../config.js';
import { watchForUpdates } from './update.js';
import { invalidateWines } from './data.js';
import { scrollHint } from './tabs.js';
import { startTour, takeTourPending } from './tour.js';
import * as login from './views/login.js';
import * as cellar from './views/cellar.js';
import * as wine from './views/wine.js';
import * as add from './views/add.js';
import * as history from './views/history.js';
import * as wishlist from './views/wishlist.js';
import * as settings from './views/settings.js';
import * as mapView from './views/map.js';
import * as tonight from './views/tonight.js';
import * as chat from './views/chat.js';
import * as insights from './views/insights.js';
import * as manage from './views/manage.js';
import * as producers from './views/producers.js';
import * as locations from './views/locations.js';
import * as connect from './views/connect.js';
import * as overview from './views/overview.js';
import * as news from './views/news.js';
import * as plan from './views/plan.js';
import * as scan from './views/scan.js';
import * as demo from './views/demo.js';
import * as move from './views/move.js';

// Vijf onderdelen, op de telefoon en op een groot scherm hetzelfde; de rest staat onder Meer.
const NAV = [
  { path: '/kelder', label: 'Kelder', ico: '🍷' },
  { path: '/toevoegen', label: 'Toevoegen', ico: '＋' },
  { path: '/sommelier', label: 'Sommelier', ico: '🎩' },
  { path: '/historie', label: 'Historie', ico: '📜' },
  { path: '/meer', label: 'Meer', ico: '☰' },
];

const MENU_GROUPS = [
  { path: '/voorraad', label: 'Voorraad', links: [
    ['/voorraad', 'Voorraad & beheer'], ['/herkomst', 'Herkomst'], ['/wijnhuizen', 'Wijnhuizen'],
  ] },
  { path: '/sommelier', label: 'Sommelier', links: [
    ['/sommelier', 'Chat'], ['/winkel', 'In de winkel'], ['/vanavond', 'Vanavond'], ['/drinkplan', 'Drinkplan'], ['/verlanglijst', 'Verlanglijst'],
  ] },
];

const ROUTES = [
  { pattern: /^\/login$/, view: login, public: true },
  { pattern: /^\/registreren$/, view: login, public: true, mode: 'register' },
  { pattern: /^\/demo$/, view: demo, public: true },
  { pattern: /^\/verhuizen$/, view: move, public: true },
  { pattern: /^\/welkom$/, view: move, public: true, mode: 'welcome' },
  { pattern: /^\/kelder$/, view: cellar },
  { pattern: /^\/overzicht$/, view: overview },
  { pattern: /^\/nieuws$/, view: news },
  { pattern: /^\/winkel$/, view: scan },
  { pattern: /^\/wijn\/([^/]+)$/, view: wine },
  { pattern: /^\/toevoegen$/, view: add },
  { pattern: /^\/bulk$/, view: add },
  { pattern: /^\/vanavond$/, view: tonight },
  { pattern: /^\/drinkplan$/, view: plan },
  { pattern: /^\/sommelier$/, view: chat },
  { pattern: /^\/inzichten$/, view: insights },
  { pattern: /^\/voorraad$/, view: manage },
  { pattern: /^\/rekken$/, view: locations },
  { pattern: /^\/wijn\/([^/]+)\/bewerken$/, view: add, mode: 'edit' },
  { pattern: /^\/historie$/, view: history },
  { pattern: /^\/spijs$/, view: tonight },
  { pattern: /^\/statistieken$/, view: insights },
  { pattern: /^\/verlanglijst$/, view: wishlist },
  { pattern: /^\/beheer$/, view: settings, admin: true },
  { pattern: /^\/instellingen$/, view: settings },
  { pattern: /^\/herkomst$/, view: mapView },
  { pattern: /^\/wijnhuizen$/, view: producers },
  { pattern: /^\/koppelen$/, view: connect },
  { pattern: /^\/rondleiding$/, view: null }, // stuurt door naar de kelder en start de rondleiding
  { pattern: /^\/meer$/, view: { render: renderMore } },
];

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/kelder';
  const [path, query = ''] = raw.split('?');
  return { path, query: new URLSearchParams(query) };
}

export function navigate(path) {
  location.hash = path.startsWith('#') ? path : `#${path}`;
}

function renderNav(active) {
  const user = session.user;
  const side = document.getElementById('sidenav');
  const bottom = document.getElementById('bottomnav');
  clear(side); clear(bottom);
  const navLink = (n) => el('a', { href: `#${n.path}`, class: active === n.path ? 'active' : '' },
    el('span', { class: `ico ico-${n.path.slice(1)}`, text: n.ico }), n.label);
  for (const n of NAV) { side.append(navLink(n)); bottom.append(navLink(n)); }
  document.getElementById('user-chip').textContent = user ? user.name : '';
  refreshBell();
}

// Hoogte van de vaste bovenbalk als CSS-variabele, zodat een plakkende actiebalk er net onder blijft (niet erachter).
function initTopbarHeight() {
  const bar = document.getElementById('topbar');
  const root = document.documentElement;
  if (!bar || !root?.style) return;
  const set = () => root.style.setProperty('--topbar-h', `${bar.hidden ? 0 : bar.offsetHeight}px`);
  set();
  if (typeof ResizeObserver === 'function') new ResizeObserver(set).observe(bar);
  window.addEventListener('resize', set);
}

function renderMore(main) {
  const user = session.user;
  const links = [
    ['/drinkplan', '🗓️', 'Drinkplan', 'Welke flessen eerst op moeten, verdeeld over 3, 6 of 12 maanden'],
    ['/vanavond?tab=etentje', '🍽️', 'Etentje', 'Per gang een wijn uit de kelder'],
    ['/overzicht', '📋', 'Wijnoverzicht', 'Alle wijnen in één tabel: bewerken, selecteren, verwijderen en AI-check (handig op een groot scherm)'],
    ['/nieuws', '📰', 'Wijnnieuws', 'Het laatste uit de wijnwereld, met bovenaan wat over jullie kelder gaat'],
    ['/inzichten', '👅', 'Inzichten', 'Smaakprofielen, prijs-kwaliteit, jaaroverzicht en statistieken'],
    ['/voorraad', '🛒', 'Voorraad', 'Aankooplijst, inventarisatie, cadeaus, herkomst en wijnhuizen'],
    ['/rekken', '🗄️', 'Rekken & vakken', 'Locaties, rekken, vakken en bezetting'],
    ['/rondleiding', '🧭', 'Rondleiding', 'In een paar stappen langs de belangrijkste onderdelen'],
    ['/instellingen', '⚙️', 'Instellingen', user?.role === 'admin' ? 'Passkeys, app, export en huishoudbeheer' : 'Passkeys, app en export'],
  ].filter(Boolean);
  main.append(el('h1', { text: 'Meer' }), el('div', { class: 'stack' }, links.map(([p, ico, t, d]) =>
    el('a', { href: `#${p}`, class: 'card row', style: { textDecoration: 'none', color: 'inherit' } },
      el('span', { class: `more-ico ico-${p.split('=').at(-1).replace('/', '')}`, style: { fontSize: '1.6rem' }, text: ico }),
      el('div', {}, el('strong', { text: t }), el('div', { class: 'muted small', text: d }))))),
    el('button', { class: 'btn ghost block', type: 'button', onClick: async () => { if (session.demo) return demo.leave(); await logout(); navigate('/login'); }, text: session.demo ? 'Demo verlaten' : 'Uitloggen' }),
    el('p', { class: 'muted small copyright', text: COPYRIGHT }));
}

// Meldingen (in-app inbox) in de bovenbalk
let bellTimer = null;
async function refreshBell() {
  const bell = document.getElementById('bell'); if (!bell || !session.token) return;
  try {
    const { unread } = await api.get('/api/notifications');
    bell.dataset.count = unread || '';
    bell.title = unread ? `${unread} nieuwe melding${unread === 1 ? '' : 'en'}` : 'Meldingen';
  } catch { /* stil */ }
}
window.addEventListener('DOMContentLoaded', () => {
  const bell = document.getElementById('bell');
  bell?.addEventListener('click', async () => {
    const { notifications } = await api.get('/api/notifications');
    const body = el('div', { class: 'stack' });
    if (!notifications.length) body.append(el('p', { class: 'muted', text: 'Nog geen meldingen. Zet in Instellingen de wekelijkse sommelier-tip en drinkvenster-meldingen aan.' }));
    for (const n of notifications) body.append(el('div', { class: 'note', style: n.read_at ? { opacity: 0.7 } : {} }, el('strong', { text: n.title }), el('div', { class: 'small', text: n.body || '' }), el('div', { class: 'row between small muted' }, el('span', { text: fmtDateTime(n.created_at) }), n.link ? el('a', { href: n.link, text: 'Openen →' }) : null)));
    modal({ title: 'Meldingen', body, actions: [{ label: 'Sluiten' }], onClose: refreshBell });
    await api.post('/api/notifications/read');
  });
  bellTimer = setInterval(refreshBell, 5 * 60 * 1000);
});

let currentView = null;
let renderVersion = 0;
let tourRequested = false;
const mainTemplate = document.getElementById('main').cloneNode(false);
// In een frame van een andere site niets tekenen of doen (zie js/frame-guard.js).
const FRAMED = document.documentElement.classList.contains('framed');

async function render() {
  if (FRAMED) return;
  const version = ++renderVersion;
  const { path, query } = parseHash();
  const elsewhere = move.moveRedirect(path);
  if (elsewhere) return location.replace(elsewhere);
  const main = document.getElementById('main');
  const route = ROUTES.find((r) => r.pattern.test(path));
  const loggedIn = !!session.token;

  if (!route) return navigate('/kelder');
  if (!route.public && !loggedIn) {
    // Na inloggen terug naar de koppelaanvraag van Wijnnotities.
    if (path === '/koppelen') { try { sessionStorage.setItem('wijnkelder.afterLogin', location.hash); } catch { /* privé-modus */ } }
    return navigate('/login');
  }
  if (route.public && loggedIn && (path === '/login' || (path === '/demo' && session.demo))) return navigate('/kelder');
  if (route.admin && session.user?.role !== 'admin') { toast('Alleen voor beheerders', 'error'); return navigate('/kelder'); }
  if (path === '/rondleiding') { tourRequested = true; return location.replace('#/kelder'); }
  if (path === '/spijs') return location.replace(`#/vanavond${query.size ? `?${query}` : ''}`);
  if (path === '/bulk') {
    const bulkTab = query.get('tab') === 'queue' ? 'queue' : 'upload';
    query.set('tab', 'bulk'); query.set('bulkTab', bulkTab);
    return location.replace(`#/toevoegen?${query}`);
  }
  if (path === '/statistieken' || path === '/beheer') {
    query.set('tab', path === '/beheer' ? 'admin' : 'stats');
    return location.replace(`#/${path === '/beheer' ? 'instellingen' : 'inzichten'}?${query}`);
  }

  const showNav = loggedIn && !/^\/(demo|verhuizen|welkom)$/.test(path); // ook wie al is ingelogd, ziet hier alleen het eigen scherm
  document.getElementById('topbar').hidden = !showNav;
  document.getElementById('bottomnav').hidden = !showNav;
  const navWrap = document.getElementById('bottomnav-wrap');
  if (navWrap) navWrap.hidden = !showNav;
  demo.showBanner();
  const group = MENU_GROUPS.find((item) => item.links.some(([link]) => link === path));
  if (loggedIn) {
    const groupPath = group && NAV.some((item) => item.path === group.path) ? group.path : null;
    const navPath = groupPath || (path === '/bulk' || path === '/toevoegen' || path.endsWith('/bewerken') ? '/toevoegen'
      : path.startsWith('/wijn/') || path === '/overzicht' ? '/kelder' : NAV.some((item) => item.path === path) ? path : '/meer');
    renderNav(navPath);
  }

  if (currentView?.destroy) currentView.destroy();
  currentView = null;
  // An obsolete renderer may still append after awaiting an API response.
  // Give each navigation its own main element, detached on the next navigation.
  const content = mainTemplate.cloneNode(false);
  main.replaceWith(content);
  if (group) content.append(el('nav', { class: 'tabs section-menu', 'aria-label': group.label },
    group.links.map(([link, label]) => el('a', {
      href: `#${link}`, class: link === path ? 'active' : '',
      ...(link === path ? { 'aria-current': 'page' } : {}),
    }, label))));
  // Op een smal scherm past niet elk onderdeel: zet het actieve in beeld en laat zien dat er meer is.
  if (group) scrollHint(content.querySelector('.section-menu'));
  content.scrollTop = 0; window.scrollTo(0, 0);
  // Na de registratie, of via #/rondleiding (Meer, lege kelder).
  if (loggedIn && path === '/kelder' && (takeTourPending(session.user) || tourRequested)) { tourRequested = false; startTour({ user: session.user }); }
  const params = path.match(route.pattern).slice(1);
  try {
    const view = (await route.view.render(content, { params, query, mode: route.mode, navigate: (path) => {
      if (version === renderVersion) navigate(path);
    } })) || null;
    if (version === renderVersion) currentView = view;
    else view?.destroy?.();
  } catch (e) {
    console.error(e);
    if (version === renderVersion) content.append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🍇' }), el('p', { text: e.message || 'Er ging iets mis.' })));
  }
}

function initTheme() {
  const saved = localStorage.getItem('wijnkelder.theme');
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = saved || (prefersDark ? 'dark' : 'light');
  document.getElementById('theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('wijnkelder.theme', next);
  });
}

window.addEventListener('hashchange', render);
window.addEventListener('wk:readonly', (e) => toast(e.detail));
window.addEventListener('wk:logout', (e) => { if (e.detail?.demo) return demo.restart('/demo'); invalidateWines(); navigate('/login'); });
if (!FRAMED) {
  initTheme();
  initTopbarHeight();
  render();
}

if ('serviceWorker' in navigator && location.protocol === 'https:') watchForUpdates(navigator.serviceWorker);
