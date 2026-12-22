// Overzicht van de kelder met zoeken, filters en sorteren. Met "Selecteren" kies je tegels om ze in één keer te
// verwijderen of door de AI te laten controleren (dezelfde acties als in het Wijnoverzicht).
import { el, clear, select, checkbox, typeLabel, TYPE_LABELS, TYPE_ICONS, stars, drinkStatus, uniqSorted, debounce, toast } from '../util.js';
import { photoUrl } from '../api.js';
import { loadWines, invalidateWines } from '../data.js';
import { bulkActions, MAX_AI_BATCH } from '../bulkActions.js';
import { drinkNowGroups, drinkReason } from '../drinkNow.js';
import { bottleThumb } from '../thumb.js';
import { openBottle } from './wine.js';
import { CONFIDENCE_FILTERS, CONFIDENCE_TITLE, confidencePct, confidenceClass, confidenceMatches, compareConfidence } from '../confidence.js';

const FILTER_KEY = 'wijnkelder.filters';
const year = new Date().getFullYear();

function loadFilters() {
  try { return { ...defaultFilters(), ...JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}') }; } catch { return defaultFilters(); }
}
function defaultFilters() {
  return { q: '', types: [], country: '', region: '', grape: '', vintageMin: '', vintageMax: '', aging: '', status: '', gifted: false, favorite: false, toCheck: false, confidence: '', location: '', priceMin: '', priceMax: '', sort: 'recent', showEmpty: false };
}

export function applyFilters(wines, f) {
  const q = f.q.trim().toLowerCase();
  let list = wines.filter((w) => {
    if (!f.showEmpty && w.bottles_in_cellar === 0) return false;
    if (f.types.length && !f.types.includes(w.type)) return false;
    if (f.country && w.country !== f.country) return false;
    if (f.region && w.region !== f.region) return false;
    if (f.grape && !(w.grapes || []).some((g) => g.toLowerCase() === f.grape.toLowerCase())) return false;
    if (f.vintageMin && (!w.vintage || w.vintage < Number(f.vintageMin))) return false;
    if (f.vintageMax && (!w.vintage || w.vintage > Number(f.vintageMax))) return false;
    if (f.aging === 'ja' && !w.aging_wine) return false;
    if (f.aging === 'nee' && w.aging_wine) return false;
    if (f.status) { const s = drinkStatus(w, year); if (!s || s.key !== f.status) return false; }
    if (f.gifted && !w.any_gifted) return false;
    if (f.favorite && !w.favorite) return false;
    if (f.toCheck && !w.needs_check) return false;
    if (!confidenceMatches(w, f.confidence)) return false;
    if (f.location && !(w.locations || '').split(',').includes(f.location)) return false;
    const price = w.bottles_in_cellar ? (w.cellar_value || 0) / w.bottles_in_cellar : null;
    const refPrice = price || w.estimated_price;
    if (f.priceMin && (refPrice === null || refPrice < Number(f.priceMin))) return false;
    if (f.priceMax && (refPrice === null || refPrice > Number(f.priceMax))) return false;
    if (q) {
      const hay = [w.name, w.producer, w.country, w.region, w.appellation, w.vintage, ...(w.grapes || []), ...(w.food_pairings || []), w.description, w.notes, w.locations].join(' ').toLowerCase();
      if (!q.split(/\s+/).every((part) => hay.includes(part))) return false;
    }
    return true;
  });
  const cmp = {
    recent: (a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''),
    added: (a, b) => (b.created_at || '').localeCompare(a.created_at || ''),
    addedAsc: (a, b) => (a.created_at || '').localeCompare(b.created_at || ''),
    name: (a, b) => (a.name || '').localeCompare(b.name || '', 'nl'),
    producer: (a, b) => (a.producer || '').localeCompare(b.producer || '', 'nl'),
    vintage: (a, b) => (a.vintage || 0) - (b.vintage || 0),
    vintageDesc: (a, b) => (b.vintage || 0) - (a.vintage || 0),
    rating: (a, b) => (b.avg_rating || 0) - (a.avg_rating || 0),
    bottles: (a, b) => b.bottles_in_cellar - a.bottles_in_cellar,
    drink: (a, b) => (a.drink_until || 9999) - (b.drink_until || 9999),
    confidence: compareConfidence,
    price: (a, b) => ((b.cellar_value || 0) / (b.bottles_in_cellar || 1)) - ((a.cellar_value || 0) / (a.bottles_in_cellar || 1)),
  }[f.sort] || (() => 0);
  return list.sort(cmp);
}

// Selectievakje op een tegel of tijdlijnrij, te bedienen met tik/klik, spatie of Enter.
function selectMark(card, sel) {
  const mark = el('span', { class: 'select-mark', 'aria-hidden': 'true', text: sel.checked ? '✓' : '' });
  let checked = !!sel.checked;
  const toggle = () => {
    checked = !checked;
    card.setAttribute('aria-checked', String(checked));
    card.classList.toggle('selected', checked);
    mark.textContent = checked ? '✓' : '';
    sel.onToggle(checked);
  };
  card.addEventListener('click', toggle);
  card.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } });
  return mark;
}

