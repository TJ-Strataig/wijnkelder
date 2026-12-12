// Bulk-invoer: fles voor fles (voorkant + achterkant) of veel foto's tegelijk, met drie werkwijzen:
//  • Snel (standaard): foto's → herkenning → alleen het aantal flessen aangeven → meteen in de kelder, met het label
//    "te controleren". Op de wijnpagina kijk je de gegevens later na en haal je het label weg.
//  • Per fles controleren: foto's → herkenning → per fles alle gegevens controleren en goedkeuren (alles in deze sessie).
//  • Later beoordelen: foto's + herkenning gaan naar de beoordelingswachtrij op de server; later (bijv. op de desktop)
//    loop je ze door. Bij deze twee komt niets in de kelder zonder expliciete goedkeuring per fles.
import { el, clear, field, input, select, checkbox, toast, confirmDialog, TYPE_LABELS, wineTitle, money, fmtDateTime, recognitionCorrections, shrinkImage } from '../util.js';
import { api, photoUrl } from '../api.js';
import { loadWines, invalidateWines } from '../data.js';
import { destinationForm, duplicateDialog } from './wine.js';
import { renderTabs } from '../tabs.js';
import { zoomable } from '../lightbox.js';
import { labelPhotoPicker, recognizeLabel, loadStoredPhoto } from '../photos.js';

const STATUS_LABEL = { wachten: 'In de wachtrij', herkennen: 'Herkennen…', uploaden: 'Opslaan in wachtrij…', snel: 'Herkend', toevoegen: 'Toevoegen…', controleren: 'Controleren', fout: 'Herkenning mislukt', goedgekeurd: 'Toegevoegd', overgeslagen: 'Overgeslagen', opgeslagen: 'In wachtrij voor later' };
const STATUS_CLASS = { wachten: '', herkennen: 'warn', uploaden: 'warn', snel: 'gold', toevoegen: 'warn', controleren: 'gold', fout: 'bad', goedgekeurd: 'ok', overgeslagen: '', opgeslagen: 'ok' };
const MODES = [
  ['snel', 'Snel: meteen in de kelder', 'Na de herkenning geef je alleen het aantal flessen aan. De wijn komt direct in de kelder met het label "te controleren"; de gegevens kijk je later na op de wijnpagina.'],
  ['controle', 'Per fles controleren', 'Je controleert per fles alle gegevens en keurt hem goed voordat hij in de kelder komt.'],
  ['later', 'Later beoordelen', 'Alles gaat naar de beoordelingswachtrij, zodat je het straks (bijv. op de desktop) rustig kunt doorlopen.'],
];
const MODE_KEY = 'wijnkelder.bulk-mode';
const Q_LABEL = { pending: 'Nog herkennen', recognized: 'Te beoordelen', failed: 'Herkenning mislukt', approved: 'Toegevoegd', skipped: 'Overgeslagen' };
const Q_CLASS = { pending: 'warn', recognized: 'gold', failed: 'bad', approved: 'ok', skipped: '' };
const MAX_BATCH_PHOTOS = 120; // 60 flessen met voor- en achterkant = het uurmaximum van de herkenning
const PARALLEL_RECOGNITIONS = 3;

// Gedeelde aankoopgegevens voor een partij: datum, winkel, locatie, cadeau — GEEN prijs (die verschilt per fles).
function batchForm() {
  const date = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const place = input({ placeholder: 'Bijv. Gall & Gall, Wijnkoperij De Gouden Ton', maxlength: 150 });
  const location = input({ placeholder: 'Bijv. Rek A, plank 2', maxlength: 120, list: 'locaties' });
  const gifted = checkbox('Dit zijn gekregen flessen (cadeau)');
  const giftedFrom = input({ placeholder: 'Van wie?', maxlength: 120 });
  const giftWrap = field('Gekregen van', giftedFrom); giftWrap.hidden = true;
  gifted.input.addEventListener('change', () => { giftWrap.hidden = !gifted.input.checked; });
  const node = el('div', { class: 'form-grid' }, field('Aankoop-/ontvangstdatum', date), field('Winkel / wijnhandel', place), field('Locatie in de kelder', location), el('div', { class: 'field' }, gifted.wrap), giftWrap);
  return {
    node,
    values: () => ({ purchase_date: date.value || null, purchase_place: place.value.trim() || null, location: location.value.trim() || null, gifted: gifted.input.checked, gifted_from: giftedFrom.value.trim() || null }),
    label: () => [place.value.trim(), date.value].filter(Boolean).join(' · ') || null,
  };
}

// Per fles: aantal en prijs (leeg = onbekend) prominent; datum/winkel/locatie inklapbaar.
function bottleFields(defaults = {}) {
  const qty = el('input', { type: 'number', min: 1, max: 500, value: defaults.quantity ?? 1, 'aria-label': 'Aantal', style: { width: '5rem' } });
  const price = el('input', { type: 'number', min: 0, step: '0.01', placeholder: 'onbekend', value: defaults.price ?? '', 'aria-label': 'Prijs per fles', style: { width: '7rem' } });
  const size = select([[750, '750 ml'], [375, '375 ml'], [500, '500 ml'], [1500, 'Magnum 1,5 l'], [3000, '3 l']], { value: defaults.size_ml ?? 750, style: { width: 'auto' } });
  const date = el('input', { type: 'date', value: defaults.purchase_date || '' });
  const place = input({ value: defaults.purchase_place || '', placeholder: 'Winkel', maxlength: 150 });
  const location = input({ value: defaults.location || '', placeholder: 'Locatie', maxlength: 120 });
  const gifted = checkbox('Gekregen', { checked: !!defaults.gifted });
  const quick = el('div', { class: 'row' }, el('label', { class: 'small row' }, 'Aantal', qty), el('label', { class: 'small row' }, 'Prijs p.st. €', price), size);
  const more = el('details', { class: 'small' }, el('summary', { text: 'Datum, winkel, locatie voor deze fles' }), el('div', { class: 'form-grid' }, field('Datum', date), field('Winkel', place), field('Locatie', location), el('div', { class: 'field' }, gifted.wrap)));
  return {
    node: el('div', { class: 'stack' }, quick, more),
    values: () => ({ quantity: Number(qty.value) || 1, price: price.value === '' ? null : Number(price.value), size_ml: Number(size.value), purchase_date: date.value || null, purchase_place: place.value.trim() || null, location: location.value.trim() || null, gifted: gifted.input.checked, gifted_from: defaults.gifted_from || null, currency: 'EUR' }),
  };
}

