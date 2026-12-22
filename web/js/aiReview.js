// AI-check van een bestaande wijn: model kiezen, voorstel per veld bekijken en de gekozen wijzigingen opslaan.
// Gebruikt op de wijnpagina (ook mobiel) en in het Wijnoverzicht (meerdere wijnen tegelijk).
// De server slaat bij de check niets op; pas "Opslaan" schrijft de aangevinkte velden weg.
import { el, clear, select, modal, toast, typeLabel, wineTitle } from './util.js';
import { api } from './api.js';
import { invalidateWines } from './data.js';
import { WINDOW_FIELDS, windowYears } from './drinkWindow.js';

export const FIELD_LABELS = {
  name: 'Naam', producer: 'Wijnhuis', country: 'Land', region: 'Streek', appellation: 'Appellatie', type: 'Type', vintage: 'Jaargang',
  grapes: 'Druiven', alcohol: 'Alcohol %', volume_ml: 'Inhoud (ml)', sweetness: 'Zoetheid', body: 'Body', tannin: 'Tannine', acidity: 'Zuurgraad',
  aging_wine: 'Bewaarwijn', drink_from: 'Drinken vanaf', drink_until: 'Drinken tot', peak_from: 'Hoogtepunt vanaf', peak_until: 'Hoogtepunt tot',
  development: 'Ontwikkeling', serving_temp: 'Serveertemperatuur', decant_minutes: 'Decanteren (min)', food_pairings: 'Lekker bij',
  description: 'Beschrijving', tasting_profile: 'Smaakprofiel',
};

export const EFFORT_LABELS = { low: 'Laag (low)', medium: 'Gemiddeld (medium)', high: 'Hoog (high)', xhigh: 'Extra hoog (xhigh)', max: 'Maximaal (max)' };
export const EFFORT_HINT = 'Effort bepaalt hoe grondig het model nadenkt. Hoger is grondiger, maar trager en duurder.';

let settings = null;
/** Actieve AI-instelling en de modellen waaruit je per actie kunt kiezen (één keer per sessie opgehaald). */
export function aiSettings() {
  settings ||= api.get('/api/ai/settings').catch((e) => { settings = null; throw e; });
  return settings;
}
/** Na het wijzigen van de AI-instellingen opnieuw ophalen. */
export function resetAiSettings() { settings = null; }

/** Standaard-effort van een model: de keuze uit Instellingen, anders de standaard van het model zelf. */
export function defaultEffort(model, savedEfforts = {}) {
  return model?.efforts ? (savedEfforts[model.id] && model.efforts.includes(savedEfforts[model.id]) ? savedEfforts[model.id] : model.default_effort) : null;
}

/** Vult een effort-keuzelijst voor een model; zonder effort (bijv. Haiku 4.5) staat de lijst uit. */
export function fillEffortSelect(sel, model, savedEfforts = {}, { markDefault = true } = {}) {
  clear(sel);
  if (!model?.efforts) {
    sel.append(el('option', { value: '', text: 'n.v.t. bij dit model' }));
    sel.value = ''; sel.disabled = true;
    return;
  }
  const def = defaultEffort(model, savedEfforts);
  for (const level of model.efforts) sel.append(el('option', { value: level, text: `${EFFORT_LABELS[level] || level}${markDefault && level === def ? ' · standaard' : ''}` }));
  sel.value = def; sel.disabled = false;
}

/** Keuzelijsten voor model en effort; het model en de effort uit Instellingen staan voorgeselecteerd. */
export async function aiPicker(attrs = {}) {
  const s = await aiSettings();
  if (!s.active) throw new Error('AI is nog niet ingesteld. Een beheerder kan onder Instellingen → AI-sommelier een sleutel invoeren.');
  const models = s.models?.length ? s.models : [{ id: s.active.model, label: s.active.model }];
  const saved = s.active.efforts || {};
  const model = select(models.map((m) => [m.id, `${m.label}${m.id === s.active.model ? ' · standaard' : ''}`]), { value: s.active.model, 'aria-label': 'AI-model', ...attrs });
  const effort = select([], { 'aria-label': 'Effort', ...attrs });
  const sync = () => fillEffortSelect(effort, models.find((m) => m.id === model.value), saved);
  model.addEventListener('change', sync);
  sync();
  return { model, effort, value: () => ({ model: model.value, effort: effort.disabled ? undefined : effort.value }) };
}

