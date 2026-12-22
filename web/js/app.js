// Startpunt van de webapp: routering, navigatie, thema en sessiebewaking.
import { el, clear, toast, modal, fmtDateTime } from './util.js';
import { api } from './api.js';
import { session } from './api.js';
import { logout } from './auth.js';
import { COPYRIGHT } from '../config.js';
import { invalidateWines } from './data.js';
import { applyDesign, designLabel, getDesign, isGallery, nextDesign, toggleDesign } from './design.js';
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
import * as scan from './views/scan.js';

const NAV = [
  { path: '/kelder', label: 'Kelder', ico: '🍷' },
  { path: '/toevoegen', label: 'Toevoegen', ico: '＋' },
  { path: '/sommelier', label: 'Sommelier', ico: '🎩' },
  { path: '/historie', label: 'Historie', ico: '📜' },
  { path: '/inzichten', label: 'Inzichten', ico: '👅' },
  { path: '/voorraad', label: 'Voorraad', ico: '🛒' },
  { path: '/instellingen', label: 'Instellingen', ico: '⚙️' },
  { path: '/meer', label: 'Meer', ico: '☰' },
];

// Ontwerp Galerij: onderbalk met vier vaste onderdelen; de rest staat onder Meer. Op desktop past het volledige menu.
const GALLERY_LABELS = { '/historie': 'Gedronken' };
const GALLERY_BOTTOM = ['/kelder', '/toevoegen', '/historie', '/meer'];

const MENU_GROUPS = [
  { path: '/voorraad', label: 'Voorraad', links: [
    ['/voorraad', 'Voorraad & beheer'], ['/herkomst', 'Herkomst'], ['/wijnhuizen', 'Wijnhuizen'],
  ] },
  { path: '/sommelier', label: 'Sommelier', links: [
    ['/sommelier', 'Chat'], ['/winkel', 'In de winkel'], ['/vanavond', 'Vanavond'], ['/verlanglijst', 'Verlanglijst'],
  ] },
];

