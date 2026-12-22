// Rondleiding door de app voor nieuwe gebruikers: loopt langs de echte schermen en licht per stap een onderdeel uit.
// Wijzigt niets in de kelder en gebruikt geen AI. Start vanzelf na de registratie en daarna altijd via #/rondleiding.
import { el, clear } from './util.js';

const PENDING_KEY = 'wijnkelder.tour';
const GAP = 12; // ruimte tussen uitgelicht onderdeel, kaart en schermrand
const WAIT_MS = 4000; // zo lang wachten we op een scherm dat nog laadt; daarna komt de uitleg zonder uitlichting

/** Stappen: path (scherm), nav (menuknop), target (uit te lichten onderdeel), title en text. */
export const STEPS = [
  { path: '/kelder', title: (user) => `Welkom${user?.name ? `, ${user.name}` : ''}!`,
    text: 'In een paar stappen zie je waar alles zit. Er verandert niets in je kelder en je kunt op elk moment stoppen. Later opnieuw kijken kan via Meer.' },
  { path: '/kelder', nav: true, target: '#main .cellar-head', title: 'Je kelder',
    text: 'Hier staan al je wijnen. Zodra er flessen met een drinkvenster in liggen, zie je bovenaan welke je het eerst kunt opdrinken. Tik op een wijn om alle gegevens te zien, een fles te openen of de wijn te delen.' },
  { path: '/toevoegen', nav: true, target: '#main > .tabs', title: 'Wijnen toevoegen',
    text: 'Voeg één wijn toe met een foto van het etiket of met de hand. Met Bulk doe je veel flessen achter elkaar en met Excel-import neem je een bestaande lijst over. Bij vrienden is voor wijn die je ergens anders dronk.' },
  { path: '/sommelier', nav: true, target: '#main .chat-composer', title: 'Vraag het de Sommelier',
    text: 'Stel een vraag over wijn, of stuur een foto van een etiket of wijnkaart. De Sommelier kijkt mee in je kelder en wijzigt pas iets als jij op Bevestigen tikt.' },
  { path: '/sommelier', target: '#main > .section-menu', title: 'Kiezen wat je drinkt',
    text: 'Vanavond zoekt een wijn bij je gerecht en stelt voor een etentje per gang een wijn voor. Drinkplan verdeelt de flessen die eerst op moeten over de komende maanden. In de winkel helpt je bij het kopen.' },
  { path: '/historie', nav: true, target: '#main > .tabs', title: 'Wat je gedronken hebt',
    text: 'Een fles die je opent of weggeeft, gaat naar de Historie, met datum en opmerking. Vergist? Dan zet je de fles gewoon terug.' },
  { path: '/meer', nav: true, target: '#main a[href="#/rekken"]', title: 'Geef je flessen een plek',
    text: 'Maak je rekken en vakken aan, dan weet je van elke fles waar hij ligt. Onder Meer staan ook je inzichten, het wijnoverzicht en wijnnieuws.' },
  { path: '/instellingen', target: '#passkeys-card', title: 'Ook op een ander apparaat',
    text: 'Je logt in met een passkey, zonder wachtwoord. Voeg hier een passkey toe op elk apparaat waarop je de kelder wilt gebruiken.' },
  { path: '/instellingen', target: '#links-card', title: 'Proefnotities',
    text: 'Proefnotities schrijf je in een aparte app. Is die aan je kelder gekoppeld, dan zie je je notities en scores ook hier terug bij je wijnen.' },
  { path: '/kelder', title: 'Klaar om te beginnen', last: true,
    text: 'Voeg nu je eerste wijn toe, of kijk zelf rond. Je vindt deze rondleiding terug onder Meer.' },
];

// ---- eerste keer --------------------------------------------------------------------------------

/** Na de registratie: laat de rondleiding vanzelf starten zodra deze gebruiker de kelder opent. */
export function markTourPending(user) {
  try { if (user?.id) localStorage.setItem(PENDING_KEY, user.id); } catch { /* privé-modus: dan alleen via Meer */ }
}

