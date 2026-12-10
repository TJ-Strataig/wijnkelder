// Wijnoverzicht: alle wijnen in één tabel, bedoeld voor een groot scherm (werkt ook op mobiel, met horizontaal scrollen).
// Zoeken, filteren en sorteren; een rij direct bewerken; wijnen selecteren om ze in één keer te verwijderen of door de
// AI opnieuw te laten controleren, met een model naar keuze. AI-voorstellen sla je per wijn of allemaal tegelijk op.
import { el, clear, select, checkbox, toast, confirmDialog, typeLabel, TYPE_LABELS, TYPE_ICONS, wineTitle, fmtDate, debounce } from '../util.js';
import { api, photoUrl } from '../api.js';
import { loadWines, invalidateWines } from '../data.js';
import { CONFIDENCE_FILTERS, CONFIDENCE_TITLE, confidencePct, confidenceClass, confidenceMatches, compareConfidence } from '../confidence.js';
import { aiPicker, effortName, runReview, changesList, applyChanges, reviewSummary, saveWineFields, modelName } from '../aiReview.js';

const MAX_AI_BATCH = 50;
const PARALLEL_REVIEWS = 3;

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

  // Actiebalk voor de selectie
  const selCount = el('strong');
  const aiBtn = el('button', { class: 'btn gold sm', type: 'button', text: '🤖 AI-check', onClick: () => runAi() });
  const delBtn = el('button', { class: 'btn danger sm', type: 'button', text: '🗑 Verwijderen', onClick: () => bulkDelete() });
  const clearBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Selectie wissen', onClick: () => { selected.clear(); draw(); } });
  const modelSlot = el('span', { class: 'row', style: { gap: '0.3rem' } }, el('span', { class: 'small muted', text: 'Model' }));
  let picker = null;
  aiPicker({ style: { width: 'auto' } }).then((p) => { picker = p; modelSlot.append(p.model, el('span', { class: 'small muted', text: 'Effort' }), p.effort); })
    .catch((e) => { aiBtn.disabled = true; aiBtn.title = e.message; modelSlot.append(el('span', { class: 'small muted', text: 'AI niet beschikbaar' })); });
  const bulkBar = el('div', { class: 'overview-bulk', hidden: true }, selCount, modelSlot, aiBtn, delBtn, clearBtn);
  const results = el('div', { class: 'stack overview-results' });
  main.append(bulkBar, results);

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

  function updateBulk() {
    for (const id of [...selected]) if (!wines.some((w) => w.id === id)) selected.delete(id);
    bulkBar.hidden = !selected.size;
    selCount.textContent = `${selected.size} geselecteerd`;
  }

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
      el('td', { text: drinkWindow(w) }),
      el('td', { class: 'num', text: String(w.bottles_in_cellar ?? 0) }),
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

  async function bulkDelete() {
    const list = wines.filter((w) => selected.has(w.id));
    const withHistory = list.filter((w) => (w.bottles_total || 0) > (w.bottles_in_cellar || 0));
    const deletable = list.filter((w) => !withHistory.includes(w));
    if (!deletable.length) {
      toast('De geselecteerde wijnen hebben historie (gedronken of weggegeven flessen). Verwijder daar losse flessen op de wijnpagina, zodat de historie bewaard blijft.', 'error');
      return;
    }
    const bottles = deletable.reduce((sum, w) => sum + (w.bottles_in_cellar || 0), 0);
    const message = `${deletable.length} wijn${deletable.length === 1 ? '' : 'en'} definitief verwijderen, met ${bottles} fles${bottles === 1 ? '' : 'sen'} in de kelder en de etiketfoto's? Dit kan niet ongedaan worden gemaakt.`
      + (withHistory.length ? ` ${withHistory.length} geselecteerde wijn${withHistory.length === 1 ? ' heeft' : 'en hebben'} historie en ${withHistory.length === 1 ? 'blijft' : 'blijven'} staan.` : '');
    if (!(await confirmDialog('Wijnen verwijderen', message, { okLabel: `${deletable.length} verwijderen`, danger: true }))) return;
    delBtn.disabled = true;
    let done = 0; const failed = [];
    try {
      for (const w of deletable) {
        try { await api.del(`/api/wines/${w.id}`); done++; selected.delete(w.id); wines = wines.filter((x) => x.id !== w.id); }
        catch (e) { failed.push(`${wineTitle(w)}: ${e.message}`); }
      }
    } finally { delBtn.disabled = false; invalidateWines(); draw(); }
    if (done) toast(`${done} wijn${done === 1 ? '' : 'en'} verwijderd`, 'ok');
    if (failed.length) toast(`Niet verwijderd: ${failed.join(' · ')}`, 'error');
  }

  // ---- AI-check voor de selectie --------------------------------------------------------------
  let aiRunning = false;
  async function runAi() {
    if (aiRunning || !picker) return;
    const list = wines.filter((w) => selected.has(w.id));
    if (list.length > MAX_AI_BATCH) { toast(`Maximaal ${MAX_AI_BATCH} wijnen per keer (de AI-limiet is 60 per uur per persoon).`, 'error'); return; }
    const choice = picker.value();
    const jobs = list.map((wine) => ({ wine, status: 'wachten', result: null, error: null, picker: null, node: el('div', { class: 'card ai-job' }) }));
    clear(results);
    const progress = el('span', { class: 'muted small' });
    const saveAllBtn = el('button', { class: 'btn gold sm', type: 'button', hidden: true, onClick: () => saveAll() });
    const closeBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Sluiten', onClick: () => { if (!aiRunning) clear(results); } });
    results.append(el('div', { class: 'card overview-ai-head' },
      el('div', { class: 'row between' },
        el('div', {}, el('strong', { text: `🤖 AI-check · ${modelName(choice.model)}${choice.effort ? ` · effort ${effortName(choice.effort)}` : ''}` }), el('div', {}, progress)),
        el('div', { class: 'row' }, saveAllBtn, closeBtn)),
      el('p', { class: 'muted small', style: { margin: '0.3rem 0 0' }, text: 'Er verandert niets tot je een voorstel opslaat. Vink per wijn uit wat je niet wilt overnemen.' })),
    ...jobs.map((j) => j.node));
    jobs.forEach(drawJob);

    function update() {
      const c = (s) => jobs.filter((j) => j.status === s).length;
      const parts = [`${c('klaar') + c('geen') + c('opgeslagen') + c('overgeslagen') + c('fout')}/${jobs.length} gecontroleerd`];
      if (c('klaar')) parts.push(`${c('klaar')} met voorstel`);
      if (c('geen')) parts.push(`${c('geen')} zonder wijzigingen`);
      if (c('opgeslagen')) parts.push(`${c('opgeslagen')} opgeslagen`);
      if (c('fout')) parts.push(`${c('fout')} mislukt`);
      progress.textContent = parts.join(' · ');
      saveAllBtn.hidden = c('klaar') < 2;
      saveAllBtn.textContent = `Alle ${c('klaar')} voorstellen opslaan`;
    }

    aiRunning = true; aiBtn.disabled = true; closeBtn.disabled = true;
    let stop = false, limitShown = false;
    const next = () => (stop ? null : jobs.find((j) => j.status === 'wachten'));
    async function worker() {
      for (let job = next(); job; job = next()) {
        job.status = 'bezig'; drawJob(job); update();
        try {
          job.result = await runReview(job.wine.id, choice);
          // De server bewaart de nieuwe zekerheid direct; de tabel toont hem meteen.
          const row = wines.find((x) => x.id === job.wine.id);
          if (row && job.result.confidence !== null && job.result.confidence !== undefined) row.ai_confidence = job.result.confidence;
          job.status = job.result.changes.length ? 'klaar' : 'geen';
        } catch (e) {
          job.status = 'fout'; job.error = e.message;
          if (e.status === 429) {
            job.status = 'wachten'; job.error = null; stop = true;
            if (!limitShown) { limitShown = true; toast('AI-limiet bereikt (60 per uur). Start de check later opnieuw voor de rest.', 'error'); }
          }
        }
        drawJob(job); update();
      }
    }
    try { await Promise.all(Array.from({ length: PARALLEL_REVIEWS }, worker)); }
    finally {
      aiRunning = false; aiBtn.disabled = false; closeBtn.disabled = false;
      if (!editing) draw();
      for (const job of jobs) if (job.status === 'wachten') { job.status = 'fout'; job.error = 'Niet gecontroleerd (AI-limiet bereikt).'; drawJob(job); }
      update();
    }

    async function saveJob(job) {
      const chosen = job.picker?.selected() || [];
      if (!chosen.length) { job.status = 'overgeslagen'; drawJob(job); update(); return true; }
      job.status = 'opslaan'; drawJob(job);
      try {
        const r = await applyChanges(job.wine.id, chosen);
        replaceWine(r.wine);
        job.saved = chosen.length; job.status = 'opgeslagen';
        return true;
      } catch (e) {
        job.status = 'klaar'; toast(`${wineTitle(job.wine)}: ${e.message}`, 'error');
        return false;
      } finally { drawJob(job); update(); draw(); }
    }
    async function saveAll() {
      saveAllBtn.disabled = true;
      let saved = 0;
      try { for (const job of jobs.filter((j) => j.status === 'klaar')) if (await saveJob(job)) saved++; else break; }
      finally { saveAllBtn.disabled = false; }
      if (saved) toast(`${saved} wijn${saved === 1 ? '' : 'en'} bijgewerkt`, 'ok');
    }

    function drawJob(job) {
      const n = job.node; clear(n);
      const badge = { wachten: ['', 'Wachten'], bezig: ['warn', 'AI controleert…'], klaar: ['gold', `${job.result?.changes.length} wijziging${job.result?.changes.length === 1 ? '' : 'en'}`], geen: ['ok', 'Geen wijzigingen'], opslaan: ['warn', 'Opslaan…'], opgeslagen: ['ok', `✓ Opgeslagen (${job.saved} veld${job.saved === 1 ? '' : 'en'})`], overgeslagen: ['', 'Overgeslagen'], fout: ['bad', 'Mislukt'] }[job.status];
      n.append(el('div', { class: 'row between' }, el('a', { href: `#/wijn/${job.wine.id}`, text: wineTitle(job.wine) }), el('span', { class: `badge ${badge[0]}`, text: badge[1] })));
      if (job.status === 'klaar') {
        job.picker = changesList(job.result.changes);
        n.append(reviewSummary(job.result), job.picker.node, el('div', { class: 'row', style: { marginTop: '0.5rem' } },
          el('button', { class: 'btn gold sm', type: 'button', text: 'Opslaan', onClick: () => saveJob(job) }),
          el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', onClick: () => { job.status = 'overgeslagen'; drawJob(job); update(); } })));
      } else if (job.status === 'geen' && job.result?.note) n.append(el('p', { class: 'small muted', style: { margin: '0.3rem 0 0' }, text: job.result.note }));
      else if (job.status === 'fout') n.append(el('p', { class: 'small', style: { margin: '0.3rem 0 0' }, text: job.error || 'Onbekende fout' }));
    }
  }

  draw();
  return { destroy() { main.classList.remove('wide'); } };
}
