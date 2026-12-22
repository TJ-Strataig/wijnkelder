// Importeren uit Excel of CSV, en daarna (optioneel) foto's van flessen laten koppelen aan de geïmporteerde wijnen.
//  1. Bestand kiezen → de browser leest het (xlsx/csv) → kopregel kiezen → de AI herkent de wijnen per 25 rijen.
//  2. Controleren: per rij aan/uit, wijnhuis, naam, jaargang, type, aantal en prijs aanpassen.
//  3. Importeren: via de gewone POST /api/wines met het label "te controleren". Staat de wijn al in de kelder,
//     dan worden de flessen daar bijgeboekt.
//  4. Foto's koppelen: kies foto's van flessen; de AI zoekt per foto de wijn uit de kelder zonder foto. Na jouw
//     bevestiging komt de foto bij die wijn.
import { el, clear, select, checkbox, toast, TYPE_LABELS, shrinkImage } from '../util.js';
import { api } from '../api.js';
import { invalidateWines } from '../data.js';
import { renderTabs } from '../tabs.js';
import { zoomable } from '../lightbox.js';
import { groupPhotos } from './bulk.js';
import { readSpreadsheet, guessHeaderRow, tableFrom } from '../spreadsheet.js';

export const ROWS_PER_REQUEST = 25; // gelijk aan MAX_IMPORT_ROWS op de server: één AI-actie per portie
export const MAX_ROWS = 1000;
const PARALLEL = 2;
const PARALLEL_PHOTOS = 3;
const MAX_PHOTOS = 120;
export const SURE = 0.8; // vanaf deze zekerheid gaat een fotokoppeling mee met "Alle zekere koppelingen opslaan"

const pct = (c) => (c === null || c === undefined ? '' : `${Math.round(c * 100)}%`);
const wineLabel = (w) => [w.producer, w.name, w.vintage || 'n.v.'].filter(Boolean).join(' · ');

export async function render(main, context) {
  main.append(el('p', { class: 'muted small', text: 'Heb je je kelder al in Excel bijgehouden? Importeer de lijst in één keer. De AI herkent de wijnen; jij controleert ze voordat ze in de kelder komen. Daarna kun je foto\'s van de flessen maken, dan koppelt de AI ze aan de juiste wijn.' }));
  return renderTabs(main, { path: '/toevoegen', query: context.query, param: 'importTab', tabs: [
    { key: 'file', label: '1. Excel-bestand', render: (body) => fileView(body) },
    { key: 'photos', label: '2. Foto\'s koppelen', render: (body) => photoView(body), retain: false },
  ] });
}

// ---- 1. Excel-bestand ------------------------------------------------------------------------