const ROUTES = [
  { pattern: /^\/login$/, view: login, public: true },
  { pattern: /^\/registreren$/, view: login, public: true, mode: 'register' },
  { pattern: /^\/kelder$/, view: cellar },
  { pattern: /^\/overzicht$/, view: overview },
  { pattern: /^\/nieuws$/, view: news },
  { pattern: /^\/winkel$/, view: scan },
  { pattern: /^\/wijn\/([^/]+)$/, view: wine },
  { pattern: /^\/toevoegen$/, view: add },
  { pattern: /^\/bulk$/, view: add },
  { pattern: /^\/vanavond$/, view: tonight },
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

let activeNav = null;
function renderNav(active) {
  activeNav = active;
  const user = session.user;
  const side = document.getElementById('sidenav');
  const bottom = document.getElementById('bottomnav');
  clear(side); clear(bottom);
  const gallery = isGallery();
  const bottomActive = gallery && !GALLERY_BOTTOM.includes(active) ? '/meer' : active;
  const navLink = (n, current) => el('a', { href: `#${n.path}`, class: current === n.path ? 'active' : '' },
    el('span', { class: `ico ico-${n.path.slice(1)}`, text: n.ico }), (gallery && GALLERY_LABELS[n.path]) || n.label);
  for (const n of NAV) {
    side.append(navLink(n, active));
    if (!gallery || GALLERY_BOTTOM.includes(n.path)) bottom.append(navLink(n, bottomActive));
  }
  // Op een smal scherm past niet de hele onderbalk; zet het actieve onderdeel in beeld.
  const current = bottom.querySelector('a.active');
  if (current && bottom.scrollWidth > bottom.clientWidth) bottom.scrollLeft = Math.max(0, current.offsetLeft - (bottom.clientWidth - current.offsetWidth) / 2);
  updateNavHints();
  document.getElementById('user-chip').textContent = user ? user.name : '';
  refreshBell();
}

// Onderbalk: een pijltje met vervaging aan de kant waar nog menu-onderdelen buiten beeld staan.
function updateNavHints() {
  const wrap = document.getElementById('bottomnav-wrap');
  const bottom = document.getElementById('bottomnav');
  if (!wrap || !bottom || wrap.hidden) return;
  const max = bottom.scrollWidth - bottom.clientWidth;
  wrap.classList.toggle('more-left', max > 2 && bottom.scrollLeft > 2);
  wrap.classList.toggle('more-right', max > 2 && bottom.scrollLeft < max - 2);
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

function initNavHints() {
  const wrap = document.getElementById('bottomnav-wrap');
  const bottom = document.getElementById('bottomnav');
  if (!wrap || !bottom) return;
  bottom.addEventListener('scroll', updateNavHints, { passive: true });
  window.addEventListener('resize', updateNavHints);
  if ('ResizeObserver' in window) new ResizeObserver(updateNavHints).observe(bottom);
  for (const arrow of wrap.querySelectorAll('.bottomnav-arrow')) {
    arrow.addEventListener('click', () => {
      const direction = arrow.classList.contains('prev') ? -1 : 1;
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      bottom.scrollBy({ left: direction * bottom.clientWidth * 0.7, behavior: smooth ? 'smooth' : 'auto' });
    });
  }
}

function renderMore(main) {
  const user = session.user;
  const links = [
    ['/overzicht', '📋', 'Wijnoverzicht', 'Alle wijnen in één tabel: bewerken, selecteren, verwijderen en AI-check (handig op een groot scherm)'],
    ['/nieuws', '📰', 'Wijnnieuws', 'Het laatste uit de wijnwereld, met bovenaan wat over jullie kelder gaat'],
    ['/historie', '📜', isGallery() ? GALLERY_LABELS['/historie'] : 'Historie', 'Gedronken flessen, proefnotities, activiteitenlog'],
    ['/sommelier', '🎩', 'De Sommelier', 'Chat, In de winkel: fles fotograferen, Vanavond: spijs & wijn, restaurantadvies en verlanglijst'],
    ['/inzichten', '👅', 'Inzichten', 'Smaakprofielen, prijs-kwaliteit, jaaroverzicht en statistieken'],
    ['/voorraad', '🛒', 'Voorraad', 'Aankooplijst, inventarisatie, cadeaus, herkomst en wijnhuizen'],
    ['/rekken', '🗄️', 'Rekken & vakken', 'Locaties, rekken, vakken en bezetting'],
    ['/instellingen', '⚙️', 'Instellingen', user?.role === 'admin' ? 'Passkeys, app, export en huishoudbeheer' : 'Passkeys, app en export'],
  ].filter(Boolean);
  main.append(el('h1', { text: 'Meer' }), el('div', { class: 'stack' }, links.map(([p, ico, t, d]) =>
    el('a', { href: `#${p}`, class: 'card row', style: { textDecoration: 'none', color: 'inherit' } },
      el('span', { class: `more-ico ico-${p.slice(1)}`, style: { fontSize: '1.6rem' }, text: ico }),
      el('div', {}, el('strong', { text: t }), el('div', { class: 'muted small', text: d }))))),
    el('button', { class: 'btn ghost block', type: 'button', onClick: async () => { await logout(); navigate('/login'); }, text: 'Uitloggen' }),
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
  applyDesign();
  const designToggle = document.getElementById('design-toggle');
  designToggle?.addEventListener('click', () => {
    toast(`Ontwerp ${designLabel(toggleDesign())} actief`, 'ok');
  });
  const labelToggle = () => {
    if (!designToggle) return;
    designToggle.title = `Ontwerp ${designLabel(nextDesign())} gebruiken`;
    designToggle.setAttribute('aria-label', designToggle.title);
  };
  labelToggle();
  window.addEventListener('wk:design', labelToggle);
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
const mainTemplate = document.getElementById('main').cloneNode(false);
// In een frame van een andere site niets tekenen of doen (zie js/frame-guard.js).
const FRAMED = document.documentElement.classList.contains('framed');

async function render() {
  if (FRAMED) return;
  const version = ++renderVersion;
  const { path, query } = parseHash();
  const main = document.getElementById('main');
  const route = ROUTES.find((r) => r.pattern.test(path));
  const loggedIn = !!session.token;

  if (!route) return navigate('/kelder');
  if (!route.public && !loggedIn) {
    // Na inloggen terug naar de koppelaanvraag van Wijnnotities.
    if (path === '/koppelen') { try { sessionStorage.setItem('wijnkelder.afterLogin', location.hash); } catch { /* privé-modus */ } }
    return navigate('/login');
  }
  if (route.public && loggedIn && path === '/login') return navigate('/kelder');
  if (route.admin && session.user?.role !== 'admin') { toast('Alleen voor beheerders', 'error'); return navigate('/kelder'); }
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

  document.getElementById('topbar').hidden = !loggedIn;
  document.getElementById('bottomnav').hidden = !loggedIn;
  const navWrap = document.getElementById('bottomnav-wrap');
  if (navWrap) navWrap.hidden = !loggedIn;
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
  if (group && isGallery()) {
    // Op een smal scherm past niet elk onderdeel; zet het actieve in beeld.
    const menu = content.querySelector('.section-menu');
    const current = menu?.querySelector('a.active');
    if (current && menu.scrollWidth > menu.clientWidth) menu.scrollLeft = current.offsetLeft - (menu.clientWidth - current.offsetWidth) / 2;
  }
  content.scrollTop = 0; window.scrollTo(0, 0);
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
// Ander ontwerp gekozen: menu bijwerken. Alleen pagina's zonder invoer opnieuw tekenen, zodat er geen invoer verdwijnt.
window.addEventListener('wk:design', () => {
  if (FRAMED || !session.token) return;
  if (/^\/(kelder|historie|wijn\/[^/]+)$/.test(parseHash().path)) render();
  else if (activeNav) renderNav(activeNav);
});
window.addEventListener('wk:logout', () => { invalidateWines(); navigate('/login'); });
if (!FRAMED) {
  initTheme();
  initNavHints();
  initTopbarHeight();
  applyDesign(getDesign());
  render();
}

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
