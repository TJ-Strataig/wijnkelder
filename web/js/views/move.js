// Overstap van het oude naar het nieuwe adres. Een passkey werkt alleen op het adres waar hij is gemaakt, dus:
// 1. #/verhuizen (oud adres): bevestigen met de bestaande passkey; de server geeft een eenmalige code.
// 2. #/welkom (nieuw adres): met die code een nieuwe passkey maken voor hetzelfde account.
// De gegevens staan op de server en veranderen niet. Alleen de voorkeuren van dit apparaat reizen mee.
import { el } from '../util.js';
import { session } from '../api.js';
import { startMove, moveOptions, finishMove, loginWithPasskey, logout, passkeysSupported } from '../auth.js';
import { MOVE } from '../../config.js';

const MOVED_KEY = 'wijnkelder.moved';
const PUSH_KEY = 'wijnkelder.push';
const STAY = new Set(['wijnkelder.session', 'wijnkelder.user', 'wijnkelder.tour', MOVED_KEY]);
const DIRECT = /^\/(registreren|demo|koppelen)$/; // hiervoor is op het oude adres geen passkey nodig

export const onOldAddress = () => location.hostname === MOVE.from;

/** Waar het oude adres heen moet: null = gewoon de app tonen, anders een adres (nieuw adres of het overstapscherm). */
export function moveRedirect(path, hash = location.hash) {
  if (!MOVE.active || !onOldAddress() || path === '/verhuizen') return null;
  let moved = false;
  try { moved = !!localStorage.getItem(MOVED_KEY); } catch { /* privé-modus */ }
  if (moved || DIRECT.test(path)) return `${MOVE.to}${hash}`;
  return `#/verhuizen?next=${encodeURIComponent(hash.replace(/^#/, '') || '/kelder')}`;
}

const safeNext = (next) => (/^\/[a-z]/.test(next || '') && !/^\/(login|verhuizen|welkom)\b/.test(next) ? next : '/kelder');

function readPrefs() {
  const prefs = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith('wijnkelder.') && !STAY.has(key)) prefs[key] = localStorage.getItem(key);
    }
  } catch { /* privé-modus */ }
  return prefs;
}

function writePrefs(prefs) {
  try {
    for (const [key, value] of Object.entries(prefs || {})) if (key.startsWith('wijnkelder.') && !STAY.has(key) && key !== PUSH_KEY) localStorage.setItem(key, value);
  } catch { /* privé-modus */ }
}

// Meldingen horen bij een adres. Het oude abonnement stoppen, anders komen ze straks dubbel; het nieuwe adres vraagt het opnieuw.
async function stopPush() {
  try {
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
    return sub ? await sub.unsubscribe() : false;
  } catch { return false; }
}

function card(main, title) {
  const node = el('div', { class: 'card' }, el('i', { class: 'logo', 'aria-hidden': 'true' }), el('h1', { class: 'hero-title', text: title }));
  main.append(el('div', { class: 'hero' }, node));
  return node;
}

function action(text, run, error) {
  const btn = el('button', { class: 'btn gold block', type: 'button', text });
  btn.addEventListener('click', async () => {
    btn.disabled = true; error.hidden = true;
    try { await run(); } catch (e) { error.textContent = e.message; error.hidden = false; }
    btn.disabled = false;
  });
  return btn;
}

const newHost = () => new URL(MOVE.to).host;