// Wijnvelden voor de controle.
function wineFields(w) {
  const F = {};
  const mk = (k, attrs = {}) => (F[k] = input({ value: w[k] ?? '', maxlength: 200, ...attrs }));
  mk('name', { placeholder: 'Naam *' }); mk('producer', { placeholder: 'Producent' });
  F.type = select(Object.entries(TYPE_LABELS), { value: w.type || 'rood' });
  F.vintage = el('input', { type: 'number', min: 1800, max: 2100, value: w.vintage ?? '', placeholder: 'Jaargang' });
  mk('country', { placeholder: 'Land' }); mk('region', { placeholder: 'Streek' }); mk('appellation', { placeholder: 'Appellatie' });
  F.grapes = input({ value: (w.grapes || []).join(', '), placeholder: 'Druiven (komma-gescheiden)', maxlength: 500 });
  const node = el('div', { class: 'form-grid' },
    el('div', { class: 'full' }, field('Naam *', F.name)), field('Producent', F.producer), field('Type', F.type), field('Jaargang', F.vintage),
    field('Land', F.country), field('Streek', F.region), field('Appellatie', F.appellation), el('div', { class: 'full' }, field('Druiven', F.grapes)));
  const extra = [['Drinkvenster', w.drink_from || w.drink_until ? `${w.drink_from || '?'} – ${w.drink_until || '?'}` : null], ['Bewaarwijn', w.aging_wine ? 'ja' : null], ['Lekker bij', (w.food_pairings || []).slice(0, 5).join(', ') || null], ['Prijsindicatie', w.estimated_price ? money(w.estimated_price) : null], ['Beschrijving', w.description]].filter(([, v]) => v);
  if (extra.length) node.append(el('details', { class: 'small full' }, el('summary', { text: 'Overige herkende gegevens (worden meegenomen)' }), el('dl', { class: 'kv' }, extra.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]))));
  return {
    node,
    values: () => ({ ...w, name: F.name.value.trim(), producer: F.producer.value.trim() || null, type: F.type.value, vintage: F.vintage.value ? Number(F.vintage.value) : null, country: F.country.value.trim() || null, region: F.region.value.trim() || null, appellation: F.appellation.value.trim() || null, grapes: F.grapes.value.split(',').map((s) => s.trim()).filter(Boolean) }),
  };
}

function findDuplicate(existing, w) {
  const n = (w.name || '').toLowerCase(), p = (w.producer || '').toLowerCase();
  return existing.find((x) => x.name.toLowerCase() === n && (x.producer || '').toLowerCase() === p && (x.vintage || null) === (w.vintage || null)) || null;
}

async function recognizeDataUrl(dataUrl, backDataUrl, corrections) {
  const r = await recognizeLabel(dataUrl, backDataUrl, corrections ? { corrections } : {});
  const wine = Object.fromEntries(Object.entries(r.wine).filter(([k, v]) => v !== null && v !== undefined && k !== 'confidence'));
  if (!wine.type) wine.type = 'rood';
  return { wine, confidence: r.wine.confidence };
}

export async function render(main, { query }) {
  let existing = [];
  try { existing = await loadWines(); } catch { /* niet kritisch */ }
  main.append(el('datalist', { id: 'locaties' }, [...new Set(existing.flatMap((w) => (w.locations || '').split(',')).filter(Boolean))].map((v) => el('option', { value: v }))));

  const queueCount = el('span', { class: 'badge gold', hidden: true, style: { marginLeft: '0.4rem' } });
  async function refreshCount() {
    try { const q = await api.get('/api/intake'); const n = q.counts.recognized + q.counts.pending + q.counts.failed; queueCount.textContent = String(n); queueCount.hidden = !n; } catch { /* stil */ }
  }
  refreshCount();
  return renderTabs(main, { path: '/toevoegen', query, param: 'bulkTab', tabs: [
    { key: 'upload', label: '📷 Foto\'s toevoegen', render: (body) => uploadView(body, existing, { refreshCount }) },
    { key: 'queue', label: ['🗂️ Beoordelen', queueCount], retain: false, render: (body) => queueView(body, existing, { refreshCount }) },
  ] });
}

// Veel foto's tegelijk: in de gekozen volgorde gekoppeld als voorkant + achterkant per fles (of alleen voorkanten).
// Vóór het toevoegen zie je per fles welke foto's bij elkaar horen en kun je dat corrigeren.
// photos: [{ id, blob, dataUrl, solo }]; solo = deze foto is een fles zonder achterkant.
export function groupPhotos(photos, frontsOnly = false) {
  const groups = [];
  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i], next = photos[i + 1];
    if (!frontsOnly && !photo.solo && next) { groups.push([photo, next]); i++; } else groups.push([photo]);
  }
  return groups;
}

