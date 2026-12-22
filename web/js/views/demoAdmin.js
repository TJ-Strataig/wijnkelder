// Beheer van de openbare demo (alleen hoofdbeheerder): openen voor een aantal dagen met een pincode, link delen, sluiten.
import { el, clear, field, confirmDialog, toast, fmtDateTime } from '../util.js';
import { api } from '../api.js';

const STATE = {
  never: ['', 'Nog niet geopend'], open: ['ok', 'Open'], closed: ['', 'Gesloten'], expired: ['', 'Verlopen'], blocked: ['bad', 'Geblokkeerd'],
};
const demoUrl = () => `${location.origin}${location.pathname}#/demo`;

export function demoCard() {
  const card = el('div', { class: 'card', id: 'demo-card' });
  const root = el('div', { class: 'stack' });
  card.append(el('h2', { style: { marginTop: 0 }, text: 'Demo' }),
    el('p', { class: 'small muted', text: 'Laat anderen de app zien met een verzonnen kelder. Bezoekers kunnen alles bekijken en niets wijzigen. Jullie eigen kelder is er niet te zien en de demo gebruikt geen AI-tegoed.' }), root);

  const run = async (btn, action, done) => {
    btn.disabled = true;
    try { const { demo } = await action(); toast(done, 'ok'); draw(demo); } catch (e) { toast(e.message, 'error'); btn.disabled = false; }
  };

  function draw(demo) {
    clear(root);
    const [cls, label] = STATE[demo.state] || STATE.never;
    const isOpen = demo.state === 'open';
    root.append(el('p', { style: { margin: 0 } }, el('span', { class: `badge ${cls}`, text: label }),
      isOpen ? ` tot ${fmtDateTime(demo.expires_at)}` : demo.state === 'expired' ? ` op ${fmtDateTime(demo.expires_at)}` : ''));
    if (demo.state === 'blocked') root.append(el('p', { text: `Er is ${demo.max_attempts} keer achter elkaar een verkeerde pincode ingevoerd. Open de demo opnieuw met een nieuwe pincode.` }));
    if (isOpen) {
      const url = demoUrl();
      const close = el('button', { class: 'btn ghost sm', type: 'button', text: 'Demo sluiten' });
      close.addEventListener('click', async () => {
        if (await confirmDialog('Demo sluiten', 'Iedereen die nu in de demo kijkt, wordt er direct uitgezet.', { okLabel: 'Sluiten', danger: true })) run(close, () => api.del('/api/admin/demo'), 'Demo gesloten');
      });
      root.append(
        el('p', { class: 'small muted', style: { margin: 0 }, text: `${demo.logins} keer ingelogd${demo.last_login_at ? `, laatst ${fmtDateTime(demo.last_login_at)}` : ''} · ${demo.failed} van ${demo.max_attempts} foute pogingen` }),
        el('p', { style: { margin: 0 } }, 'Link: ', el('a', { href: url, target: '_blank', rel: 'noopener', text: url })),
        el('div', { class: 'row' },
          el('button', { class: 'btn secondary sm', type: 'button', text: 'Kopieer link', onClick: async () => { try { await navigator.clipboard.writeText(url); toast('Link gekopieerd', 'ok'); } catch { toast('Kopiëren lukt niet in deze browser. Houd de link ingedrukt om hem te kopiëren.', 'error'); } } }),
          navigator.share ? el('button', { class: 'btn secondary sm', type: 'button', text: 'Delen…', onClick: () => navigator.share({ title: 'Demo Wijnkelder', text: 'Bekijk de demo van de Wijnkelder-app. De pincode krijg je van mij.', url }).catch(() => {}) }) : null,
          close));
      return;
    }
    const days = el('input', { type: 'number', min: 1, max: demo.max_days, value: demo.days || 7, inputmode: 'numeric' });
    const pin = el('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 4, autocomplete: 'off', placeholder: '4 cijfers' });
    pin.addEventListener('input', () => { pin.value = pin.value.replace(/\D/g, '').slice(0, 4); });
    const open = el('button', { class: 'btn gold', type: 'button', text: demo.state === 'never' ? 'Demo openen' : 'Demo opnieuw openen' });
    open.addEventListener('click', () => {
      if (!/^\d{4}$/.test(pin.value)) return toast('Kies een pincode van 4 cijfers', 'error');
      run(open, () => api.post('/api/admin/demo', { days: Number(days.value), pin: pin.value }), 'De demo staat open');
    });
    root.append(el('div', { class: 'form-grid' },
      field('Aantal dagen open', days, { hint: `1 tot en met ${demo.max_days}` }),
      field('Pincode', pin, { hint: `${demo.state === 'never' ? '' : 'Anders dan de vorige. '}Onthoud hem: hij is later niet meer op te vragen.` })),
      el('div', { class: 'row' }, open));
  }

  api.get('/api/admin/demo').then(({ demo }) => draw(demo)).catch((e) => root.append(el('p', { class: 'small muted', text: e.message })));
  return card;
}
