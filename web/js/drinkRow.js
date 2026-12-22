// Eén fles als regel met de reden, gebruikt door "Nu opdrinken" en het drinkplan.
import { el, toast, typeLabel } from './util.js';
import { bottleThumb } from './thumb.js';
import { drinkReason } from './drinkNow.js';
import { openBottle } from './views/wine.js';

/** open: functie die het scherm ververst na het openen; zonder open staat er geen knop. now: moment waarvoor de reden geldt. */
export function drinkRow(w, { open: reload = null, now } = {}) {
  const href = `#/wijn/${w.id}`;
  const name = w.name + (w.vintage ? ` ${w.vintage}` : '');
  const btn = reload ? el('button', { class: 'btn sm', type: 'button', text: 'Openen', 'aria-label': `${name} openen`, onClick: async () => {
    btn.disabled = true;
    try { await openBottle(w.id, reload); } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
  } }) : null;
  return el('div', { class: 'now-item' },
    el('a', { href, 'aria-hidden': 'true', tabindex: '-1' }, bottleThumb(w)),
    el('div', { class: 'now-text' },
      el('a', { class: 'now-name', href, text: name }),
      el('div', { class: 'small muted', text: [w.producer, typeLabel(w.type), `${w.bottles_in_cellar} ×`].filter(Boolean).join(' · ') }),
      el('div', { class: 'small now-reason', text: drinkReason(w, now) })),
    btn);
}