function multiPhotoCard(onAdd) {
  let photos = [];
  let busy = false;
  const fileInput = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const chooseBtn = el('button', { class: 'btn secondary', type: 'button', text: '🖼️ Foto\'s kiezen', onClick: () => fileInput.click() });
  const frontsOnly = checkbox('Alleen voorkanten: elke foto is een aparte fles', { name: 'fronts-only' });
  const status = el('span', { class: 'muted small' });
  const grid = el('div', { class: 'multi-groups' });
  const clearBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Alles weghalen', hidden: true, onClick: () => { photos = []; draw(); } });
  const addBtn = el('button', { class: 'btn gold', type: 'button', hidden: true, onClick: () => {
    const groups = groupPhotos(photos, frontsOnly.input.checked);
    for (const [front, back] of groups) onAdd({ blob: front.blob, dataUrl: front.dataUrl }, back ? { blob: back.blob, dataUrl: back.dataUrl } : null, { silent: true });
    photos = []; draw();
    toast(`${groups.length} fles${groups.length === 1 ? '' : 'sen'} toegevoegd; de herkenning loopt`, 'ok');
  } });
  const card = el('div', { class: 'card' },
    el('strong', { text: 'Veel foto\'s tegelijk' }),
    el('p', { class: 'muted small', style: { marginTop: '0.2rem' }, text: 'Kies in één keer alle foto\'s uit je fotobibliotheek. Ze worden gekoppeld in de volgorde waarin je ze kiest: voorkant, achterkant, voorkant, achterkant… Hieronder zie je per fles welke foto\'s bij elkaar horen en kun je dat aanpassen.' }),
    el('div', { class: 'row' }, chooseBtn, frontsOnly.wrap),
    fileInput, grid,
    el('div', { class: 'row between', style: { marginTop: '0.6rem' } }, status, el('div', { class: 'row' }, clearBtn, addBtn)));

  fileInput.addEventListener('change', () => { const files = [...(fileInput.files || [])]; fileInput.value = ''; addFiles(files); });
  card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop-active'); });
  card.addEventListener('dragleave', () => card.classList.remove('drop-active'));
  card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('drop-active'); addFiles([...(e.dataTransfer?.files || [])]); });
  frontsOnly.input.addEventListener('change', draw);

  async function addFiles(files) {
    if (busy) return;
    let list = files.filter((f) => !f.type || f.type.startsWith('image/'));
    const room = MAX_BATCH_PHOTOS - photos.length;
    if (list.length > room) {
      toast(`Maximaal ${MAX_BATCH_PHOTOS} foto's per keer (${MAX_BATCH_PHOTOS / 2} flessen met voor- en achterkant). Voeg eerst deze toe en kies daarna de rest.`, 'error');
      list = list.slice(0, Math.max(0, room));
    }
    if (!list.length) return;
    busy = true; chooseBtn.disabled = true; addBtn.disabled = true;
    let failed = 0;
    try {
      for (const [i, file] of list.entries()) {
        status.textContent = `Foto's verwerken… ${i + 1}/${list.length}`;
        try { const photo = await shrinkImage(file); photos.push({ id: crypto.randomUUID(), blob: photo.blob, dataUrl: photo.dataUrl, solo: false }); }
        catch { failed++; }
      }
    } finally { busy = false; chooseBtn.disabled = false; addBtn.disabled = false; }
    if (failed) toast(`${failed} foto${failed === 1 ? '' : "'s"} kon${failed === 1 ? '' : 'den'} niet worden gelezen en ${failed === 1 ? 'is' : 'zijn'} overgeslagen.`, 'error');
    draw();
  }

  function remove(group) { photos = photos.filter((p) => !group.includes(p)); draw(); }
  function swap(group) { const i = photos.indexOf(group[0]); [photos[i], photos[i + 1]] = [photos[i + 1], photos[i]]; draw(); }

  function draw() {
    clear(grid);
    const only = frontsOnly.input.checked;
    const groups = groupPhotos(photos, only);
    groups.forEach((group, gi) => {
      const [front, back] = group;
      const last = photos.indexOf(group[group.length - 1]) === photos.length - 1;
      const thumbs = el('div', { class: `multi-thumbs${back ? ' two' : ''}`, 'data-zoom-group': '' },
        el('figure', {}, zoomable(el('img', { src: front.dataUrl, alt: `Fles ${gi + 1}, voorkant` })), el('figcaption', { text: 'Voor' })),
        back ? el('figure', {}, zoomable(el('img', { src: back.dataUrl, alt: `Fles ${gi + 1}, achterkant` })), el('figcaption', { text: 'Achter' })) : null);
      const actions = el('div', { class: 'multi-actions' });
      if (back) actions.append(
        el('button', { class: 'btn ghost sm', type: 'button', text: '⇄ Wissel', title: 'Voor- en achterkant omdraaien', onClick: () => swap(group) }),
        el('button', { class: 'btn ghost sm', type: 'button', text: 'Geen achterkant', title: 'De tweede foto is de voorkant van de volgende fles', onClick: () => { front.solo = true; draw(); } }));
      else if (!only && !last) actions.append(el('button', { class: 'btn ghost sm', type: 'button', text: 'Koppel aan volgende', title: 'De volgende foto is de achterkant van deze fles', onClick: () => { front.solo = false; draw(); } }));
      const removeBtn = el('button', { class: 'btn ghost sm', type: 'button', text: '✕', title: 'Deze fles weghalen', 'aria-label': `Fles ${gi + 1} weghalen`, onClick: () => remove(group) });
      grid.append(el('div', { class: 'multi-group' }, el('div', { class: 'row between' }, el('strong', { class: 'small', text: `Fles ${gi + 1}` }), removeBtn), thumbs, actions));
    });
    const n = groups.length;
    status.textContent = photos.length ? `${photos.length} foto${photos.length === 1 ? '' : "'s"} → ${n} fles${n === 1 ? '' : 'sen'}${n > 60 ? ' · let op: maximaal 60 herkenningen per uur' : ''}` : '';
    addBtn.textContent = `＋ ${n} fles${n === 1 ? '' : 'sen'} toevoegen`;
    addBtn.hidden = !n; clearBtn.hidden = !n;
  }

  return card;
}