/** Eenmalig true voor de gebruiker die zich net op dit apparaat heeft geregistreerd. */
export function takeTourPending(user) {
  try {
    if (!user?.id || localStorage.getItem(PENDING_KEY) !== user.id) return false;
    localStorage.removeItem(PENDING_KEY);
    return true;
  } catch { return false; }
}

// ---- plaatsing ----------------------------------------------------------------------------------

/** Plek voor de kaart: onder het uitgelichte onderdeel, anders erboven, anders waar de meeste ruimte is. */
export function placeCard(hole, card, view) {
  const clamp = (v, max) => Math.max(GAP, Math.min(v, max - GAP));
  if (!hole) return { left: clamp((view.width - card.width) / 2, view.width - card.width), top: clamp((view.height - card.height) / 2, view.height - card.height) };
  const left = clamp(hole.left + hole.width / 2 - card.width / 2, view.width - card.width);
  const below = view.height - (hole.top + hole.height), above = hole.top;
  const need = card.height + 2 * GAP;
  const top = below >= need || (above < need && below >= above) ? hole.top + hole.height + GAP : hole.top - GAP - card.height;
  return { left, top: clamp(top, view.height - card.height) };
}

const roundedRect = ({ left, top, width, height }, r = 12) => {
  const q = Math.min(r, width / 2, height / 2);
  return `M${left + q} ${top}h${width - 2 * q}a${q} ${q} 0 0 1 ${q} ${q}v${height - 2 * q}a${q} ${q} 0 0 1 ${-q} ${q}h${2 * q - width}a${q} ${q} 0 0 1 ${-q} ${-q}v${2 * q - height}a${q} ${q} 0 0 1 ${q} ${-q}z`;
};

// Zichtbaar deel van een onderdeel, met een randje eromheen.
function holeOf(node, view, pad = 6) {
  const r = node?.getBoundingClientRect();
  if (!r || !r.width || !r.height) return null;
  const left = Math.max(2, r.left - pad), top = Math.max(2, r.top - pad);
  const right = Math.min(view.width - 2, r.right + pad), bottom = Math.min(view.height - 2, r.bottom + pad);
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null;
}

/** Kort een hoog onderdeel in als de kaart er anders niet onder of boven past. */
export function fitHole(hole, card, view) {
  if (!hole) return null;
  const need = card.height + 2 * GAP;
  const room = view.height - need - hole.top;
  if (hole.top >= need || hole.height <= room) return hole;
  return { ...hole, height: Math.min(hole.height, Math.max(80, room)) };
}

// ---- rondleiding --------------------------------------------------------------------------------

let active = null;