// select: { checked, onToggle } maakt van de tegel een selectievakje in plaats van een link naar de wijnpagina.
export function wineCard(w, { select: sel } = {}) {
  const status = drinkStatus(w, year);
  const card = sel
    ? el('div', { class: `wine-card selectable${sel.checked ? ' selected' : ''}`, role: 'checkbox', 'aria-checked': String(!!sel.checked), tabindex: '0', dataset: { id: w.id } })
    : el('a', { class: 'wine-card', href: `#/wijn/${w.id}` });
  const thumb = el('div', { class: 'thumb' });
  if (w.label_image_url) thumb.append(el('img', { src: photoUrl(w.label_image_url), alt: '', loading: 'lazy' }));
  else thumb.append(el('span', { class: 'placeholder', text: TYPE_ICONS[w.type] || '🍇' }));
  thumb.append(el('span', { class: `type-stripe type-${w.type}` }));
  thumb.append(el('span', { class: 'count-badge', text: `${w.bottles_in_cellar} ×` }));
  if (w.favorite) thumb.append(el('span', { class: 'fav', text: '★' }));
  if (sel) {
    thumb.append(selectMark(card, sel));
  }
  card.append(thumb);
  const body = el('div', { class: 'body' });
  body.append(el('h3', { text: w.name + (w.vintage ? ` ${w.vintage}` : '') }));
  if (w.producer) body.append(el('div', { class: 'producer', text: w.producer }));
  body.append(el('div', { class: 'meta', text: [typeLabel(w.type), w.region || w.country, (w.grapes || []).slice(0, 2).join(', ')].filter(Boolean).join(' · ') }));
  const badges = el('div', { class: 'badges' });
  if (w.needs_check) badges.append(el('span', { class: 'badge warn', title: 'Snel toegevoegd op basis van AI-herkenning; gegevens nog nakijken', text: '🔍 Te controleren' }));
  const pct = confidencePct(w);
  if (pct !== null) badges.append(el('span', { class: `badge ${confidenceClass(pct)}`, title: CONFIDENCE_TITLE, 'aria-label': `AI-zekerheid ${pct}%`, text: `🤖 ${pct}%` }));
  if (status) badges.append(el('span', { class: `badge status ${status.cls}`, text: status.label }));
  if (w.aging_wine) badges.append(el('span', { class: 'badge gold', text: 'Bewaarwijn' }));
  if (w.avg_rating) badges.append(el('span', { class: 'badge', title: `${Math.round(w.avg_rating)}/100` }, el('span', { class: 'stars', text: stars(w.avg_rating) })));
  if (w.any_gifted) badges.append(el('span', { class: 'badge', text: '🎁 Gekregen' }));
  body.append(badges);
  card.append(body);
  return card;
}

// ---- tijdlijn: drinkvensters van alle wijnen op één jaaras ------------------------------------
const AXIS_BEFORE = 3; // jaren vóór dit jaar
const AXIS_MAX = 20; // zo ver vooruit loopt de as hooguit

