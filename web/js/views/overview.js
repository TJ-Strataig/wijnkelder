// Wijnoverzicht: alle wijnen in één tabel, bedoeld voor een groot scherm (werkt ook op mobiel, met horizontaal scrollen).
// Zoeken, filteren en sorteren; een rij direct bewerken; wijnen selecteren om ze in één keer te verwijderen of door de
// AI opnieuw te laten controleren, met een model naar keuze. AI-voorstellen sla je per wijn of allemaal tegelijk op.
import { el, clear, select, checkbox, toast, typeLabel, TYPE_LABELS, TYPE_ICONS, wineTitle, fmtDate, debounce } from '../util.js';
import { photoUrl } from '../api.js';
import { loadWines } from '../data.js';
import { CONFIDENCE_FILTERS, CONFIDENCE_TITLE, confidencePct, confidenceClass, confidenceMatches, compareConfidence } from '../confidence.js';
import { saveWineFields } from '../aiReview.js';
import { windowSourceShort } from '../drinkWindow.js';
import { bulkActions } from '../bulkActions.js';


const text = (v) => String(v ?? '').toLowerCase();
const COLUMNS = [
  ['name', 'Wijn', (a, b) => text(a.name).localeCompare(text(b.name), 'nl')],
  ['vintage', 'Jaar', (a, b) => (a.vintage || 0) - (b.vintage || 0)],
  ['producer', 'Wijnhuis', (a, b) => text(a.producer).localeCompare(text(b.producer), 'nl')],
  ['type', 'Type', (a, b) => text(typeLabel(a.type)).localeCompare(text(typeLabel(b.type)), 'nl')],
  ['region', 'Herkomst', (a, b) => text(a.region || a.country).localeCompare(text(b.region || b.country), 'nl')],
  ['grapes', 'Druiven', (a, b) => text((a.grapes || []).join()).localeCompare(text((b.grapes || []).join()), 'nl')],
  ['drink', 'Drinkvenster', (a, b) => (a.drink_until || 9999) - (b.drink_until || 9999)],
  ['bottles', 'Flessen', (a, b) => a.bottles_in_cellar - b.bottles_in_cellar],
  ['created', 'Toegevoegd', (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))],
  ['updated', 'Gewijzigd', (a, b) => String(a.updated_at || '').localeCompare(String(b.updated_at || ''))],
  ['confidence', 'AI', compareConfidence],
];

function confidenceCell(w) {
  const pct = confidencePct(w);
  return el('td', { class: 'num' }, pct === null ? el('span', { class: 'muted', text: '—' }) : el('span', { class: `badge ${confidenceClass(pct)}`, title: CONFIDENCE_TITLE, text: `${pct}%` }));
}

const drinkWindow = (w) => (w.drink_from || w.drink_until ? `${w.drink_from || '?'} – ${w.drink_until || '?'}` : '—');

