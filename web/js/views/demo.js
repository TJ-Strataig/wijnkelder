// Openbare demo: inloggen met de pincode die de bezoeker kreeg, plus de strook die laat zien dat dit een demo is.
import { el, clear } from '../util.js';
import { api, session } from '../api.js';
import { COPYRIGHT } from '../../config.js';

/** Naar een route met een volledig verse app, zodat er geen gegevens van de demo en een eigen kelder door elkaar lopen. */
export function restart(path) {
  location.hash = `#${path}`;
  location.reload();
}

export function leave() {
  session.clear();
  restart(session.token ? '/kelder' : '/demo');
}

/** Strook onder de kop zolang iemand in de demo kijkt. */
export function showBanner() {
  const current = document.getElementById('demo-banner');
  if (!session.demo) return current?.remove();
  if (current) return;
  document.getElementById('topbar').after(el('div', { class: 'demo-banner', id: 'demo-banner', role: 'note' },
    el('span', { text: 'Demo met verzonnen wijnen. Wijzigen kan niet; AI-antwoorden zijn voorbeelden.' }),
    el('button', { type: 'button', text: 'Verlaten', 'aria-label': 'Demo verlaten', onClick: leave })));
}

export async function render(main) {
  const card = el('div', { class: 'card' });
  main.append(el('div', { class: 'hero' }, card), el('p', { class: 'muted small copyright', text: COPYRIGHT }));
  const head = () => { clear(card); card.append(el('i', { class: 'logo', 'aria-hidden': 'true' }), el('h1', { class: 'hero-title', text: 'Wijnkelder' }), el('p', { class: 'muted', text: 'Demo' })); };
  const closed = (message) => { head(); card.append(el('p', { role: 'alert', text: message })); };
  head();

  let open;
  try { ({ open } = await api.get('/api/demo/status')); } catch (e) { return closed(e.message); }
  if (!open) return closed('De demo is op dit moment gesloten. Vraag degene van wie je de link kreeg om hem open te zetten.');

  const pin = el('input', { class: 'pin-input', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 4, autocomplete: 'off', 'aria-label': 'Pincode van 4 cijfers', placeholder: '••••' });
  const btn = el('button', { class: 'btn gold block', type: 'submit', text: 'Demo bekijken', disabled: true });
  const status = el('p', { class: 'small', role: 'alert' });
  pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); btn.disabled = pin.value.length !== 4; });
  const form = el('form', { class: 'stack', onSubmit: async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true; status.textContent = '';
    try {
      session.setDemo(await api.post('/api/demo/login', { pin: pin.value }));
      restart('/kelder');
    } catch (err) {
      if (err.data?.closed) return closed(err.message);
      status.textContent = err.message;
      pin.value = ''; pin.focus();
    }
  } }, pin, btn, status);
  card.append(el('p', { text: 'Kijk rond in een verzonnen wijnkelder. Vul de pincode in die je hebt gekregen.' }), form);
  pin.focus();
}
