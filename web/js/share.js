// Een wijn delen met iemand zonder toegang tot de app: openbare link aanzetten, versturen en weer uitzetten.
import { el, clear, modal, checkbox, toast, wineTitle } from './util.js';
import { api } from './api.js';
import { API_BASE } from '../config.js';

export const shareUrl = (share) => `${API_BASE}${share.path}`;

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Link gekopieerd', 'ok'); }
  catch { toast('Kopiëren lukt niet in deze browser. Houd de link ingedrukt om hem te kopiëren.', 'error'); }
}

export async function shareDialog(w) {
  const path = `/api/wines/${w.id}/share`;
  let state;
  try { state = await api.get(path); } catch (e) { toast(e.message, 'error'); return; }
  const body = el('div', { class: 'stack' });

  const run = async (btn, action, done) => {
    btn.disabled = true;
    try { state = await action(); toast(done, 'ok'); }
    catch (e) { toast(e.message, 'error'); }
    draw(); // ook na een fout: toont weer wat de server het laatst meldde
  };
  const notesChoice = (checked) => (state.tasting_count ? checkbox(`Proefnotities laten zien (${state.tasting_count}), met naam en score`, { checked }) : null);
  const privacy = () => el('p', { class: 'small muted', text: 'Te zien: foto’s, wijngegevens en drinkvenster. Nooit te zien: prijzen, voorraad, plek in de kelder, van wie je de fles kreeg en je eigen notities bij de wijn.' });

  function draw() {
    clear(body);
    if (!state.share) {
      const notes = notesChoice(true);
      const on = el('button', { class: 'btn', type: 'button', text: 'Deellink maken' });
      on.addEventListener('click', () => run(on, () => api.post(path, { include_notes: notes ? notes.input.checked : true }), 'Deellink staat aan'));
      body.append(el('p', { text: 'Iedereen met de link kan deze wijn bekijken, zonder account. Je kunt de link altijd weer uitzetten.' }));
      if (notes) body.append(notes.wrap);
      body.append(privacy(), el('div', { class: 'row' }, on));
      return;
    }
    const url = shareUrl(state.share);
    const text = wineTitle(w);
    const notes = notesChoice(state.share.include_notes);
    notes?.input.addEventListener('change', () => run(notes.input, () => api.post(path, { include_notes: notes.input.checked }), notes.input.checked ? 'Proefnotities zichtbaar' : 'Proefnotities verborgen'));
    const off = el('button', { class: 'btn ghost sm', type: 'button', text: 'Deellink uitzetten' });
    off.addEventListener('click', () => run(off, () => api.del(path), 'Deellink staat uit; de oude link werkt niet meer'));
    body.append(el('p', {}, 'Iedereen met deze link kan de wijn bekijken: ', el('a', { href: url, target: '_blank', rel: 'noopener', text: 'bekijk de pagina', title: url })));
    body.append(el('div', { class: 'row' },
      // Zonder await vóór navigator.share: iOS staat het deelmenu alleen direct na een tik toe.
      navigator.share ? el('button', { class: 'btn', type: 'button', text: 'Versturen…', onClick: () => navigator.share({ title: text, text, url }).catch((e) => { if (e.name !== 'AbortError') copy(url); }) }) : null,
      el('a', { class: 'btn secondary', href: `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, target: '_blank', rel: 'noopener', text: 'WhatsApp' }),
      el('button', { class: 'btn secondary', type: 'button', text: 'Kopieer link', onClick: () => copy(url) })));
    if (notes) body.append(notes.wrap);
    body.append(privacy(), el('div', { class: 'row' }, off));
  }

  draw();
  modal({ title: 'Wijn delen', body, actions: [{ label: 'Sluiten', class: 'ghost' }] });
}