/** Jaaras voor deze wijnen: { from, to } (inclusief), minstens tien jaar vooruit. */
export function timelineAxis(wines, now = year) {
  const last = Math.max(now + 10, ...wines.map((w) => w.drink_until || w.peak_until || 0));
  return { from: now - AXIS_BEFORE, to: Math.min(last, now + AXIS_MAX) };
}

/** Balk (percentages) voor een periode in hele jaren; null als begin én einde onbekend zijn. */
export function timelineSpan(from, until, axis) {
  if (!from && !until) return null;
  const span = axis.to - axis.from + 1;
  const pos = (y) => Math.min(span, Math.max(0, y - axis.from)) / span * 100;
  const left = Math.min(98, pos(from || axis.from));
  return { left, width: Math.max(2, pos((until || axis.to) + 1) - left) };
}

const place = ({ left, width }) => ({ left: `${left}%`, width: `${width}%` });
const nowLeft = (axis) => `${(year + 0.5 - axis.from) / (axis.to - axis.from + 1) * 100}%`;

function timelineHead(axis) {
  const head = el('div', { class: 'tl-axis', 'aria-hidden': 'true' });
  const scale = el('div', { class: 'tl-scale' }, el('span', { class: 'now', style: { left: nowLeft(axis) }, text: 'nu' }));
  for (let y = Math.ceil(axis.from / 5) * 5; y <= axis.to - 1; y += 5) {
    if (Math.abs(y - year) < 3) continue; // geen overlap met "nu"
    scale.append(el('span', { style: { left: `${(y + 0.5 - axis.from) / (axis.to - axis.from + 1) * 100}%` }, text: String(y) }));
  }
  head.append(scale);
  return head;
}