export async function render(main) {
  main.classList.add('wide');
  let wines = await loadWines({ force: true });
  const state = { q: '', type: '', confidence: '', showEmpty: false, toCheck: false, sort: 'name', dir: 1 };
  const selected = new Set();
  let editing = null;

  main.append(el('div', { class: 'row between' },
    el('div', {}, el('h1', { text: 'Wijnoverzicht' }),
      el('div', { class: 'muted small', text: 'Alle wijnen in één tabel. Vink wijnen aan om ze te verwijderen of door de AI te laten controleren; met ✎ bewerk je een rij direct.' })),
    el('a', { class: 'btn ghost sm', href: '#/kelder', text: '← Kelder' })));

  // Zoeken en filteren
  const search = el('input', { type: 'search', placeholder: 'Zoek op naam, wijnhuis, streek, druif…', 'aria-label': 'Zoeken' });
  search.addEventListener('input', debounce(() => { state.q = search.value; draw(); }, 150));
  const typeSel = select([['', 'Alle types'], ...Object.entries(TYPE_LABELS)], { value: '', 'aria-label': 'Type', style: { width: 'auto' } });
  typeSel.addEventListener('change', () => { state.type = typeSel.value; draw(); });
  const confSel = select(CONFIDENCE_FILTERS, { value: '', 'aria-label': 'AI-zekerheid', title: CONFIDENCE_TITLE, style: { width: 'auto' } });
  confSel.addEventListener('change', () => { state.confidence = confSel.value; draw(); });
  const empty = checkbox('Ook wijnen zonder flessen');
  empty.input.addEventListener('change', () => { state.showEmpty = empty.input.checked; draw(); });
  const toCheck = checkbox('Alleen te controleren');
  toCheck.input.addEventListener('change', () => { state.toCheck = toCheck.input.checked; draw(); });
  const count = el('span', { class: 'muted small' });
  main.append(el('div', { class: 'toolbar' }, search, typeSel, confSel, empty.wrap, toCheck.wrap, count));

  // Actiebalk voor de selectie (gedeeld met de Kelder)
  const bulk = bulkActions({
    selected, getWines: () => wines,
    onDeleted: (id) => { wines = wines.filter((x) => x.id !== id); },
    onUpdated: (updated) => replaceWine(updated),
    redraw: (reason) => { if (reason !== 'ai' || !editing) draw(); },
  });
  main.append(bulk.bar, bulk.results);

  // Tabel
  const allBox = el('input', { type: 'checkbox', 'aria-label': 'Alle zichtbare wijnen selecteren' });
  allBox.addEventListener('change', () => { for (const w of visible()) { if (allBox.checked) selected.add(w.id); else selected.delete(w.id); } draw(); });
  const headRow = el('tr', {}, el('th', { class: 'ov-check' }, allBox), el('th', { class: 'ov-thumb', 'aria-label': 'Foto' }));
  for (const [key, label] of COLUMNS) {
    const th = el('th', { class: key === 'bottles' || key === 'confidence' ? 'num' : '', title: key === 'confidence' ? CONFIDENCE_TITLE : undefined });
    const b = el('button', { class: 'ov-sort', type: 'button', text: label, onClick: () => { state.dir = state.sort === key ? -state.dir : 1; state.sort = key; draw(); } });
    th.append(b);
    headRow.append(th);
  }
  headRow.append(el('th', { 'aria-label': 'Acties' }));
  const tbody = el('tbody');
  main.append(el('div', { class: 'table-wrap overview-table-wrap' }, el('table', { class: 'table overview-table' }, el('thead', {}, headRow), tbody)));

  function visible() {
    const q = state.q.trim().toLowerCase();
    const cmp = (COLUMNS.find(([k]) => k === state.sort) || COLUMNS[0])[2];
    return wines.filter((w) => {
      if (!state.showEmpty && !w.bottles_in_cellar) return false;
      if (state.type && w.type !== state.type) return false;
      if (state.toCheck && !w.needs_check) return false;
      if (!confidenceMatches(w, state.confidence)) return false;
      if (!q) return true;
      const hay = [w.name, w.producer, w.country, w.region, w.appellation, w.vintage, ...(w.grapes || [])].join(' ').toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    }).sort((a, b) => cmp(a, b) * state.dir);
  }

  function draw() {
    const list = visible();
    clear(tbody);
    for (const w of list) tbody.append(editing === w.id ? editRow(w) : viewRow(w));
    if (!list.length) tbody.append(el('tr', {}, el('td', { colspan: COLUMNS.length + 3, class: 'muted', text: 'Geen wijnen gevonden.' })));
    for (const th of headRow.querySelectorAll('.ov-sort')) {
      const key = COLUMNS.find(([, label]) => label === th.textContent.replace(/ [▲▼]$/, ''))?.[0];
      th.textContent = `${th.textContent.replace(/ [▲▼]$/, '')}${key === state.sort ? (state.dir > 0 ? ' ▲' : ' ▼') : ''}`;
    }
    const bottles = list.reduce((sum, w) => sum + (w.bottles_in_cellar || 0), 0);
    count.textContent = `${list.length} wijn${list.length === 1 ? '' : 'en'} · ${bottles} fles${bottles === 1 ? '' : 'sen'} in de kelder`;
    allBox.checked = list.length > 0 && list.every((w) => selected.has(w.id));
    updateBulk();
  }

  function updateBulk() { bulk.refresh(); }

  function viewRow(w) {
    const cb = el('input', { type: 'checkbox', 'aria-label': `${wineTitle(w)} selecteren` });
    cb.checked = selected.has(w.id);
    const tr = el('tr', { class: cb.checked ? 'selected' : '', dataset: { id: w.id } });
    cb.addEventListener('change', () => {
      if (cb.checked) selected.add(w.id); else selected.delete(w.id);
      tr.classList.toggle('selected', cb.checked);
      allBox.checked = visible().every((x) => selected.has(x.id));
      updateBulk();
    });
    tr.append(
      el('td', { class: 'ov-check' }, cb),
      el('td', { class: 'ov-thumb' }, w.label_image_url ? el('img', { src: photoUrl(w.label_image_url), alt: '', loading: 'lazy' }) : el('span', { text: TYPE_ICONS[w.type] || '🍇' })),
      el('td', { class: 'ov-name' }, el('a', { href: `#/wijn/${w.id}`, text: w.name }), w.needs_check ? el('span', { class: 'badge warn', title: 'Nog te controleren', text: '🔍' }) : null),
      el('td', { text: w.vintage || '—' }),
      el('td', { text: w.producer || '—' }),
      el('td', { text: typeLabel(w.type) }),
      el('td', { text: [w.region, w.country].filter(Boolean).join(', ') || '—' }),
      el('td', { class: 'ov-grapes', text: (w.grapes || []).join(', ') || '—' }),
      el('td', {}, drinkWindow(w), windowSourceShort(w) ? el('div', { class: 'small muted', text: windowSourceShort(w) }) : null),
      el('td', { class: 'num', text: String(w.bottles_in_cellar ?? 0) }),
      el('td', { class: 'muted small', text: fmtDate(w.created_at) }),
      el('td', { class: 'muted small', text: fmtDate(w.updated_at) }),
      confidenceCell(w),
      el('td', { class: 'ov-actions' }, el('button', { class: 'btn ghost sm', type: 'button', text: '✎', title: 'Deze rij bewerken', 'aria-label': `${wineTitle(w)} bewerken`, onClick: () => { editing = w.id; draw(); } })));
    return tr;
  }

  function editRow(w) {
    const inp = (value, attrs = {}) => el('input', { value: value ?? '', ...attrs });
    const F = {
      name: inp(w.name, { maxlength: 200, 'aria-label': 'Naam' }),
      vintage: inp(w.vintage, { type: 'number', min: 1800, max: 2100, 'aria-label': 'Jaargang', class: 'ov-num' }),
      producer: inp(w.producer, { maxlength: 200, 'aria-label': 'Wijnhuis' }),
      type: select(Object.entries(TYPE_LABELS), { value: w.type, 'aria-label': 'Type' }),
      region: inp(w.region, { maxlength: 150, placeholder: 'Streek', 'aria-label': 'Streek' }),
      country: inp(w.country, { maxlength: 100, placeholder: 'Land', 'aria-label': 'Land' }),
      grapes: inp((w.grapes || []).join(', '), { maxlength: 500, placeholder: 'komma-gescheiden', 'aria-label': 'Druiven' }),
      drink_from: inp(w.drink_from, { type: 'number', min: 1800, max: 2200, placeholder: 'van', 'aria-label': 'Drinken vanaf', class: 'ov-num' }),
      drink_until: inp(w.drink_until, { type: 'number', min: 1800, max: 2200, placeholder: 'tot', 'aria-label': 'Drinken tot', class: 'ov-num' }),
    };
    const numOrNull = (input) => (input.value === '' ? null : Number(input.value));
    async function save() {
      const fields = {
        name: F.name.value.trim(), vintage: numOrNull(F.vintage), producer: F.producer.value.trim() || null, type: F.type.value,
        region: F.region.value.trim() || null, country: F.country.value.trim() || null,
        grapes: F.grapes.value.split(',').map((s) => s.trim()).filter(Boolean),
        drink_from: numOrNull(F.drink_from), drink_until: numOrNull(F.drink_until),
      };
      if (!fields.name) { toast('Vul een naam in', 'error'); F.name.focus(); return; }
      saveBtn.disabled = true;
      try {
        const r = await saveWineFields(w.id, fields);
        replaceWine(r.wine);
        editing = null; draw();
        toast(`${wineTitle(r.wine)} opgeslagen`, 'ok');
      } catch (e) { toast(e.message, 'error'); saveBtn.disabled = false; }
    }
    const cancel = () => { editing = null; draw(); };
    const saveBtn = el('button', { class: 'btn gold sm', type: 'button', text: 'Opslaan', onClick: save });
    const tr = el('tr', { class: 'editing', dataset: { id: w.id } },
      el('td', { class: 'ov-check' }),
      el('td', { class: 'ov-thumb' }, w.label_image_url ? el('img', { src: photoUrl(w.label_image_url), alt: '' }) : null),
      el('td', {}, F.name), el('td', {}, F.vintage), el('td', {}, F.producer), el('td', {}, F.type),
      el('td', {}, el('div', { class: 'stack', style: { gap: '0.25rem' } }, F.region, F.country)),
      el('td', {}, F.grapes),
      el('td', {}, el('div', { class: 'row', style: { gap: '0.25rem', flexWrap: 'nowrap' } }, F.drink_from, F.drink_until)),
      el('td', { class: 'num', text: String(w.bottles_in_cellar ?? 0) }),
      el('td', { class: 'muted small', text: fmtDate(w.created_at) }),
      el('td', {}, el('a', { class: 'small', href: `#/wijn/${w.id}/bewerken`, text: 'Alle velden →' })),
      confidenceCell(w),
      el('td', { class: 'ov-actions' }, el('div', { class: 'row', style: { gap: '0.3rem', flexWrap: 'nowrap' } }, saveBtn, el('button', { class: 'btn ghost sm', type: 'button', text: 'Annuleren', onClick: cancel }))));
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save(); }
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
    });
    return tr;
  }

  function replaceWine(updated) {
    const i = wines.findIndex((w) => w.id === updated.id);
    if (i >= 0) wines[i] = { ...wines[i], ...updated };
  }

  draw();
  return { destroy() { main.classList.remove('wide'); } };
}
