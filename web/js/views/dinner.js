// Etentje: gasten, gelegenheid en gangen in, per gang een wijn uit de kelder uit. Slaat niets op en boekt niets af.
import { el, clear, field, input, toast, typeLabel, wineTitle, drinkStatus } from '../util.js';
import { api } from '../api.js';
import { loadWines } from '../data.js';
import { bottleThumb } from '../thumb.js';

const MAX_COURSES = 6;
const bottles = (n) => `${n} ${n === 1 ? 'fles' : 'flessen'}`;

export function dinnerView(body) {
  const guests = el('input', { type: 'number', min: 1, max: 50, value: 4, inputmode: 'numeric' });
  const occasion = input({ placeholder: 'Bijv. verjaardag, oud en nieuw (optioneel)', maxlength: 200 });
  const rows = [];
  const list = el('div');
  const addBtn = el('button', { class: 'btn ghost sm', type: 'button', text: '＋ Gang toevoegen', onClick: () => addRow('') });
  function addRow(name) {
    if (rows.length >= MAX_COURSES) return;
    const row = { name: input({ value: name, placeholder: 'Gang', maxlength: 60, 'aria-label': 'Naam van de gang' }), dish: input({ placeholder: 'Wat eten jullie?', maxlength: 200, 'aria-label': `Gerecht${name ? ` bij ${name.toLowerCase()}` : ''}` }) };
    row.node = el('div', { class: 'course-row' }, row.name, row.dish, el('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Gang verwijderen', text: '✕', onClick: () => {
      if (rows.length === 1) return;
      rows.splice(rows.indexOf(row), 1); row.node.remove(); addBtn.hidden = false;
    } }));
    rows.push(row); list.append(row.node);
    addBtn.hidden = rows.length >= MAX_COURSES;
  }
  for (const name of ['Voorgerecht', 'Hoofdgerecht', 'Dessert']) addRow(name);
  const out = el('div', { 'aria-live': 'polite' });
  const btn = el('button', { class: 'btn gold', type: 'button', text: '🍷 Kies de wijnen' });
  body.append(el('p', { class: 'muted small', text: 'Vul in met hoeveel jullie zijn en wat jullie eten. De sommelier kiest per gang een wijn uit de kelder. Lege gangen tellen niet mee.' }),
    el('div', { class: 'card' }, el('div', { class: 'form-grid' }, field('Aantal personen', guests), field('Gelegenheid', occasion)), list,
      el('div', { class: 'row', style: { marginTop: '0.8rem' } }, addBtn, btn)), out);

  btn.addEventListener('click', async () => {
    const courses = rows.map((r) => ({ name: r.name.value.trim(), dish: r.dish.value.trim() })).filter((c) => c.dish);
    if (!courses.length) return toast('Vul bij minstens één gang in wat jullie eten', 'error');
    btn.disabled = true; btn.textContent = 'De sommelier stelt het menu samen…'; clear(out);
    try {
      const r = await api.post('/api/sommelier/dinner', { guests: Number(guests.value), occasion: occasion.value.trim() || undefined, courses });
      const photos = new Map((await loadWines().catch(() => [])).map((w) => [w.id, w]));
      out.append(el('h2', { text: 'Het wijnmenu' }));
      if (r.summary) out.append(el('p', { text: r.summary }));
      out.append(el('p', { class: 'muted small', text: `Gerekend met één glas van 125 ml per persoon per gang: ${bottles(r.bottles)} per gang voor ${r.guests} ${r.guests === 1 ? 'persoon' : 'personen'}.` }));
      for (const c of r.courses) out.append(courseCard(c, photos));
    } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; btn.textContent = '🍷 Kies de wijnen'; }
  });
}

function courseCard(c, photos) {
  const head = el('div', { class: 'small muted', text: `${c.name}: ${c.dish}` });
  const w = c.wine;
  if (!w) return el('div', { class: 'card' }, head, el('strong', { text: 'Geen passende wijn in de kelder' }), c.reason ? el('p', { style: { margin: '0.4rem 0 0' }, text: c.reason }) : null);
  return el('div', { class: 'card suggestion' }, bottleThumb(photos.get(w.id) || w),
    el('div', {}, head,
      el('a', { class: 'now-name', href: `#/wijn/${w.id}`, text: wineTitle(w) }),
      el('div', { class: 'small muted', text: [typeLabel(w.type), w.region || w.country, `${bottles(c.bottles + c.short)} nodig, ${w.bottles} op voorraad`, drinkStatus(w)?.label].filter(Boolean).join(' · ') }),
      c.short ? el('div', { class: 'small now-reason', text: `Er ${c.short === 1 ? 'komt 1 fles' : `komen ${c.short} flessen`} tekort: schenk kleinere glazen of zet er een tweede wijn naast.` }) : null,
      el('p', { style: { margin: '0.4rem 0 0' }, text: c.reason || '' }),
      c.serve ? el('div', { class: 'small', text: `Serveertip: ${c.serve}` }) : null));
}