/** Start de rondleiding. Eén tegelijk; opnieuw starten begint vooraan. */
export function startTour({ user, steps = STEPS } = {}) {
  active?.stop();
  const app = document.getElementById('app');
  const shade = el('div', { class: 'tour-shade' });
  const rings = [el('div', { class: 'tour-ring' }), el('div', { class: 'tour-ring' })];
  const card = el('div', { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', 'aria-describedby': 'tour-text', tabindex: '-1' });
  const root = el('div', { class: 'tour', id: 'tour' }, shade, rings, card);
  let at = 0, run = 0, target = null, stopped = false;

  const currentPath = () => window.location.hash.replace(/^#/, '').split('?')[0] || '/kelder';
  const visible = (node) => !!node && node.getClientRects().length > 0;
  const step = () => steps[at];
  const targetNode = () => (step().target ? document.querySelector(step().target) : null);
  // Boven of onder in beeld, afhankelijk van het scherm: dezelfde menuknop.
  const navNode = () => (step().nav ? [...document.querySelectorAll(`#sidenav a[href="#${step().path}"], #bottomnav a[href="#${step().path}"]`)].find(visible) : null);

  function layout() {
    if (stopped) return;
    const view = { width: document.documentElement.clientWidth, height: window.innerHeight };
    if (target && !target.isConnected) target = targetNode(); // het scherm is opnieuw getekend
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const holes = [fitHole(holeOf(target, view), size, view), holeOf(navNode(), view, 2)];
    shade.style.clipPath = `path(evenodd, "M0 0H${view.width}V${view.height}H0z${holes.filter(Boolean).map((h) => roundedRect(h)).join('')}")`;
    holes.forEach((h, i) => {
      rings[i].hidden = !h;
      if (h) Object.assign(rings[i].style, { left: `${h.left}px`, top: `${h.top}px`, width: `${h.width}px`, height: `${h.height}px` });
    });
    const pos = placeCard(holes[0], size, view);
    Object.assign(card.style, { left: `${pos.left}px`, top: `${pos.top}px` });
  }

  function draw() {
    const s = step();
    const last = at === steps.length - 1;
    const button = (cls, text, onClick) => el('button', { class: `btn ${cls}`, type: 'button', text, onClick });
    clear(card);
    card.append(
      el('div', { class: 'tour-top' }, el('span', { class: 'small muted', text: `Stap ${at + 1} van ${steps.length}` }),
        last ? null : button('ghost sm', 'Overslaan', () => stop({ home: true }))),
      el('h2', { id: 'tour-title', text: typeof s.title === 'function' ? s.title(user) : s.title }),
      el('p', { id: 'tour-text', text: s.text }),
      el('div', { class: 'tour-actions' },
        at && !last ? button('ghost', 'Terug', () => show(at - 1)) : null,
        last ? button('secondary', 'Zelf rondkijken', () => stop({ home: true })) : null,
        last ? button('gold', 'Wijn toevoegen', () => { stop(); window.location.hash = '#/toevoegen'; })
          : button('gold', at ? 'Volgende' : 'Start', () => show(at + 1))));
  }

  // Wacht tot het nieuwe scherm er staat; `before` is het oude <main>, dat de router bij elke navigatie vervangt.
  async function ready(before, id) {
    const until = Date.now() + WAIT_MS;
    while (id === run && Date.now() < until) {
      if (document.getElementById('main') !== before && (!step().target || visible(targetNode()))) return;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }

  async function show(index) {
    const id = ++run;
    at = index;
    target = null;
    for (const b of card.querySelectorAll('button')) b.disabled = true; // geen dubbele stap tijdens het laden
    const main = document.getElementById('main');
    const move = currentPath() !== step().path;
    if (move) window.location.replace(`#${step().path}`);
    await ready(move ? main : null, id);
    if (id !== run || stopped) return;
    target = targetNode();
    draw();
    // Onderdeel net onder de vaste bovenbalk zetten, zodat er ruimte voor de uitleg blijft.
    const top = target ? target.getBoundingClientRect().top + window.scrollY - document.getElementById('topbar').offsetHeight - 2 * GAP : 0;
    window.scrollTo(0, Math.max(0, top));
    root.classList.add('ready');
    layout();
    card.focus({ preventScroll: true });
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); stop({ home: true }); }
    if (e.key !== 'Tab') return;
    const buttons = [...card.querySelectorAll('button')];
    const edge = e.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge || document.activeElement === card && e.shiftKey) { e.preventDefault(); (e.shiftKey ? buttons.at(-1) : buttons[0]).focus(); }
  }
  // Zelf ergens anders heen (terugknop, uitgelogd): dan stopt de rondleiding.
  const onHash = () => { if (currentPath() !== step().path) stop(); };

  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(layout) : null;
  function stop({ home = false } = {}) {
    if (stopped) return;
    stopped = true; run++;
    active = null;
    root.remove();
    app.inert = false;
    resize?.disconnect();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', onHash);
    window.removeEventListener('resize', layout);
    window.removeEventListener('scroll', layout);
    if (home) {
      if (currentPath() !== '/kelder') window.location.replace('#/kelder');
      window.scrollTo(0, 0);
    }
    document.getElementById('main')?.focus({ preventScroll: true });
  }

  app.inert = true; // de app eronder is te zien maar niet te bedienen
  document.body.append(root);
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', onHash);
  window.addEventListener('resize', layout);
  window.addEventListener('scroll', layout, { passive: true });
  resize?.observe(app);
  resize?.observe(card);
  active = { stop };
  show(0);
  return active;
}