export function modelName(id) {
  return String(id || '').replace(/^claude-/, 'Claude ').replace(/-(\d+)-(\d+)$/, ' $1.$2').replace(/\b(sonnet|opus|haiku)\b/, (m) => m[0].toUpperCase() + m.slice(1));
}

export function formatValue(field, v) {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '—';
  if (field === 'aging_wine') return v ? 'ja' : 'nee';
  if (field === 'type') return typeLabel(v);
  if (field === 'tasting_profile' && typeof v === 'object') {
    return [v.aromas?.length ? `Aroma's: ${v.aromas.join(', ')}` : '', v.flavors?.length ? `Smaak: ${v.flavors.join(', ')}` : '', v.finish ? `Afdronk: ${v.finish}` : ''].filter(Boolean).join(' · ') || '—';
  }
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

export function effortName(level) {
  return level ? (EFFORT_LABELS[level] || level).replace(/ \(.*\)$/, '').toLowerCase() : null;
}

export async function runReview(wineId, { model, effort, usePhotos = true } = {}) {
  const result = await api.post('/api/ai/review', { wine_id: wineId, model, effort, use_photos: usePhotos });
  invalidateWines(); // de server heeft de AI-zekerheid van de wijn bijgewerkt
  return result;
}

/** Wijzigingen als lijst met per veld een vinkje: veld · nu · voorstel. Standaard aan, behalve bij een bevestigd drinkvenster. */
export function changesList(changes, { windowConfirmed = false } = {}) {
  const locked = (c) => windowConfirmed && WINDOW_FIELDS.includes(c.field);
  const chosen = new Set(changes.filter((c) => !locked(c)).map((c) => c.field));
  const rows = changes.map((c) => {
    const cb = el('input', { type: 'checkbox', checked: !locked(c), 'aria-label': `${FIELD_LABELS[c.field] || c.field} overnemen` });
    cb.checked = !locked(c);
    cb.addEventListener('change', () => { if (cb.checked) chosen.add(c.field); else chosen.delete(c.field); });
    return el('label', { class: 'ai-change' }, cb,
      el('span', { class: 'ai-change-field', text: FIELD_LABELS[c.field] || c.field }),
      el('span', { class: 'ai-change-from', text: formatValue(c.field, c.from) }),
      el('span', { class: 'ai-change-to', text: formatValue(c.field, c.to) }));
  });
  const node = el('div', { class: 'ai-changes' },
    el('div', { class: 'ai-change head', 'aria-hidden': 'true' }, el('span'), el('span', { text: 'Veld' }), el('span', { text: 'Nu' }), el('span', { text: 'Voorstel AI' })),
    rows,
    changes.some(locked) ? el('p', { class: 'small', style: { margin: '0.4rem 0 0' }, text: 'Het huidige drinkvenster is bevestigd. Vink de jaren alleen aan als je het wilt vervangen.' }) : null);
  return { node, selected: () => changes.filter((c) => chosen.has(c.field)) };
}

/** Slaat velden op een wijn op: haalt de actuele wijn op, past alleen deze velden aan en bewaart de rest ongewijzigd. */
export async function saveWineFields(wineId, fields) {
  const { wine } = await api.get(`/api/wines/${wineId}`);
  const payload = { ...wine, ...(typeof fields === 'function' ? fields(wine) : fields) };
  delete payload.label_image_key; // foto's blijven zoals ze zijn
  delete payload.back_image_key;
  const result = await api.put(`/api/wines/${wineId}`, payload);
  invalidateWines();
  return result;
}

export function applyChanges(wineId, changes, result = {}) {
  const fields = Object.fromEntries(changes.map((c) => [c.field, c.to]));
  // Jaren uit het voorstel: de server bewaart "AI" als bron. Aangevinkt bij een bevestigd venster = bewust vervangen.
  if (!changes.some((c) => WINDOW_FIELDS.includes(c.field))) return saveWineFields(wineId, fields);
  return saveWineFields(wineId, (wine) => ({
    ...fields, window_overwrite: true,
    window_ai: { years: windowYears({ ...wine, ...fields }), confidence: result.window_confidence ?? null },
  }));
}

/** Toelichting boven het voorstel: model, foto's, zekerheid en de uitleg van de AI. */
export function reviewSummary(result) {
  const bits = [`Model: ${modelName(result.model)}${result.effort ? ` · effort ${effortName(result.effort)}` : ''}`, result.photos ? `${result.photos} foto${result.photos === 1 ? '' : "'s"} van het etiket gebruikt` : 'zonder foto\'s'];
  if (result.confidence !== null && result.confidence !== undefined) bits.push(`zekerheid ${Math.round(result.confidence * 100)}%`);
  return el('div', { class: 'stack', style: { gap: '0.3rem' } },
    el('div', { class: 'muted small', text: bits.join(' · ') }),
    result.note ? el('p', { class: 'small', style: { margin: 0 }, text: result.note }) : null,
    result.confidence !== null && result.confidence !== undefined && result.confidence < 0.6
      ? el('div', { class: 'badge warn', text: 'De AI is niet zeker welke wijn dit is; kijk het voorstel extra goed na.' }) : null);
}

/** Dialoog op de wijnpagina: model kiezen → check → wijzigingen aanvinken → opslaan. */
export async function reviewDialog(wine, { onApplied } = {}) {
  let picker;
  try { picker = await aiPicker(); } catch (e) { toast(e.message, 'error'); return; }
  const hasPhotos = !!(wine.label_image_url || wine.back_image_url);
  const usePhotos = el('input', { type: 'checkbox', checked: hasPhotos, disabled: !hasPhotos });
  usePhotos.checked = hasPhotos;
  const status = el('p', { class: 'muted small', role: 'status', style: { margin: 0 } });
  modal({
    title: '🤖 AI-check',
    body: el('div', { class: 'stack' },
      el('p', { class: 'small', style: { margin: 0 }, text: `De AI controleert ${wineTitle(wine)} opnieuw: wijnhuis, herkomst, druiven, drinkvenster, beschrijving, smaakprofiel en meer. Je ziet eerst een voorstel; er verandert niets tot je opslaat.` }),
      el('label', { class: 'field' }, el('span', { text: 'Model' }), picker.model),
      el('label', { class: 'field' }, el('span', { text: 'Effort' }), picker.effort, el('small', { class: 'muted', text: EFFORT_HINT })),
      el('label', { class: 'check' }, usePhotos, hasPhotos ? 'Etiketfoto\'s meesturen (aanbevolen)' : 'Geen etiketfoto bij deze wijn'),
      status),
    actions: [
      { label: 'Annuleren', class: 'ghost' },
      { label: 'Check starten', class: 'gold', onClick: async () => {
        const choice = picker.value();
        status.textContent = ['xhigh', 'max'].includes(choice.effort)
          ? 'De AI controleert de wijn grondig… bij deze effort kan dat een paar minuten duren.'
          : 'De AI controleert de wijn… dit duurt meestal 10 tot 60 seconden.';
        let result;
        try { result = await runReview(wine.id, { ...choice, usePhotos: usePhotos.checked }); }
        catch (e) { status.textContent = ''; throw e; }
        showProposal(wine, result, onApplied);
        return false;
      } },
    ],
  });
}

function showProposal(wine, result, onApplied) {
  if (!result.changes.length) {
    modal({ title: 'AI-check: geen wijzigingen', body: el('div', { class: 'stack' }, reviewSummary(result), el('p', { text: 'De AI vindt de gegevens van deze wijn in orde.' })), actions: [{ label: 'Sluiten' }] });
    return;
  }
  const list = changesList(result.changes, { windowConfirmed: result.window_confirmed });
  modal({
    title: `AI-voorstel · ${result.changes.length} wijziging${result.changes.length === 1 ? '' : 'en'}`,
    body: el('div', { class: 'stack' }, reviewSummary(result), el('p', { class: 'muted small', style: { margin: 0 }, text: 'Vink uit wat je niet wilt overnemen.' }), list.node),
    actions: [
      { label: 'Annuleren', class: 'ghost' },
      { label: 'Gekozen wijzigingen opslaan', class: 'gold', onClick: async () => {
        const chosen = list.selected();
        if (!chosen.length) { toast('Er is niets aangevinkt', 'error'); return true; }
        await applyChanges(wine.id, chosen, result);
        toast(`${chosen.length} gegeven${chosen.length === 1 ? '' : 's'} bijgewerkt`, 'ok');
        if (onApplied) await onApplied();
        return false;
      } },
    ],
  });
}