function renderOld(main, query) {
  const box = card(main, 'Wijnkelder is verhuisd');
  const error = el('p', { class: 'small badge bad', role: 'alert', hidden: true });
  box.append(el('p', {}, 'Het nieuwe adres is ', el('strong', { text: newHost() }), '. Je wijnen, foto’s en koppelingen blijven zoals ze zijn.'),
    el('p', { text: 'Zo stap je over, in ongeveer een minuut:' }),
    el('ol', { style: { textAlign: 'left', paddingLeft: '1.4rem', margin: '0 0 1rem' } }, [
      'Tik op Overstappen en bevestig met je passkey, zoals je gewend bent bij het inloggen.',
      'Maak op het nieuwe adres een nieuwe passkey. Daarmee log je voortaan in.',
      'Staat de app op je beginscherm? Verwijder dan daarna het oude pictogram, open het nieuwe adres in je browser en kies “Zet op beginscherm”.',
    ].map((text) => el('li', { style: { marginBottom: '0.4rem' }, text }))));
  if (!passkeysSupported()) {
    box.append(el('p', { class: 'badge bad', text: 'Deze browser ondersteunt geen passkeys. Open deze pagina in Safari of Chrome.' }));
    return;
  }
  box.append(action('Overstappen', async () => {
    const { code } = await startMove(async () => {
      const push = 'serviceWorker' in navigator && await stopPush();
      return { ...readPrefs(), ...(push ? { [PUSH_KEY]: '1' } : {}) };
    });
    try { localStorage.setItem(MOVED_KEY, '1'); } catch { /* privé-modus */ }
    if (session.token) await logout();
    location.replace(`${MOVE.to}#/welkom?${new URLSearchParams({ code, next: safeNext(query.get('next')) })}`);
  }, error), error, el('p', { class: 'small' }, el('a', { href: MOVE.to, text: 'Ik ben al overgestapt op dit apparaat' })));
}

const isPhone = () => /iPhone|iPad|Android/.test(navigator.userAgent);

function renderDone(main, box, { user, prefs, next, navigate }) {
  box.remove();
  const done = card(main, `Klaar, ${user.name}`);
  done.append(el('p', { text: 'Je gebruikt Wijnkelder nu op het nieuwe adres. Vanaf nu log je hier in met je nieuwe passkey.' }));
  if (isPhone()) done.append(el('p', { class: 'small', text: 'Stond de app op je beginscherm? Verwijder het oude pictogram, open dit adres in je browser en kies in het deel- of browsermenu “Zet op beginscherm”. Log daar één keer in met je nieuwe passkey.' }));
  if (prefs?.[PUSH_KEY]) done.append(el('p', { class: 'small', text: 'Pushmeldingen stonden aan. Zet ze hier opnieuw aan via Meer → Instellingen.' }));
  done.append(el('button', { class: 'btn gold block', type: 'button', text: 'Naar mijn wijnkelder', onClick: () => navigate(next) }));
}

async function renderNew(main, query, navigate) {
  const code = query.get('code'), next = safeNext(query.get('next'));
  if (code) history.replaceState(null, '', '#/welkom'); // de code niet in de geschiedenis laten staan
  const box = card(main, 'Welkom op het nieuwe adres');
  const error = el('p', { class: 'small badge bad', role: 'alert', hidden: true });
  const again = el('p', { class: 'small' }, el('a', { href: `https://${MOVE.from}/wijnkelder/#/verhuizen`, text: 'Opnieuw beginnen op het oude adres' }));
  const login = el('button', { class: 'btn ghost block', type: 'button', style: { marginTop: '0.6rem' }, text: 'Ik heb hier al een passkey' });
  login.addEventListener('click', async () => {
    try { await loginWithPasskey(); navigate(next); } catch (e) { error.textContent = e.message; error.hidden = false; }
  });
  let options = null;
  if (code) try { options = await moveOptions(code); } catch (e) { error.textContent = e.message; error.hidden = false; }
  if (!options) return void box.append(el('p', { text: 'Log in, of begin de overstap opnieuw.' }), error, login, again);
  box.append(el('p', {}, 'Nog één stap, ', el('strong', { text: options.name }), ': maak een passkey voor dit adres.'),
    action('Passkey maken', async () => {
      const current = options || await moveOptions(code);
      options = null; // elke opdracht werkt één keer; bij opnieuw proberen een nieuwe ophalen
      const result = await finishMove(code, current);
      writePrefs(result.prefs);
      if (result.prefs?.['wijnkelder.theme']) document.documentElement.dataset.theme = result.prefs['wijnkelder.theme'];
      renderDone(main, box.parentNode || box, { ...result, next, navigate });
    }, error), error, login, again);
}

export async function render(main, { query, mode, navigate }) {
  if (mode === 'welcome') return renderNew(main, query, navigate);
  return renderOld(main, query);
}