function fileView(body) {
  let sheets = [], table = null, items = [];
  const fileInput = el('input', { type: 'file', accept: '.xlsx,.xlsm,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv', hidden: true });
  const chooseBtn = el('button', { class: 'btn gold', type: 'button', text: '📄 Excel- of CSV-bestand kiezen', onClick: () => fileInput.click() });
  const fileStatus = el('p', { class: 'muted small' });
  const sheetSelect = el('select', { 'aria-label': 'Werkblad' });
  const headerSelect = el('select', { 'aria-label': 'Kopregel' });
  const sheetLabel = el('label', { class: 'small row' }, 'Werkblad', sheetSelect);
  const options = el('div', { class: 'row', hidden: true },
    sheetLabel,
    el('label', { class: 'small row' }, 'Kolomnamen staan in', headerSelect));
  const preview = el('div', { class: 'table-wrap' });
  const recognizeBtn = el('button', { class: 'btn gold', type: 'button', hidden: true, onClick: () => recognizeAll() });
  const progress = el('p', { class: 'muted small', role: 'status' });
  const pickCard = el('div', { class: 'card stack' },
    el('strong', { text: 'Excel-bestand kiezen' }),
    el('p', { class: 'muted small', text: 'Excel (.xlsx) of CSV. Eén wijn per regel, met bijvoorbeeld wijnhuis, naam, jaargang, aantal, prijs en plek in de kelder; de kolomnamen mogen anders heten. Een oud .xls-bestand sla je in Excel eerst op als .xlsx.' }),
    el('div', { class: 'row' }, chooseBtn), fileInput, fileStatus, options, preview,
    el('div', { class: 'row between' }, progress, recognizeBtn));
  const reviewCard = el('div', { class: 'card stack', hidden: true });
  body.append(pickCard, reviewCard);

  fileInput.addEventListener('change', () => { const f = fileInput.files?.[0]; fileInput.value = ''; if (f) load(f); });
  pickCard.addEventListener('dragover', (e) => { e.preventDefault(); pickCard.classList.add('drop-active'); });
  pickCard.addEventListener('dragleave', () => pickCard.classList.remove('drop-active'));
  pickCard.addEventListener('drop', (e) => { e.preventDefault(); pickCard.classList.remove('drop-active'); const f = e.dataTransfer?.files?.[0]; if (f) load(f); });
  sheetSelect.addEventListener('change', () => chooseSheet(Number(sheetSelect.value)));
  headerSelect.addEventListener('change', () => buildTable(Number(headerSelect.value)));

  async function load(file) {
    fileStatus.textContent = `${file.name} lezen…`;
    try {
      sheets = (await readSpreadsheet(file)).filter((s) => s.rows.some((r) => r.some((c) => c)));
      if (!sheets.length) throw new Error('Dit bestand is leeg.');
    } catch (e) {
      fileStatus.textContent = ''; options.hidden = true; clear(preview); recognizeBtn.hidden = true;
      toast(e.message || 'Dit bestand kan niet worden gelezen.', 'error');
      return;
    }
    fileStatus.textContent = file.name;
    clear(sheetSelect);
    sheets.forEach((s, i) => sheetSelect.append(el('option', { value: i, text: s.name })));
    sheetLabel.hidden = sheets.length < 2;
    options.hidden = false;
    items = []; reviewCard.hidden = true;
    chooseSheet(0);
  }

  function chooseSheet(i) {
    const rows = sheets[i].rows;
    clear(headerSelect);
    rows.slice(0, 15).forEach((r, ri) => headerSelect.append(el('option', { value: ri, text: `rij ${ri + 1}: ${r.filter(Boolean).slice(0, 4).join(', ').slice(0, 60) || '(leeg)'}` })));
    const guess = guessHeaderRow(rows);
    headerSelect.value = String(guess);
    buildTable(guess);
  }

  function buildTable(headerIndex) {
    table = tableFrom(sheets[Number(sheetSelect.value) || 0].rows, headerIndex);
    clear(preview);
    const head = el('tr', {}, table.columns.map((c) => el('th', { text: c })));
    const rows = table.rows.slice(0, 5).map((r) => el('tr', {}, r.cells.map((c) => el('td', { text: c }))));
    preview.append(el('table', { class: 'table small' }, el('thead', {}, head), el('tbody', {}, rows)));
    const n = Math.min(table.rows.length, MAX_ROWS);
    const actions = Math.ceil(n / ROWS_PER_REQUEST);
    progress.textContent = `${table.rows.length} regel${table.rows.length === 1 ? '' : 's'} gevonden${table.rows.length > MAX_ROWS ? ` (de eerste ${MAX_ROWS} worden gebruikt)` : ''}. Herkennen kost ${actions} AI-actie${actions === 1 ? '' : 's'}.`;
    recognizeBtn.textContent = `✨ ${n} regel${n === 1 ? '' : 's'} herkennen`;
    recognizeBtn.hidden = !n; recognizeBtn.disabled = false;
  }

  async function recognizeAll() {
    if (!table?.rows.length) return;
    const rows = table.rows.slice(0, MAX_ROWS);
    const batches = [];
    for (let i = 0; i < rows.length; i += ROWS_PER_REQUEST) batches.push(rows.slice(i, i + ROWS_PER_REQUEST));
    recognizeBtn.disabled = true; chooseBtn.disabled = true;
    const results = new Map();
    let done = 0, failed = 0, stop = null;
    const sheet = sheets[Number(sheetSelect.value) || 0]?.name;
    progress.textContent = `Herkennen… 0/${rows.length}`;
    let next = 0;
    async function worker() {
      while (next < batches.length && !stop) {
        const batch = batches[next++];
        try {
          const r = await api.post('/api/import/recognize', { sheet, columns: table.columns, rows: batch });
          for (const x of r.rows || []) results.set(x.row, x);
        } catch (e) {
          failed += batch.length;
          for (const x of batch) results.set(x.row, { row: x.row, skip: true, failed: true, skip_reason: `Herkenning mislukt: ${e.message}` });
          if (e.status === 429 || e.status === 503 || e.status === 0) stop = e; // limiet, geen AI of geen verbinding: niet doorgaan
        }
        done += batch.length;
        progress.textContent = `Herkennen… ${Math.min(done, rows.length)}/${rows.length}`;
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(PARALLEL, batches.length) }, worker));
    } finally { recognizeBtn.disabled = false; chooseBtn.disabled = false; }
    items = rows.map((r) => {
      const x = results.get(r.row) || { row: r.row, skip: true, failed: true, skip_reason: stop ? `Niet herkend: ${stop.message}` : 'Niet herkend' };
      return { ...x, source: r, include: !x.skip && x.quantity !== 0, quantity: x.quantity ?? 1, status: x.failed ? 'mislukt' : 'klaar' };
    });
    const wines = items.filter((i) => !i.skip).length;
    progress.textContent = `${wines} wijn${wines === 1 ? '' : 'en'} herkend in ${rows.length} regels${failed ? `; ${failed} regels mislukt` : ''}.`;
    if (stop) toast(stop.message, 'error');
    recognizeBtn.hidden = !failed; // opnieuw herkennen kost AI-acties; mislukte regels kun je hieronder opnieuw proberen
    drawReview();
  }

  async function retryFailed() {
    const failedRows = items.filter((i) => i.failed).map((i) => i.source);
    if (!failedRows.length) return;
    const sheet = sheets[Number(sheetSelect.value) || 0]?.name;
    for (let i = 0; i < failedRows.length; i += ROWS_PER_REQUEST) {
      const batch = failedRows.slice(i, i + ROWS_PER_REQUEST);
      try {
        const r = await api.post('/api/import/recognize', { sheet, columns: table.columns, rows: batch });
        for (const x of r.rows || []) {
          const idx = items.findIndex((it) => it.row === x.row);
          if (idx >= 0) items[idx] = { ...x, source: items[idx].source, include: !x.skip && x.quantity !== 0, quantity: x.quantity ?? 1, status: 'klaar' };
        }
      } catch (e) { toast(e.message, 'error'); break; }
    }
    drawReview();
  }

  function drawReview() {
    clear(reviewCard);
    reviewCard.hidden = !items.length;
    if (!items.length) return;
    const selectable = items.filter((i) => !i.skip && i.status !== 'geimporteerd');
    const count = () => items.filter((i) => i.include && !i.skip && i.status !== 'geimporteerd').length;
    const importBtn = el('button', { class: 'btn gold', type: 'button', onClick: () => importAll() });
    const updateBtn = () => { const n = count(); importBtn.textContent = `📥 ${n} wijn${n === 1 ? '' : 'en'} importeren`; importBtn.disabled = !n; };
    const all = checkbox('Alles aan/uit', { checked: selectable.length > 0 && selectable.every((i) => i.include) });
    all.input.addEventListener('change', () => { for (const i of selectable) i.include = all.input.checked; drawReview(); });
    const failedCount = items.filter((i) => i.failed).length;
    reviewCard.append(
      el('div', { class: 'row between' }, el('strong', { text: 'Controleren' }), all.wrap),
      el('p', { class: 'muted small', text: 'Pas aan wat niet klopt en haal het vinkje weg bij regels die je niet wilt importeren. Aantal, prijs en jaargang komen alleen uit je bestand; drinkvenster en herkomst vult de AI aan. Alle wijnen krijgen het label 🔍 Te controleren. Staat een wijn al in de kelder, dan worden de flessen daar bijgeboekt.' }));
    if (failedCount) reviewCard.append(el('div', { class: 'row' }, el('span', { class: 'badge bad', text: `${failedCount} regels niet herkend` }), el('button', { class: 'btn ghost sm', type: 'button', text: 'Opnieuw proberen', onClick: () => retryFailed() })));

    const tbody = el('tbody');
    for (const it of items) tbody.append(rowNode(it, updateBtn));
    reviewCard.append(el('div', { class: 'table-wrap' }, el('table', { class: 'table import-table' },
      el('thead', {}, el('tr', {}, ['', 'Rij', 'Wijnhuis', 'Wijn', 'Jaar', 'Type', 'Aantal', 'Prijs €', ''].map((h) => el('th', { text: h })))), tbody)));
    const done = items.filter((i) => i.status === 'geimporteerd').length;
    reviewCard.append(el('div', { class: 'row between' },
      el('span', { class: 'muted small', text: done ? `${done} geïmporteerd.` : '' }),
      el('div', { class: 'row' },
        done ? el('a', { class: 'btn ghost sm', href: '#/toevoegen?tab=import&importTab=photos', text: 'Foto\'s koppelen →' }) : null,
        importBtn)));
    updateBtn();
  }

  function rowNode(it, updateBtn) {
    const locked = it.skip || it.status === 'geimporteerd' || it.status === 'bezig';
    const inc = el('input', { type: 'checkbox', checked: it.include && !it.skip, disabled: locked, 'aria-label': `Regel ${it.row} importeren` });
    inc.addEventListener('change', () => { it.include = inc.checked; updateBtn(); });
    if (it.skip) {
      return el('tr', { class: 'muted' }, el('td', {}, inc), el('td', { text: it.row }),
        el('td', { colspan: 6, text: `${it.source.cells.filter(Boolean).join(' · ').slice(0, 120)}` }),
        el('td', {}, el('span', { class: `badge ${it.failed ? 'bad' : ''}`, text: it.skip_reason || 'Overgeslagen' })));
    }
    const text = (key, attrs = {}) => {
      const node = el('input', { value: it[key] ?? '', disabled: locked, ...attrs });
      node.addEventListener('input', () => {
        const v = node.value.trim();
        it[key] = attrs.type === 'number' ? (v === '' ? null : Number(v)) : v || null;
      });
      return node;
    };
    const type = select(Object.entries(TYPE_LABELS), { value: it.type || 'rood', disabled: locked });
    type.value = it.type || 'rood';
    type.addEventListener('change', () => { it.type = type.value; });
    const info = [it.country, it.region, it.appellation, (it.grapes || []).join(', '), it.location ? `📍 ${it.location}` : null, it.purchase_place, it.notes].filter(Boolean).join(' · ');
    const status = it.status === 'geimporteerd' ? el('span', { class: 'badge ok', text: it.merged ? 'Bijgeboekt' : 'Geïmporteerd' })
      : it.status === 'bezig' ? el('span', { class: 'badge warn', text: 'Bezig…' })
      : it.status === 'fout' ? el('span', { class: 'badge bad', text: it.error || 'Mislukt' })
      : it.confidence !== null && it.confidence !== undefined ? el('span', { class: `badge ${it.confidence < 0.5 ? 'bad' : it.confidence < 0.7 ? 'warn' : ''}`, title: 'Hoe zeker de AI is welke wijn het is', text: `🤖 ${pct(it.confidence)}` }) : null;
    return el('tr', {},
      el('td', {}, inc),
      el('td', { text: it.row }),
      el('td', {}, text('producer', { maxlength: 200, 'aria-label': 'Wijnhuis' })),
      el('td', {}, text('name', { maxlength: 200, 'aria-label': 'Wijn' }), info ? el('div', { class: 'muted small', text: info }) : null),
      el('td', {}, text('vintage', { type: 'number', min: 1800, max: 2100, style: { width: '5.5rem' }, 'aria-label': 'Jaargang' })),
      el('td', {}, type),
      el('td', {}, text('quantity', { type: 'number', min: 0, max: 500, style: { width: '4.5rem' }, 'aria-label': 'Aantal' })),
      el('td', {}, text('price', { type: 'number', min: 0, step: '0.01', placeholder: '?', style: { width: '6rem' }, 'aria-label': 'Prijs per fles' })),
      el('td', {}, status));
  }

  async function importAll() {
    const todo = items.filter((i) => i.include && !i.skip && i.status !== 'geimporteerd');
    let ok = 0;
    for (const it of todo) {
      if (!it.name) { it.status = 'fout'; it.error = 'Naam ontbreekt'; continue; }
      const qty = Math.round(Number(it.quantity ?? 1));
      if (!(qty >= 0 && qty <= 500)) { it.status = 'fout'; it.error = 'Aantal 0-500'; continue; }
      it.status = 'bezig'; drawReview();
      const wine = {
        name: it.name, producer: it.producer, vintage: it.vintage || null, type: it.type || 'rood', country: it.country, region: it.region,
        appellation: it.appellation, grapes: it.grapes || [], alcohol: it.alcohol, volume_ml: it.volume_ml || 750, aging_wine: !!it.aging_wine,
        drink_from: it.drink_from, drink_until: it.drink_until, window_ai: it.window_ai ?? null, notes: it.notes,
      };
      const bottle = { price: it.price ?? null, size_ml: it.volume_ml || 750, currency: 'EUR', purchase_date: it.purchase_date, purchase_place: it.purchase_place, location: it.location };
      const create = (extra = {}) => api.post('/api/wines', { ...wine, ai_confidence: it.confidence ?? undefined, quantity: qty, bottle, needs_check: true, ...extra });
      try {
        let r;
        try { r = await create(); } catch (e) {
          if (e.status !== 409 || !e.data?.duplicate) throw e;
          r = await create({ merge_into: e.data.duplicate.id }); it.merged = true;
        }
        it.savedId = r.wine?.id; it.status = 'geimporteerd'; ok++;
      } catch (e) {
        it.status = 'fout'; it.error = e.message;
        if (e.status === 0 || e.status === 401) { toast(e.message, 'error'); break; }
      }
    }
    for (const it of todo) if (it.status === 'bezig') it.status = 'klaar';
    if (ok) { invalidateWines(); toast(`${ok} wijn${ok === 1 ? '' : 'en'} geïmporteerd`, 'ok'); }
    drawReview();
  }
}