export function timelineRow(w, axis, { select: sel } = {}) {
  const status = drinkStatus(w, year);
  const row = sel
    ? el('div', { class: `wine-row selectable${sel.checked ? ' selected' : ''}`, role: 'checkbox', 'aria-checked': String(!!sel.checked), tabindex: '0', dataset: { id: w.id } })
    : el('a', { class: 'wine-row', href: `#/wijn/${w.id}` });
  const thumb = el('div', { class: 'thumb' });
  if (w.label_image_url) thumb.append(el('img', { src: photoUrl(w.label_image_url), alt: '', loading: 'lazy' }));
  else thumb.append(el('span', { class: 'placeholder', text: TYPE_ICONS[w.type] || '🍇' }), el('span', { class: `type-stripe type-${w.type}` }));
  if (sel) thumb.append(selectMark(row, sel));
  const drink = timelineSpan(w.drink_from || w.peak_from, w.drink_until || w.peak_until, axis);
  const peak = w.peak_from && w.peak_until ? timelineSpan(w.peak_from, w.peak_until, axis) : null;
  const period = [w.drink_from || w.peak_from || '?', w.drink_until || w.peak_until || '?'].join(' tot ');
  row.append(thumb, el('div', { class: 'tl-body' },
    el('div', { class: 'tl-line' }, el('h3', { text: w.name + (w.vintage ? ` ${w.vintage}` : '') }), el('span', { class: 'tl-count', text: `${w.bottles_in_cellar} ×` })),
    el('div', { class: 'tl-line small' }, el('span', { class: 'muted', text: w.producer || typeLabel(w.type) }), el('span', { class: `tl-status ${status?.cls || ''}`, text: status?.label || 'Geen drinkvenster' })),
    drink ? el('div', { class: 'tl-track', role: 'img', 'aria-label': `Drinken ${period}${peak ? `, op z'n best ${w.peak_from} tot ${w.peak_until}` : ''}` },
      el('span', { class: `tl-bar drink type-${w.type}`, style: place(drink) }),
      peak ? el('span', { class: `tl-bar type-${w.type}`, style: place(peak) }) : null,
      el('span', { class: 'tl-now', style: { left: nowLeft(axis) } })) : null));
  return row;
}

// Bovenaan het startscherm: drie flessen die voorgaan, met de reden en direct een knop om te openen.
function drinkNowSection(wines, reload) {
  const groups = drinkNowGroups(wines);
  if (!groups.length) return null;
  let at = 0;
  const list = el('div', { class: 'now-list' });
  const draw = () => {
    clear(list);
    for (const w of groups[at]) {
      const href = `#/wijn/${w.id}`;
      const name = w.name + (w.vintage ? ` ${w.vintage}` : '');
      const open = el('button', { class: 'btn sm', type: 'button', text: 'Openen', 'aria-label': `${name} openen`, onClick: async () => {
        open.disabled = true;
        try { await openBottle(w.id, reload); } catch (e) { toast(e.message, 'error'); } finally { open.disabled = false; }
      } });
      list.append(el('div', { class: 'now-item' },
        el('a', { href, 'aria-hidden': 'true', tabindex: '-1' }, bottleThumb(w)),
        el('div', { class: 'now-text' },
          el('a', { class: 'now-name', href, text: name }),
          el('div', { class: 'small muted', text: [w.producer, typeLabel(w.type), `${w.bottles_in_cellar} ×`].filter(Boolean).join(' · ') }),
          el('div', { class: 'small now-reason', text: drinkReason(w) })),
        open));
    }
  };
  draw();
  return el('section', { class: 'drink-now', 'aria-label': 'Nu opdrinken' },
    el('div', { class: 'row between' }, el('h2', { text: 'Nu opdrinken' }),
      groups.length > 1 ? el('button', { class: 'btn ghost sm', type: 'button', text: 'Andere flessen', onClick: () => { at = (at + 1) % groups.length; draw(); } }) : null),
    list);
}

const wholeEuros = (v) => new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(v);

export async function render(main) {
  const f = loadFilters();
  let wines = await loadWines();
  const inCellar = wines.filter((w) => w.bottles_in_cellar > 0);
  const totalBottles = inCellar.reduce((s, w) => s + w.bottles_in_cellar, 0);
  const bottlesOf = (type) => inCellar.filter((w) => w.type === type).reduce((s, w) => s + w.bottles_in_cellar, 0);
  const red = bottlesOf('rood');
  const white = bottlesOf('wit');
  const otherBottles = totalBottles - red - white;
  // Indicatieve waarde = alleen de AI-prijsindicatie per fles (niet de betaalde prijs); flessen zonder schatting apart.
  const estimated = inCellar.filter((w) => w.estimated_price !== null && w.estimated_price !== undefined);
  const aiValue = estimated.reduce((s, w) => s + w.estimated_price * w.bottles_in_cellar, 0);
  const withoutEstimate = totalBottles - estimated.reduce((s, w) => s + w.bottles_in_cellar, 0);

  const actions = el('div', { class: 'row cellar-actions' },
    el('a', { class: 'btn ghost', href: '#/overzicht', title: 'Alle wijnen in één tabel: bewerken, selecteren, verwijderen en AI-check', text: '📋 Overzicht' }),
    el('a', { class: 'btn secondary', href: '#/toevoegen?tab=friends', text: '📷 Bij vrienden gedronken' }),
    el('a', { class: 'btn gold', href: '#/toevoegen', text: '＋ Wijn toevoegen' }));
  // De weergaveknoppen staan in de kop, zodat de foto's hoger beginnen.
  const viewToggle = el('div', { class: 'view-toggle', role: 'group', 'aria-label': 'Weergave' });
  const head = el('div', { class: 'row between cellar-head' },
    el('div', {}, el('h1', { text: 'Kelder' }), el('div', { class: 'muted small', text: `${totalBottles} flessen, ${inCellar.length} wijnen` })),
    viewToggle, actions);
  main.append(head);

  // Drie kleine tegels; de uitgebreide waardes staan onder Inzichten → Waarde.
  if (totalBottles > 0) {
    const tile = (href, v, l, title) => el('a', { class: 'kpi', href, title }, el('div', { class: 'v', text: v }), el('div', { class: 'l', text: l }));
    main.append(el('div', { class: 'kpis mini', style: { margin: '0.8rem 0 1rem' } },
      tile('#/inzichten?tab=stats', `${red} / ${white}`, `${TYPE_ICONS.rood} rood / ${TYPE_ICONS.wit} wit${otherBottles ? ` · +${otherBottles} overig` : ''}`, 'Flessen rood en wit in de kelder'),
      tile('#/inzichten?tab=stats', String(totalBottles), `flessen · ${inCellar.length} wijnen`),
      tile('#/inzichten?tab=waarde', estimated.length ? wholeEuros(aiValue) : '—', withoutEstimate ? `indicatieve waarde (AI) · ${withoutEstimate} zonder` : 'indicatieve waarde (AI)', 'Som van de AI-prijsindicatie per fles; meer onder Inzichten → Waarde')));
  }

  const now = drinkNowSection(wines, async () => { invalidateWines(); clear(main); await render(main); });
  if (now) main.append(now);

  // Zoekbalk en filterknop
  const search = el('input', { type: 'search', placeholder: 'Zoek op naam, producent, druif, streek, gerecht…', value: f.q, 'aria-label': 'Zoeken' });
  const filterBtn = el('button', { class: 'btn ghost', type: 'button', text: 'Filter en sorteer' });
  const selectBtn = el('button', { class: 'btn ghost cellar-select-btn', type: 'button', text: '☑ Selecteren', 'aria-pressed': 'false', title: 'Wijnen selecteren om ze te verwijderen of door de AI te laten controleren' });
  const sortSel = select([
    ['recent', 'Laatst gewijzigd'], ['added', 'Toegevoegd: nieuwste eerst'], ['addedAsc', 'Toegevoegd: oudste eerst'],
    ['name', 'Naam A-Z'], ['producer', 'Producent A-Z'], ['vintage', 'Jaargang oud → jong'], ['vintageDesc', 'Jaargang jong → oud'],
    ['rating', 'Beoordeling'], ['bottles', 'Aantal flessen'], ['drink', 'Drinken vóór'], ['price', 'Prijs hoog → laag'], ['confidence', 'AI-zekerheid laag → hoog'],
  ], { value: f.sort, 'aria-label': 'Sorteren' });
  const viewKey = 'wijnkelder.cellar-view';
  const VIEWS = [['cards', 'Foto’s'], ['timeline', 'Tijdlijn'], ['list', 'Lijst']];
  let view = (() => { try { const saved = sessionStorage.getItem(viewKey); return VIEWS.some(([key]) => key === saved) ? saved : 'cards'; } catch { return 'cards'; } })();
  const viewBtns = VIEWS.map(([key, text]) => el('button', { class: 'btn ghost sm', type: 'button', text, 'aria-pressed': String(view === key), onClick: () => setView(key) }));
  viewToggle.append(...viewBtns);
  const toolbar = el('div', { class: 'toolbar cellar-toolbar' }, search, sortSel, filterBtn, selectBtn);
  main.append(toolbar);

  // Type-chips, met vooraan "Te controleren" zolang er snel toegevoegde wijnen zijn die nog nagekeken moeten worden
  const chips = el('div', { class: 'chips', style: { marginBottom: '0.8rem' } });
  const toCheckCount = wines.filter((w) => w.needs_check && (f.showEmpty || w.bottles_in_cellar > 0)).length;
  if (!toCheckCount) f.toCheck = false;
  else {
    const c = el('button', { class: `chip ${f.toCheck ? 'active' : ''}`, type: 'button', 'aria-pressed': String(!!f.toCheck), text: `🔍 Te controleren (${toCheckCount})` });
    c.addEventListener('click', () => { f.toCheck = !f.toCheck; c.classList.toggle('active', f.toCheck); c.setAttribute('aria-pressed', String(f.toCheck)); update(); });
    chips.append(c);
  }
  // Het drinkmoment als snelle chips, gekoppeld aan het filter "Drinkvenster".
  const statusChips = [['peak', 'Nu op z’n best'], ['soon', 'Snel drinken'], ['young', 'Te jong']].map(([key, label]) => {
    const c = el('button', { class: 'chip', type: 'button', text: label });
    c.addEventListener('click', () => { status.value = status.value === key ? '' : key; update(); });
    chips.append(c);
    return [key, c];
  });
  for (const [t, label] of Object.entries(TYPE_LABELS)) {
    if (!wines.some((w) => w.type === t)) continue;
    const c = el('button', { class: `chip ${f.types.includes(t) ? 'active' : ''}`, type: 'button', text: `${TYPE_ICONS[t]} ${label}` });
    c.addEventListener('click', () => {
      f.types = f.types.includes(t) ? f.types.filter((x) => x !== t) : [...f.types, t];
      c.classList.toggle('active');
      update();
    });
    chips.append(c);
  }
  main.append(chips);

  // Uitgebreide filters
  const filters = el('div', { class: 'filters', hidden: !(f.country || f.region || f.grape || f.vintageMin || f.vintageMax || f.aging || (f.status && !statusChips.some(([key]) => key === f.status)) || f.confidence || f.gifted || f.favorite || f.location || f.priceMin || f.priceMax) });
  const opt = (arr, label) => [['', label], ...arr.map((v) => [v, v])];
  const country = select(opt(uniqSorted(wines.map((w) => w.country)), 'Alle landen'), { value: f.country });
  const region = select(opt(uniqSorted(wines.map((w) => w.region)), 'Alle streken'), { value: f.region });
  const grape = select(opt(uniqSorted(wines.flatMap((w) => w.grapes || [])), 'Alle druiven'), { value: f.grape });
  const location = select(opt(uniqSorted(wines.flatMap((w) => (w.locations || '').split(',').filter(Boolean))), 'Alle locaties'), { value: f.location });
  const vMin = el('input', { type: 'number', placeholder: 'Jaargang vanaf', value: f.vintageMin, min: 1900, max: 2100 });
  const vMax = el('input', { type: 'number', placeholder: 'Jaargang tot', value: f.vintageMax, min: 1900, max: 2100 });
  const pMin = el('input', { type: 'number', placeholder: 'Prijs vanaf €', value: f.priceMin, min: 0 });
  const pMax = el('input', { type: 'number', placeholder: 'Prijs tot €', value: f.priceMax, min: 0 });
  const aging = select([['', 'Bewaarwijn: alles'], ['ja', 'Alleen bewaarwijnen'], ['nee', 'Geen bewaarwijnen']], { value: f.aging });
  const status = select([['', 'Drinkvenster: alles'], ['peak', 'Nu op z\'n best'], ['ok', 'Kan nu gedronken worden'], ['soon', 'Snel drinken'], ['young', 'Te jong'], ['past', 'Over hoogtepunt']], { value: f.status });
  const confidence = select(CONFIDENCE_FILTERS, { value: f.confidence, 'aria-label': 'AI-zekerheid', title: CONFIDENCE_TITLE });
  const gifted = checkbox('Alleen gekregen flessen', { checked: f.gifted });
  const fav = checkbox('Alleen favorieten', { checked: f.favorite });
  const showEmpty = checkbox('Ook wijnen zonder voorraad', { checked: f.showEmpty });
  const reset = el('button', { class: 'btn ghost sm', type: 'button', text: 'Filters wissen' });
  filters.append(country, region, grape, location, vMin, vMax, pMin, pMax, aging, status, confidence, gifted.wrap, fav.wrap, showEmpty.wrap, reset);
  main.append(filters);
  const syncFilters = () => {
    toolbar.classList.toggle('filters-open', !filters.hidden);
    filterBtn.setAttribute('aria-expanded', String(!filters.hidden));
  };
  filterBtn.addEventListener('click', () => { filters.hidden = !filters.hidden; syncFilters(); });
  syncFilters();

  // Selectiemodus: tik tegels aan; de actiebalk (verwijderen, AI-check met model en effort) is die van het Wijnoverzicht.
  const selected = new Set();
  let selecting = false;
  const bulk = bulkActions({
    selected, getWines: () => wines,
    onDeleted: (id) => { wines = wines.filter((w) => w.id !== id); },
    onUpdated: (updated) => { const i = wines.findIndex((w) => w.id === updated.id); if (i >= 0) wines[i] = { ...wines[i], ...updated }; },
    redraw: () => update(),
  });
  const allBox = checkbox('Alle zichtbare wijnen selecteren');
  const selectBar = el('div', { class: 'cellar-select-bar', hidden: true },
    allBox.wrap,
    el('span', { class: 'muted small', text: `Tik op een wijn om hem te selecteren. AI-check: maximaal ${MAX_AI_BATCH} per keer.` }),
    el('button', { class: 'btn ghost sm', type: 'button', text: 'Klaar', onClick: () => setSelecting(false) }));
  function setSelecting(on) {
    selecting = on;
    if (!on) selected.clear();
    selectBtn.setAttribute('aria-pressed', String(on));
    selectBar.hidden = !on;
    update();
  }
  selectBtn.addEventListener('click', () => setSelecting(!selecting));
  allBox.input.addEventListener('change', () => {
    for (const w of applyFilters(wines, f)) { if (allBox.input.checked) selected.add(w.id); else selected.delete(w.id); }
    update();
  });

  const summary = el('div', { class: 'muted small', style: { marginBottom: '0.6rem' } });
  const grid = el('div', { class: 'grid' });
  main.append(selectBar, bulk.bar, bulk.results, summary, grid);

  function readInputs() {
    f.q = search.value; f.sort = sortSel.value; f.country = country.value; f.region = region.value; f.grape = grape.value; f.location = location.value;
    f.vintageMin = vMin.value; f.vintageMax = vMax.value; f.priceMin = pMin.value; f.priceMax = pMax.value; f.aging = aging.value; f.status = status.value; f.confidence = confidence.value;
    f.gifted = gifted.input.checked; f.favorite = fav.input.checked; f.showEmpty = showEmpty.input.checked;
  }
  function update() {
    readInputs();
    sessionStorage.setItem(FILTER_KEY, JSON.stringify(f));
    const list = applyFilters(wines, f);
    clear(grid);
    grid.classList.toggle('cellar-list', view === 'list');
    grid.classList.toggle('cellar-timeline', view === 'timeline');
    VIEWS.forEach(([key], i) => viewBtns[i].setAttribute('aria-pressed', String(view === key)));
    for (const [key, c] of statusChips) { c.classList.toggle('active', f.status === key); c.setAttribute('aria-pressed', String(f.status === key)); }
    const bottles = list.reduce((s, w) => s + w.bottles_in_cellar, 0);
    summary.textContent = `${list.length} wijnen · ${bottles} flessen`;
    summary.hidden = list.length === inCellar.length && bottles === totalBottles; // staat dan al in de kop
    if (!list.length) {
      grid.append(el('div', { class: 'empty', style: { gridColumn: '1 / -1' } }, el('div', { class: 'big', text: '🍇' }), el('p', { text: wines.length ? 'Geen wijnen gevonden met deze filters.' : 'De kelder is nog leeg. Voeg je eerste wijn toe!' })));
      syncSelection(list);
      return;
    }
    const axis = view === 'timeline' ? timelineAxis(list) : null;
    if (axis) grid.append(timelineHead(axis));
    for (const w of list) {
      const options = selecting
        ? { select: { checked: selected.has(w.id), onToggle: (on) => { if (on) selected.add(w.id); else selected.delete(w.id); syncSelection(list); } } }
        : {};
      grid.append(axis ? timelineRow(w, axis, options) : wineCard(w, options));
    }
    syncSelection(list);
  }
  function syncSelection(list) {
    allBox.input.checked = list.length > 0 && list.every((w) => selected.has(w.id));
    bulk.refresh();
  }
  function setView(next) {
    view = next;
    if (view === 'timeline' && sortSel.value === 'recent') sortSel.value = 'drink'; // wat het eerst op moet bovenaan
    try { sessionStorage.setItem(viewKey, view); } catch { /* optioneel */ }
    update();
  }
  const debounced = debounce(update, 150);
  search.addEventListener('input', debounced);
  for (const c of [sortSel, country, region, grape, location, vMin, vMax, pMin, pMax, aging, status, confidence, gifted.input, fav.input, showEmpty.input]) c.addEventListener('change', update);
  reset.addEventListener('click', () => {
    Object.assign(f, defaultFilters());
    search.value = ''; sortSel.value = 'recent';
    for (const s of [country, region, grape, location, aging, status, confidence]) s.value = '';
    for (const i of [vMin, vMax, pMin, pMax]) i.value = '';
    gifted.input.checked = fav.input.checked = showEmpty.input.checked = false;
    chips.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    update();
  });
  update();
}