// ---------------------------------------------------------------------------
function uploadView(body, existing, { refreshCount }) {
  body.append(el('p', { class: 'muted small', text: 'Fotografeer wijn na wijn: per wijn de voorkant en eventueel de achterkant, en tik op "Fles toevoegen". Of kies bij "Veel foto\'s tegelijk" in één keer alle foto\'s. De AI-sommelier herkent ze terwijl je verdergaat.' }));

  const batch = batchForm();
  let savedMode = 'snel';
  try { savedMode = MODES.some(([k]) => k === localStorage.getItem(MODE_KEY)) ? localStorage.getItem(MODE_KEY) : 'snel'; } catch { /* privé-modus */ }
  const modeRadios = MODES.map(([key]) => el('input', { type: 'radio', name: 'bulk-mode', value: key, checked: key === savedMode }));
  for (const r of modeRadios) { r.checked = r.value === savedMode; r.addEventListener('change', () => { try { localStorage.setItem(MODE_KEY, mode()); } catch { /* optioneel */ } }); }
  const mode = () => modeRadios.find((r) => r.checked)?.value || 'snel';
  const modeBox = el('fieldset', { class: 'bulk-modes', style: { marginTop: '0.4rem', padding: '0.6rem', background: 'var(--paper)', borderRadius: '10px', border: 0 } },
    el('legend', { class: 'small', text: 'Werkwijze' }),
    MODES.map(([key, label, help], i) => el('label', { class: 'check', style: { alignItems: 'flex-start' } }, modeRadios[i], el('span', {}, el('strong', { text: label }), el('span', { class: 'muted small', style: { display: 'block' }, text: help })))));
  body.append(el('div', { class: 'card' },
    el('strong', { text: 'Aankoopgegevens voor deze partij' }),
    el('p', { class: 'muted small', text: 'Datum, winkel en locatie gelden voor alle flessen van deze partij. Het aantal geef je per wijn aan; de prijs per fles vul je in bij "Per fles controleren" of later op de wijnpagina.' }),
    batch.node,
    modeBox));

  const addBtn = el('button', { class: 'btn gold', type: 'button', text: '＋ Fles toevoegen', disabled: true });
  const picker = labelPhotoPicker({ onChange: () => { addBtn.disabled = !picker.has('front'); } });
  addBtn.addEventListener('click', () => {
    const { front, back } = picker.current();
    if (!front) return toast('Maak eerst een foto van de voorkant', 'error');
    addBottle(front, back);
    picker.reset(); addBtn.disabled = true;
  });
  body.append(el('div', { class: 'card' },
    el('strong', { text: 'Volgende fles' }),
    el('p', { class: 'muted small', style: { marginTop: '0.2rem' }, text: 'Voorkant verplicht, achterkant optioneel (helpt de AI). Herhaal dit per fles; de herkenning loopt intussen door.' }),
    picker.node,
    el('div', { class: 'row', style: { marginTop: '0.6rem', justifyContent: 'flex-end' } }, addBtn)));
  body.append(multiPhotoCard((front, back, options) => addBottle(front, back, options)));

  const progressText = el('span', { class: 'muted small' });
  const startBtn = el('button', { class: 'btn gold sm', type: 'button', text: 'Herkenning starten', hidden: true });
  const addAllBtn = el('button', { class: 'btn gold sm', type: 'button', hidden: true, onClick: () => addAllQuick() });
  const toQueueBtn = el('a', { class: 'btn ghost sm', href: '#/toevoegen?tab=bulk&bulkTab=queue', text: 'Naar de beoordelingswachtrij →', hidden: true });
  body.append(el('div', { class: 'row between', style: { margin: '1rem 0 0.5rem' } }, progressText, el('div', { class: 'row' }, toQueueBtn, addAllBtn, startBtn)));
  const list = el('div', { class: 'stack' });
  body.append(list);

  const items = []; let running = false;
  startBtn.addEventListener('click', runQueue);

  function addBottle(front, back, { silent = false } = {}) {
    const itemMode = mode();
    const item = { id: crypto.randomUUID(), front, back: back || null, status: 'wachten', deferred: itemMode === 'later', quick: itemMode === 'snel', quantity: 1 };
    items.push(item);
    list.append(card(item));
    if (!silent) toast(`Fles toegevoegd${back ? ' (voor- en achterkant)' : ''}${item.deferred ? ' — gaat naar de wachtrij' : ''}`, 'ok');
    updateProgress(); runQueue();
  }

  // Foto's van een fles één keer uploaden (ook bij opnieuw proberen).
  async function uploadKeys(it) {
    if (!it.front.key) it.front.key = (await api.upload(it.front.blob)).key;
    if (it.back && !it.back.key) it.back.key = (await api.upload(it.back.blob)).key;
    return { label_image_key: it.front.key, back_image_key: it.back?.key || null };
  }

  // Herkenning met een paar tegelijk, zodat een grote partij sneller klaar is. Nieuwe flessen sluiten vanzelf aan.
  async function runQueue() {
    if (running) return; running = true; startBtn.hidden = true;
    let stop = false, limitToast = false;
    const next = () => (stop ? null : items.find((i) => i.status === 'wachten'));
    async function worker() {
      for (let it = next(); it; it = next()) {
        it.status = 'herkennen'; draw(it); updateProgress();
        try {
          let wine = null, confidence = null, err = null;
          try { ({ wine, confidence } = await recognizeDataUrl(it.front.dataUrl, it.back?.dataUrl)); }
          catch (e) { if (e.status === 429 || e.status === 401) throw e; err = e.message; }
          it.wine = wine; it.confidence = confidence; it.error = err;
          if (it.deferred) {
            it.status = 'uploaden'; draw(it);
            await api.post('/api/intake', { ...(await uploadKeys(it)), batch_label: batch.label(), bottle: { ...batch.values(), quantity: 1 }, wine, confidence });
            it.status = 'opgeslagen'; toQueueBtn.hidden = false; refreshCount();
          } else {
            it.duplicate = wine ? findDuplicate(existing, wine) : null;
            it.status = !wine ? 'fout' : it.quick && wine.name ? 'snel' : 'controleren';
          }
        } catch (e) {
          it.status = 'fout'; it.error = e.message;
          if (e.status === 429) {
            it.status = 'wachten'; it.error = null; stop = true; // blijft staan voor "Herkenning starten"
            if (!limitToast) { limitToast = true; toast('AI-limiet bereikt (60 per uur). De rest wacht; probeer later "Herkenning starten".', 'error'); }
          }
          if (e.status === 401) stop = true;
        }
        draw(it); updateProgress();
      }
    }
    try { await Promise.all(Array.from({ length: PARALLEL_RECOGNITIONS }, worker)); }
    finally { running = false; startBtn.hidden = !items.some((i) => i.status === 'wachten'); updateProgress(); }
  }

  function updateProgress() {
    const c = (s) => items.filter((i) => i.status === s).length;
    const parts = [];
    const busy = c('wachten') + c('herkennen') + c('uploaden');
    if (busy) parts.push(`${busy} bezig`);
    if (c('snel')) parts.push(`${c('snel')} klaar om toe te voegen`);
    if (c('toevoegen')) parts.push(`${c('toevoegen')} worden toegevoegd`);
    if (c('controleren')) parts.push(`${c('controleren')} te controleren`);
    if (c('opgeslagen')) parts.push(`${c('opgeslagen')} in wachtrij voor later`);
    if (c('goedgekeurd')) parts.push(`${c('goedgekeurd')} toegevoegd`);
    if (c('fout')) parts.push(`${c('fout')} mislukt`);
    if (c('overgeslagen')) parts.push(`${c('overgeslagen')} overgeslagen`);
    progressText.textContent = items.length ? `${items.length} fles${items.length === 1 ? '' : 'sen'} · ${parts.join(' · ')}` : '';
    addAllBtn.hidden = c('snel') < 2;
    addAllBtn.textContent = `✓ Alle ${c('snel')} herkende toevoegen`;
  }
  function draw(it) { const old = list.querySelector(`[data-id="${it.id}"]`); const fresh = card(it); old ? old.replaceWith(fresh) : list.append(fresh); }

  function card(it) {
    const c = el('div', { class: 'card bulk-item', dataset: { id: it.id } });
    const thumb = el('div', { class: `bulk-thumb${it.back ? ' two' : ''}`, 'data-zoom-group': '' }, zoomable(el('img', { src: it.front.dataUrl, alt: 'Voorkant' })), it.back ? zoomable(el('img', { src: it.back.dataUrl, alt: 'Achterkant' })) : null);
    const head = el('div', { class: 'row between' },
      el('div', { class: 'row' }, el('span', { class: `badge ${STATUS_CLASS[it.status]}`, text: STATUS_LABEL[it.status] }), it.confidence !== null && it.confidence !== undefined && it.status === 'controleren' ? el('span', { class: 'muted small', text: `zekerheid ${Math.round(it.confidence * 100)}%` }) : null),
      it.status === 'goedgekeurd' ? el('a', { class: 'small', href: `#/wijn/${it.savedId}`, text: 'Bekijken →' }) : null);
    const b = el('div', { class: 'grow' }, head);
    if (it.status === 'snel' || it.status === 'toevoegen') b.append(quickBlock(it));
    else if (it.status === 'controleren') b.append(reviewBlock(it));
    else if (it.status === 'opgeslagen') b.append(el('p', { class: 'small muted', text: it.wine ? `${wineTitle(it.wine)} — staat klaar in de beoordelingswachtrij.` : 'Herkenning mislukt; in de wachtrij kun je de gegevens handmatig invullen of de herkenning opnieuw proberen.' }));
    else if (it.status === 'fout') b.append(el('p', { class: 'small', text: it.error || 'Onbekende fout' }), el('div', { class: 'row' },
      el('button', { class: 'btn sm', type: 'button', text: 'Opnieuw proberen', onClick: () => { it.status = 'wachten'; it.error = null; draw(it); runQueue(); } }),
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Handmatig invullen', onClick: () => { it.wine = { name: '', type: 'rood' }; it.status = 'controleren'; draw(it); } }),
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', onClick: () => { it.status = 'overgeslagen'; draw(it); updateProgress(); } })));
    else if (it.status === 'goedgekeurd') b.append(el('p', { class: 'small', text: `${wineTitle(it.wine)} · ${it.bottle.quantity} fles${it.bottle.quantity === 1 ? '' : 'sen'}${it.bottle.price ? ` · ${money(it.bottle.price)} p.st.` : ''}${it.merged ? ' · bijgeboekt op de wijn die al in de kelder stond' : ''}${it.quick ? ' · te controleren' : ''}` }));
    else if (it.status === 'overgeslagen') b.append(el('button', { class: 'btn ghost sm', type: 'button', text: 'Toch beoordelen', onClick: () => { it.status = it.wine ? 'controleren' : 'wachten'; draw(it); runQueue(); } }));
    else b.append(el('p', { class: 'muted small', text: it.back ? 'Voor- en achterkant' : 'Voorkant' }));
    c.append(thumb, b);
    return c;
  }

  // Snelle invoer: alleen het aantal; daarna meteen in de kelder met het label "te controleren".
  function quickBlock(it) {
    const busy = it.status === 'toevoegen';
    const w = it.wine;
    const qty = el('input', { type: 'number', min: 1, max: 500, value: it.quantity, inputmode: 'numeric', 'aria-label': 'Aantal flessen', style: { width: '4.5rem', textAlign: 'center' }, disabled: busy });
    qty.addEventListener('input', () => { const n = Math.round(Number(qty.value)); if (n >= 1 && n <= 500) it.quantity = n; });
    const step = (d) => { it.quantity = Math.min(500, Math.max(1, (Math.round(Number(qty.value)) || 1) + d)); qty.value = it.quantity; };
    const wrap = el('div', { class: 'stack', style: { gap: '0.5rem' } },
      el('div', {}, el('strong', { text: wineTitle(w) }),
        el('div', { class: 'small muted', text: [TYPE_LABELS[w.type] || w.type, [w.appellation, w.region, w.country].filter(Boolean)[0], (w.grapes || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ') })));
    if (it.confidence !== null && it.confidence !== undefined && it.confidence < 0.6) wrap.append(el('div', { class: 'badge warn', text: 'De AI is niet zeker van deze herkenning; kijk hem straks goed na.' }));
    if (it.duplicate) wrap.append(el('div', { class: 'badge warn', text: `Lijkt al in de kelder te staan (${it.duplicate.bottles_in_cellar}×). Is het precies dezelfde wijn, dan worden de flessen daar bijgeboekt.` }));
    wrap.append(el('div', { class: 'row' },
      el('span', { class: 'small', text: 'Aantal flessen' }),
      el('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Eén fles minder', text: '−', disabled: busy, onClick: () => step(-1) }),
      qty,
      el('button', { class: 'btn ghost sm', type: 'button', 'aria-label': 'Eén fles meer', text: '+', disabled: busy, onClick: () => step(1) })));
    wrap.append(el('div', { class: 'row' },
      el('button', { class: 'btn gold', type: 'button', text: busy ? 'Toevoegen…' : '✓ Toevoegen', disabled: busy, onClick: () => addQuick(it) }),
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Nu alles controleren', disabled: busy, onClick: () => { it.quick = false; it.status = 'controleren'; draw(it); updateProgress(); } }),
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', disabled: busy, onClick: () => { it.status = 'overgeslagen'; draw(it); updateProgress(); } })));
    return wrap;
  }

  async function addQuick(it) {
    if (it.status !== 'snel') return;
    const n = Math.round(Number(it.quantity));
    if (!(n >= 1 && n <= 500)) { toast('Vul een aantal tussen 1 en 500 in', 'error'); return false; }
    it.status = 'toevoegen'; draw(it); updateProgress();
    const bottle = { ...batch.values(), quantity: n, size_ml: it.wine.volume_ml || 750, currency: 'EUR' };
    try {
      let keys = {}; try { keys = await uploadKeys(it); } catch { /* foto's optioneel */ }
      const create = (extra = {}) => api.post('/api/wines', { ...it.wine, ...keys, ai_confidence: it.confidence ?? undefined, quantity: n, bottle, needs_check: true, ...extra });
      let r;
      try { r = await create(); }
      catch (e) {
        if (e.status !== 409 || !e.data?.duplicate) throw e;
        r = await create({ merge_into: e.data.duplicate.id }); // de AI ziet dezelfde wijn: flessen bijboeken (en die wijn ook laten nakijken)
        it.merged = true;
      }
      it.savedId = r.wine.id; it.bottle = bottle; it.status = 'goedgekeurd';
      if (!it.merged) existing.push({ id: r.wine.id, name: it.wine.name, producer: it.wine.producer, vintage: it.wine.vintage, bottles_in_cellar: n });
      invalidateWines();
      return true;
    } catch (e) {
      it.status = 'snel'; toast(e.message, 'error');
      return false;
    } finally { draw(it); updateProgress(); }
  }

  async function addAllQuick() {
    addAllBtn.disabled = true;
    let added = 0;
    try {
      for (const it of items.filter((i) => i.status === 'snel')) {
        if (await addQuick(it)) added++;
        else break; // bij een fout (bijv. geen verbinding) niet de rest ook laten mislukken
      }
    } finally { addAllBtn.disabled = false; }
    if (added) toast(`${added} wijn${added === 1 ? '' : 'en'} toegevoegd, met het label "te controleren"`, 'ok');
  }

  function reviewBlock(it) {
    let busy = false;
    const setBusy = (value) => { busy = value; for (const button of wrap.querySelectorAll('button')) button.disabled = value; };
    const wf = wineFields(it.wine);
    const bf = bottleFields({ ...batch.values(), quantity: 1 });
    const wrap = el('div');
    if (it.duplicate) wrap.append(el('div', { class: 'badge warn', style: { marginBottom: '0.5rem' }, text: `Staat al in de kelder (${it.duplicate.bottles_in_cellar}×). Goedkeuren boekt flessen bij op die wijn.` }));
    const df = destinationForm({ compact: true });
    wrap.append(wf.node, el('div', { style: { padding: '0.6rem', margin: '0.4rem 0', background: 'var(--paper)', borderRadius: '10px' } }, bf.node, df.node));
    const approveBtn = el('button', { class: 'btn gold', type: 'button', text: '✓ Goedkeuren en toevoegen' });
    const retryBtn = el('button', { class: 'btn secondary sm', type: 'button', text: '✨ Opnieuw herkennen met correcties' });
    retryBtn.addEventListener('click', async () => {
      const current = wf.values();
      const corrections = recognitionCorrections(current, it.wine);
      if (!Object.keys(corrections).length) return toast('Pas eerst het herkende type of een ander gegeven aan', 'error');
      setBusy(true);
      try {
        const result = await recognizeDataUrl(it.front.dataUrl, it.back?.dataUrl, corrections);
        it.wine = { ...result.wine, ...corrections };
        it.confidence = result.confidence;
        it.duplicate = findDuplicate(existing, it.wine);
        draw(it);
      } catch (e) {
        toast(e.message, 'error');
        setBusy(false);
      }
    });
    approveBtn.addEventListener('click', async () => {
      if (busy) return;
      const w = wf.values(); if (!w.name) return toast('Vul een naam in', 'error');
      setBusy(true); approveBtn.textContent = 'Toevoegen…';
      it.wine = w; it.bottle = bf.values(); const consumed = df.values() || undefined;
      try {
        let keys = {}; try { keys = await uploadKeys(it); } catch { /* foto's optioneel */ }
        const create = (extra = {}) => api.post('/api/wines', { ...w, ...keys, ai_confidence: it.confidence ?? undefined, quantity: it.bottle.quantity, bottle: it.bottle, consumed, ...extra });
        let r;
        try { r = await create(); }
        catch (e) {
          if (e.status !== 409 || !e.data?.duplicate) throw e;
          const choice = await duplicateDialog(e.data.duplicate, { quantity: it.bottle.quantity });
          if (!choice) { setBusy(false); approveBtn.textContent = '✓ Goedkeuren en toevoegen'; return; }
          r = await create(choice === 'merge' ? { merge_into: e.data.duplicate.id } : { allow_duplicate: true });
        }
        it.savedId = r.wine.id; it.status = 'goedgekeurd';
        existing.push({ id: r.wine.id, name: w.name, producer: w.producer, vintage: w.vintage, bottles_in_cellar: it.bottle.quantity });
        invalidateWines(); toast(`${wineTitle(w)} toegevoegd`, 'ok');
      } catch (e) { toast(e.message, 'error'); setBusy(false); approveBtn.textContent = '✓ Goedkeuren en toevoegen'; return; }
      draw(it); updateProgress();
    });
    const deferBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Later beoordelen', title: 'Naar de beoordelingswachtrij', onClick: async () => {
      if (busy) return;
      setBusy(true);
      try {
        await api.post('/api/intake', { ...(await uploadKeys(it)), batch_label: batch.label(), bottle: bf.values(), wine: wf.values(), confidence: it.confidence });
        it.status = 'opgeslagen'; toQueueBtn.hidden = false; refreshCount(); draw(it); updateProgress();
      } catch (e) { toast(e.message, 'error'); setBusy(false); }
    } });
    wrap.append(el('div', { class: 'row' }, retryBtn, approveBtn, deferBtn, el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', onClick: () => { it.status = 'overgeslagen'; draw(it); updateProgress(); } })));
    return wrap;
  }

  body.append(el('p', { class: 'muted small', style: { marginTop: '1.5rem' }, text: 'Tip: fotografeer bij goed licht recht van voren. Herkenning kost ongeveer een cent (Claude Haiku / GPT-4o mini) tot enkele centen (Sonnet) per fles, met achterkant iets meer; maximaal 60 herkenningen per uur per persoon.' }));
}

// ---------------------------------------------------------------------------
async function queueView(body, existing, { refreshCount }) {
  body.append(el('p', { class: 'muted small', text: 'Alles wat via "Later beoordelen" is opgeslagen. Controleer per fles de gegevens, vul aantal en prijs in en keur goed. Alle leden van het huishouden zien dezelfde wachtrij.' }));
  const top = el('div', { class: 'row between', style: { marginBottom: '0.5rem' } });
  const list = el('div', { class: 'stack' });
  body.append(top, list);

  async function load() {
    clear(list); clear(top);
    const q = await api.get('/api/intake');
    const open = q.items.filter((i) => ['recognized', 'pending', 'failed'].includes(i.status));
    const done = q.items.filter((i) => ['approved', 'skipped'].includes(i.status));
    const todo = q.counts.pending + q.counts.failed;
    top.append(el('span', { class: 'muted small', text: `${open.length} te beoordelen · ${q.counts.approved} toegevoegd · ${q.counts.skipped} overgeslagen` }),
      el('div', { class: 'row' },
        todo ? el('button', { class: 'btn secondary sm', type: 'button', text: `Herkenning uitvoeren (${todo})`, onClick: (e) => recognizeQueued(open.filter((i) => i.status !== 'recognized'), e.currentTarget) }) : null,
        done.length ? el('button', { class: 'btn ghost sm', type: 'button', text: 'Afgehandelde opruimen', onClick: async () => { if (await confirmDialog('Opruimen', `${done.length} afgehandelde items uit de wachtrij verwijderen? Toegevoegde wijnen blijven gewoon in de kelder.`, { okLabel: 'Opruimen' })) { await api.post('/api/intake/cleanup'); load(); refreshCount(); } } }) : null));
    if (!q.items.length) return list.append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🗂️' }), el('p', { text: 'De beoordelingswachtrij is leeg. Zet bij "Foto\'s toevoegen" het vinkje "Later beoordelen" aan om hier items te verzamelen.' })));
    const groups = new Map();
    for (const it of [...open, ...done]) { const k = it.batch_label || 'Zonder partij'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); }
    for (const [label, items] of groups) {
      list.append(el('h2', {}, label, el('span', { class: 'muted small', style: { fontFamily: 'var(--font-sans)', fontWeight: 400 }, text: ` · ${items.length} fles${items.length === 1 ? '' : 'sen'} · ${items[0].created_by_name || ''} · ${fmtDateTime(items[items.length - 1].created_at)}` })));
      for (const it of items) list.append(queueCard(it));
    }
  }

  async function recognizeQueued(items, btn) {
    btn.disabled = true; btn.textContent = 'Herkennen…';
    for (const it of items) {
      try {
        if (!it.label_image_url) continue;
        const front = await loadStoredPhoto(it.label_image_url);
        const back = it.back_image_url ? await loadStoredPhoto(it.back_image_url) : null;
        const { wine, confidence } = await recognizeDataUrl(front.dataUrl, back?.dataUrl);
        await api.patch(`/api/intake/${it.id}`, { wine, confidence, status: 'recognized', error: null });
      } catch (e) {
        await api.patch(`/api/intake/${it.id}`, { status: 'failed', error: e.message }).catch(() => {});
        if (e.status === 429) { toast('AI-limiet bereikt; probeer het later opnieuw.', 'error'); break; }
      }
    }
    load(); refreshCount();
  }

  function queueCard(it) {
    const c = el('div', { class: 'card bulk-item' });
    const thumb = el('div', { class: `bulk-thumb${it.back_image_url ? ' two' : ''}`, 'data-zoom-group': '' });
    if (it.label_image_url) thumb.append(zoomable(el('img', { src: photoUrl(it.label_image_url), alt: 'Voorkant', loading: 'lazy' })));
    if (it.back_image_url) thumb.append(zoomable(el('img', { src: photoUrl(it.back_image_url), alt: 'Achterkant', loading: 'lazy' })));
    const head = el('div', { class: 'row between' },
      el('div', { class: 'row' }, el('span', { class: `badge ${Q_CLASS[it.status]}`, text: Q_LABEL[it.status] }), it.confidence !== null && it.confidence !== undefined && it.status === 'recognized' ? el('span', { class: 'muted small', text: `zekerheid ${Math.round(it.confidence * 100)}%` }) : null),
      it.status === 'approved' && it.approved_wine_id ? el('a', { class: 'small', href: `#/wijn/${it.approved_wine_id}`, text: 'Bekijken →' }) : null);
    const b = el('div', { class: 'grow' }, head);
    if (it.status === 'recognized') b.append(reviewBlock(it));
    else if (it.status === 'failed' || it.status === 'pending') b.append(el('p', { class: 'small muted', text: it.error ? `Herkenning mislukt: ${it.error}` : 'Nog niet herkend.' }), el('div', { class: 'row' },
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Handmatig invullen', onClick: async () => { await api.patch(`/api/intake/${it.id}`, { wine: it.wine || { name: '', type: 'rood' }, status: 'recognized' }); load(); } }),
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Verwijderen', onClick: async () => { await api.del(`/api/intake/${it.id}`); load(); refreshCount(); } })));
    else if (it.status === 'approved') b.append(el('p', { class: 'small', text: `${wineTitle(it.wine || {})} · ${it.bottle?.quantity || 1} fles${(it.bottle?.quantity || 1) === 1 ? '' : 'sen'}${it.bottle?.price ? ` · ${money(it.bottle.price)} p.st.` : ''}` }));
    else if (it.status === 'skipped') b.append(el('div', { class: 'row' }, el('span', { class: 'small muted', text: it.wine ? wineTitle(it.wine) : '' }), el('button', { class: 'btn ghost sm', type: 'button', text: 'Toch beoordelen', onClick: async () => { await api.patch(`/api/intake/${it.id}`, { status: 'recognized', wine: it.wine || { name: '', type: 'rood' } }); load(); refreshCount(); } })));
    c.append(thumb, b);
    return c;
  }

  function reviewBlock(it) {
    const wf = wineFields(it.wine || { name: '', type: 'rood' });
    const bf = bottleFields(it.bottle || { quantity: 1 });
    const wrap = el('div');
    const dup = it.wine ? findDuplicate(existing, it.wine) : null;
    if (dup) wrap.append(el('div', { class: 'badge warn', style: { marginBottom: '0.5rem' }, text: `Staat al in de kelder (${dup.bottles_in_cellar}×). Goedkeuren boekt flessen bij op die wijn.` }));
    const df = destinationForm({ compact: true });
    wrap.append(wf.node, el('div', { style: { padding: '0.6rem', margin: '0.4rem 0', background: 'var(--paper)', borderRadius: '10px' } }, bf.node, df.node));
    const approveBtn = el('button', { class: 'btn gold', type: 'button', text: '✓ Goedkeuren en toevoegen' });
    const retryBtn = el('button', { class: 'btn secondary sm', type: 'button', text: '✨ Opnieuw herkennen met correcties', onClick: async () => {
      const current = wf.values();
      const corrections = recognitionCorrections(current, it.wine || {});
      if (!Object.keys(corrections).length) return toast('Pas eerst het herkende type of een ander gegeven aan', 'error');
      retryBtn.disabled = true;
      try {
        if (!it.label_image_url) throw new Error('De etiketfoto ontbreekt; herken de wijn opnieuw met een foto.');
        const front = await loadStoredPhoto(it.label_image_url);
        const back = it.back_image_url ? await loadStoredPhoto(it.back_image_url) : null;
        const result = await recognizeDataUrl(front.dataUrl, back?.dataUrl, corrections);
        await api.patch(`/api/intake/${it.id}`, { wine: { ...result.wine, ...corrections }, confidence: result.confidence, status: 'recognized', error: null });
        toast('Wijn opnieuw herkend met je correcties', 'ok');
        await load(); refreshCount();
      } catch (e) { toast(e.message, 'error'); retryBtn.disabled = false; }
    } });
    approveBtn.addEventListener('click', async () => {
      const w = wf.values(); if (!w.name) return toast('Vul een naam in', 'error');
      approveBtn.disabled = true; approveBtn.textContent = 'Toevoegen…';
      try {
        const approveCall = (extra = {}) => api.post(`/api/intake/${it.id}/approve`, { wine: w, bottle: bf.values(), consumed: df.values() || undefined, ...extra });
        let r;
        try { r = await approveCall(); }
        catch (e) {
          if (e.status !== 409 || !e.data?.duplicate) throw e;
          const choice = await duplicateDialog(e.data.duplicate, { quantity: bf.values().quantity });
          if (!choice) { approveBtn.disabled = false; approveBtn.textContent = '✓ Goedkeuren en toevoegen'; return; }
          r = await approveCall(choice === 'merge' ? { existing_wine_id: e.data.duplicate.id } : { allow_duplicate: true });
        }
        existing.push({ id: r.wine_id, name: w.name, producer: w.producer, vintage: w.vintage, bottles_in_cellar: bf.values().quantity });
        invalidateWines(); toast(`${wineTitle(w)} toegevoegd`, 'ok'); load(); refreshCount();
      } catch (e) { toast(e.message, 'error'); approveBtn.disabled = false; approveBtn.textContent = '✓ Goedkeuren en toevoegen'; }
    });
    const saveBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Wijzigingen bewaren', title: 'Opslaan zonder goed te keuren', onClick: async () => { try { await api.patch(`/api/intake/${it.id}`, { wine: wf.values(), bottle: bf.values() }); toast('Bewaard', 'ok'); } catch (e) { toast(e.message, 'error'); } } });
    const skipBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', onClick: async () => { await api.patch(`/api/intake/${it.id}`, { status: 'skipped', wine: wf.values() }); load(); refreshCount(); } });
    const delBtn = el('button', { class: 'btn ghost sm', type: 'button', text: '🗑', title: 'Verwijderen uit wachtrij', onClick: async () => { if (await confirmDialog('Verwijderen', 'Dit item en de foto uit de wachtrij verwijderen?', { okLabel: 'Verwijderen', danger: true })) { await api.del(`/api/intake/${it.id}`); load(); refreshCount(); } } });
    wrap.append(el('div', { class: 'row' }, retryBtn, approveBtn, saveBtn, skipBtn, delBtn));
    return wrap;
  }
  await load();
}
