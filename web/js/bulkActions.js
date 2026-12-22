// Acties voor een selectie wijnen: verwijderen en AI-check met model en effort, met per wijn een voorstel.
// Gedeeld door het Wijnoverzicht (tabel) en de Kelder (tegels in selectiemodus).
import { el, clear, toast, confirmDialog, wineTitle } from './util.js';
import { api } from './api.js';
import { invalidateWines } from './data.js';
import { aiPicker, effortName, runReview, changesList, applyChanges, reviewSummary, modelName } from './aiReview.js';

export const MAX_AI_BATCH = 50;
const PARALLEL_REVIEWS = 3;

/**
 * selected: Set met wijn-id's; getWines(): actuele lijst; onDeleted(id) / onUpdated(wijn of {id, …velden}) houden de
 * lijst van de pagina bij; redraw(reden) tekent de pagina opnieuw ('ai' = na een AI-check).
 * Geeft { bar, results, refresh } terug: bar en results zet de pagina zelf neer, refresh() na elke selectiewijziging.
 */
export function bulkActions({ selected, getWines, onDeleted, onUpdated, redraw }) {
  const selCount = el('strong');
  const aiBtn = el('button', { class: 'btn gold sm', type: 'button', text: '🤖 AI-check', onClick: () => runAi() });
  const delBtn = el('button', { class: 'btn danger sm', type: 'button', text: '🗑 Verwijderen', onClick: () => bulkDelete() });
  const clearBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Selectie wissen', onClick: () => { selected.clear(); redraw(); } });
  const modelSlot = el('span', { class: 'row bulk-picker', style: { gap: '0.3rem' } }, el('span', { class: 'small muted', text: 'Model' }));
  let picker = null;
  aiPicker({ style: { width: 'auto' } }).then((p) => { picker = p; modelSlot.append(p.model, el('span', { class: 'small muted', text: 'Effort' }), p.effort); })
    .catch((e) => { aiBtn.disabled = true; aiBtn.title = e.message; modelSlot.append(el('span', { class: 'small muted', text: 'AI niet beschikbaar' })); });
  const bar = el('div', { class: 'overview-bulk', hidden: true }, selCount, modelSlot, aiBtn, delBtn, clearBtn);
  const results = el('div', { class: 'stack overview-results' });

  function refresh() {
    const ids = new Set(getWines().map((w) => w.id));
    for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
    bar.hidden = !selected.size;
    selCount.textContent = `${selected.size} geselecteerd`;
  }

  async function bulkDelete() {
    const list = getWines().filter((w) => selected.has(w.id));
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
        try { await api.del(`/api/wines/${w.id}`); done++; selected.delete(w.id); onDeleted(w.id); }
        catch (e) { failed.push(`${wineTitle(w)}: ${e.message}`); }
      }
    } finally { delBtn.disabled = false; invalidateWines(); redraw(); }
    if (done) toast(`${done} wijn${done === 1 ? '' : 'en'} verwijderd`, 'ok');
    if (failed.length) toast(`Niet verwijderd: ${failed.join(' · ')}`, 'error');
  }

  // ---- AI-check voor de selectie --------------------------------------------------------------
  let aiRunning = false;
  // Na een AI-check ver omlaag in de lijst vallen de resultaten weg onder de vastgezette balk: scroll dan zo ver terug dat
  // ze direct onder de balk staan.
  function revealResults() {
    if (typeof window === 'undefined' || typeof window.scrollBy !== 'function' || typeof results.getBoundingClientRect !== 'function') return;
    const delta = results.getBoundingClientRect().top - (bar.getBoundingClientRect().bottom + 12);
    if (delta >= 0) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollBy({ top: delta, behavior: reduce ? 'auto' : 'smooth' });
  }

  async function runAi() {
    if (aiRunning || !picker) return;
    const list = getWines().filter((w) => selected.has(w.id));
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
    revealResults();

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
          if (job.result.confidence !== null && job.result.confidence !== undefined) onUpdated({ id: job.wine.id, ai_confidence: job.result.confidence });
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
      redraw('ai');
      for (const job of jobs) if (job.status === 'wachten') { job.status = 'fout'; job.error = 'Niet gecontroleerd (AI-limiet bereikt).'; drawJob(job); }
      update();
    }

    async function saveJob(job) {
      const chosen = job.picker?.selected() || [];
      if (!chosen.length) { job.status = 'overgeslagen'; drawJob(job); update(); return true; }
      job.status = 'opslaan'; drawJob(job);
      try {
        const r = await applyChanges(job.wine.id, chosen, job.result);
        onUpdated(r.wine);
        job.saved = chosen.length; job.status = 'opgeslagen';
        return true;
      } catch (e) {
        job.status = 'klaar'; toast(`${wineTitle(job.wine)}: ${e.message}`, 'error');
        return false;
      } finally { drawJob(job); update(); redraw(); }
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
        job.picker = changesList(job.result.changes, { windowConfirmed: job.result.window_confirmed });
        n.append(reviewSummary(job.result), job.picker.node, el('div', { class: 'row', style: { marginTop: '0.5rem' } },
          el('button', { class: 'btn gold sm', type: 'button', text: 'Opslaan', onClick: () => saveJob(job) }),
          el('button', { class: 'btn ghost sm', type: 'button', text: 'Overslaan', onClick: () => { job.status = 'overgeslagen'; drawJob(job); update(); } })));
      } else if (job.status === 'geen' && job.result?.note) n.append(el('p', { class: 'small muted', style: { margin: '0.3rem 0 0' }, text: job.result.note }));
      else if (job.status === 'fout') n.append(el('p', { class: 'small', style: { margin: '0.3rem 0 0' }, text: job.error || 'Onbekende fout' }));
    }
  }

  return { bar, results, refresh };
}