// ---- 2. Foto's koppelen ----------------------------------------------------------------------

async function photoView(body) {
  const candidates = (await api.get('/api/import/photo-candidates')).wines || [];
  const items = [];
  const linked = new Set();
  const fileInput = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const chooseBtn = el('button', { class: 'btn gold', type: 'button', text: '📷 Foto\'s maken of kiezen', onClick: () => fileInput.click() });
  const pairs = checkbox('Voor- en achterkant om en om (foto 1 = voorkant, foto 2 = achterkant van dezelfde fles, …)');
  const info = el('p', { class: 'muted small' });
  const saveAllBtn = el('button', { class: 'btn gold sm', type: 'button', hidden: true, onClick: () => saveAllSure() });
  const progress = el('span', { class: 'muted small', role: 'status' });
  const list = el('div', { class: 'stack' });
  const card = el('div', { class: 'card stack' },
    el('strong', { text: 'Foto\'s koppelen aan wijnen zonder foto' }),
    el('p', { class: 'muted small', text: 'Niet verplicht. Maak een foto van het etiket van een fles (of kies er meerdere uit je fotobibliotheek). De AI leest het etiket en zoekt de wijn in je kelder die nog geen foto heeft. Jij bevestigt de koppeling. Elke foto is één AI-actie.' }),
    info,
    el('div', { class: 'row' }, chooseBtn, pairs.wrap), fileInput);
  body.append(card, el('div', { class: 'row between', style: { margin: '0.8rem 0 0.4rem' } }, progress, saveAllBtn), list);
  drawInfo();

  fileInput.addEventListener('change', () => { const files = [...(fileInput.files || [])]; fileInput.value = ''; addFiles(files); });
  card.addEventListener('dragover', (e) => { e.preventDefault(); card.classList.add('drop-active'); });
  card.addEventListener('dragleave', () => card.classList.remove('drop-active'));
  card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('drop-active'); addFiles([...(e.dataTransfer?.files || [])]); });

  function drawInfo() {
    const open = candidates.length - linked.size;
    info.textContent = open > 0
      ? `${open} wijn${open === 1 ? '' : 'en'} in de kelder ${open === 1 ? 'heeft' : 'hebben'} nog geen foto.`
      : 'Alle wijnen in de kelder hebben al een foto.';
    chooseBtn.disabled = open <= 0;
  }

  async function addFiles(files) {
    let images = files.filter((f) => !f.type || f.type.startsWith('image/'));
    if (images.length > MAX_PHOTOS) { toast(`Maximaal ${MAX_PHOTOS} foto's per keer.`, 'error'); images = images.slice(0, MAX_PHOTOS); }
    if (!images.length) return;
    const photos = [];
    for (const [i, f] of images.entries()) {
      progress.textContent = `Foto's verwerken… ${i + 1}/${images.length}`;
      try { const p = await shrinkImage(f); photos.push({ id: crypto.randomUUID(), ...p, solo: false }); } catch { /* onleesbaar: overslaan */ }
    }
    if (photos.length < images.length) toast(`${images.length - photos.length} foto('s) konden niet worden gelezen.`, 'error');
    for (const [front, back] of groupPhotos(photos, !pairs.input.checked)) {
      const it = { id: crypto.randomUUID(), front, back: back || null, status: 'wachten', choice: '' };
      items.push(it);
      it.node = el('div', { class: 'card import-photo' });
      list.append(it.node);
      draw(it);
    }
    run();
  }

  let running = 0;
  function run() {
    while (running < PARALLEL_PHOTOS) {
      const it = items.find((i) => i.status === 'wachten');
      if (!it) break;
      running++;
      it.status = 'zoeken'; draw(it);
      match(it).finally(() => { running--; run(); updateProgress(); });
    }
    updateProgress();
  }

  async function match(it) {
    try {
      const r = await api.post('/api/import/match-photo', { image: it.front.dataUrl, ...(it.back ? { back_image: it.back.dataUrl } : {}) });
      it.match = r.match; it.confidence = r.confidence; it.read = r.read; it.reason = r.reason;
      it.choice = r.match && !linked.has(r.match.id) ? r.match.id : '';
      it.status = 'gevonden';
    } catch (e) {
      it.status = 'fout'; it.error = e.message;
      if (e.status === 429) for (const other of items) if (other.status === 'wachten') { other.status = 'fout'; other.error = e.message; draw(other); }
    }
    draw(it);
  }

  function draw(it) {
    const n = it.node; clear(n);
    const thumbs = el('div', { class: `multi-thumbs${it.back ? ' two' : ''}`, 'data-zoom-group': '' },
      el('figure', {}, zoomable(el('img', { src: it.front.dataUrl, alt: 'Voorkant' }))),
      it.back ? el('figure', {}, zoomable(el('img', { src: it.back.dataUrl, alt: 'Achterkant' }))) : null);
    const side = el('div', { class: 'stack', style: { flex: '1 1 16rem' } });
    n.append(el('div', { class: 'row', style: { alignItems: 'flex-start' } }, thumbs, side));
    if (it.status === 'wachten' || it.status === 'zoeken') { side.append(el('span', { class: 'badge warn', text: it.status === 'zoeken' ? 'Etiket lezen en zoeken…' : 'In de wachtrij' })); return; }
    if (it.status === 'gekoppeld') { side.append(el('span', { class: 'badge ok', text: `Gekoppeld aan ${it.linkedLabel}` })); return; }
    if (it.status === 'overgeslagen') { side.append(el('span', { class: 'badge', text: 'Overgeslagen' })); return; }
    if (it.status === 'fout') {
      side.append(el('span', { class: 'badge bad', text: it.error || 'Mislukt' }),
        el('div', { class: 'row' }, el('button', { class: 'btn ghost sm', type: 'button', text: 'Opnieuw', onClick: () => { it.status = 'wachten'; draw(it); run(); } })));
      return;
    }
    const read = it.read ? [it.read.producer, it.read.name, it.read.vintage].filter(Boolean).join(' · ') : '';
    if (read) side.append(el('div', { class: 'small', text: `Op het etiket: ${read}` }));
    side.append(it.match
      ? el('div', {}, el('span', { class: `badge ${it.confidence >= SURE ? 'ok' : 'warn'}`, text: `${linked.has(it.match.id) ? 'Al gekoppeld: ' : 'Gevonden: '}${wineLabel(it.match)} · ${pct(it.confidence)}` }))
      : el('div', {}, el('span', { class: 'badge warn', text: 'Geen passende wijn zonder foto gevonden' })));
    if (it.reason) side.append(el('div', { class: 'muted small', text: it.reason }));
    const choice = el('select', { 'aria-label': 'Koppelen aan' },
      el('option', { value: '', text: '— niet koppelen —' }),
      candidates.map((c) => el('option', { value: c.id, text: `${wineLabel(c)}${linked.has(c.id) ? ' (heeft nu een foto)' : ''}` })));
    choice.value = it.choice || '';
    const linkBtn = el('button', { class: 'btn gold sm', type: 'button', text: 'Koppelen', disabled: !it.choice, onClick: () => link(it) });
    choice.addEventListener('change', () => { it.choice = choice.value; linkBtn.disabled = !it.choice; updateProgress(); });
    side.append(el('label', { class: 'small' }, 'Koppelen aan', choice),
      el('div', { class: 'row' }, linkBtn, el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', onClick: () => { it.status = 'overgeslagen'; draw(it); updateProgress(); } })));
  }

  async function link(it) {
    const wine = candidates.find((c) => c.id === it.choice);
    if (!wine) return false;
    it.status = 'zoeken'; draw(it);
    try {
      if (!it.front.key) it.front.key = (await api.upload(it.front.blob)).key;
      if (it.back && !it.back.key) it.back.key = (await api.upload(it.back.blob)).key;
      await api.post(`/api/wines/${encodeURIComponent(wine.id)}/photos`, { label_image_key: it.front.key, back_image_key: it.back?.key || null });
      it.status = 'gekoppeld'; it.linkedLabel = wineLabel(wine);
      linked.add(wine.id);
      invalidateWines();
      for (const other of items) if (other !== it && other.status === 'gevonden') { if (other.choice === wine.id) other.choice = ''; draw(other); }
      return true;
    } catch (e) {
      it.status = 'gevonden'; toast(e.message, 'error');
      return false;
    } finally { draw(it); updateProgress(); }
  }

  async function saveAllSure() {
    saveAllBtn.disabled = true;
    try {
      for (const it of items.filter((i) => i.status === 'gevonden' && i.choice && i.match?.id === i.choice && i.confidence >= SURE && !linked.has(i.choice))) {
        if (!(await link(it))) break;
      }
    } finally { saveAllBtn.disabled = false; updateProgress(); }
  }

  function updateProgress() {
    const busy = items.filter((i) => i.status === 'wachten' || i.status === 'zoeken').length;
    const done = items.filter((i) => i.status === 'gekoppeld').length;
    const sure = items.filter((i) => i.status === 'gevonden' && i.choice && i.match?.id === i.choice && i.confidence >= SURE && !linked.has(i.choice)).length;
    progress.textContent = items.length ? [busy ? `${busy} bezig` : null, done ? `${done} gekoppeld` : null].filter(Boolean).join(' · ') : '';
    saveAllBtn.textContent = `Alle ${sure} zekere koppelingen opslaan`;
    saveAllBtn.hidden = !sure;
    drawInfo();
  }
}
