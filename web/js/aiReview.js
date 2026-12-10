// AI-check van een bestaande wijn: model kiezen, voorstel per veld bekijken en de gekozen wijzigingen opslaan.
// Gebruikt op de wijnpagina (ook mobiel) en in het Wijnoverzicht (meerdere wijnen tegelijk).
// De server slaat bij de check niets op; pas "Opslaan" schrijft de aangevinkte velden weg.
import { el, select, modal, toast, typeLabel, wineTitle } from './util.js';
import { api } from './api.js';
import { invalidateWines } from './data.js';

export const FIELD_LABELS = {
  name: 'Naam', producer: 'Wijnhuis', country: 'Land', region: 'Streek', appellation: 'Appellatie', type: 'Type', vintage: 'Jaargang',
  grapes: 'Druiven', alcohol: 'Alcohol %', volume_ml: 'Inhoud (ml)', sweetness: 'Zoetheid', body: 'Body', tannin: 'Tannine', acidity: 'Zuurgraad',
  aging_wine: 'Bewaarwijn', drink_from: 'Drinken vanaf', drink_until: 'Drinken tot', peak_from: 'Hoogtepunt vanaf', peak_until: 'Hoogtepunt tot',
  development: 'Ontwikkeling', serving_temp: 'Serveertemperatuur', decant_minutes: 'Decanteren (min)', food_pairings: 'Lekker bij',
  description: 'Beschrijving', tasting_profile: 'Smaakprofiel',
};

let settings = null;
/** Actieve AI-instelling en de modellen waaruit je per actie kunt kiezen (één keer per sessie opgehaald). */
export function aiSettings() {
  settings ||= api.get('/api/ai/settings').catch((e) => { settings = null; throw e; });
  return settings;
}

/** Keuzelijst met de modellen van de actieve aanbieder; het model uit Instellingen staat voorgeselecteerd. */
export async function modelSelect(attrs = {}) {
  const s = await aiSettings();
  if (!s.active) throw new Error('AI is nog niet ingesteld. Een beheerder kan onder Instellingen → AI-sommelier een sleutel invoeren.');
  const models = s.models?.length ? s.models : [{ id: s.active.model, label: s.active.model }];
  return select(models.map((m) => [m.id, `${m.label}${m.id === s.active.model ? ' · standaard' : ''}`]), { value: s.active.model, 'aria-label': 'AI-model', ...attrs });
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

export function runReview(wineId, { model, usePhotos = true } = {}) {
  return api.post('/api/ai/review', { wine_id: wineId, model, use_photos: usePhotos });
}

/** Wijzigingen als lijst met per veld een vinkje (standaard aan): veld · nu · voorstel. */
export function changesList(changes) {
  const chosen = new Set(changes.map((c) => c.field));
  const rows = changes.map((c) => {
    const cb = el('input', { type: 'checkbox', checked: true, 'aria-label': `${FIELD_LABELS[c.field] || c.field} overnemen` });
    cb.checked = true;
    cb.addEventListener('change', () => { if (cb.checked) chosen.add(c.field); else chosen.delete(c.field); });
    return el('label', { class: 'ai-change' }, cb,
      el('span', { class: 'ai-change-field', text: FIELD_LABELS[c.field] || c.field }),
      el('span', { class: 'ai-change-from', text: formatValue(c.field, c.from) }),
      el('span', { class: 'ai-change-to', text: formatValue(c.field, c.to) }));
  });
  const node = el('div', { class: 'ai-changes' },
    el('div', { class: 'ai-change head', 'aria-hidden': 'true' }, el('span'), el('span', { text: 'Veld' }), el('span', { text: 'Nu' }), el('span', { text: 'Voorstel AI' })),
    rows);
  return { node, selected: () => changes.filter((c) => chosen.has(c.field)) };
}

/** Slaat velden op een wijn op: haalt de actuele wijn op, past alleen deze velden aan en bewaart de rest ongewijzigd. */
export async function saveWineFields(wineId, fields) {
  const { wine } = await api.get(`/api/wines/${wineId}`);
  const payload = { ...wine, ...fields };
  delete payload.label_image_key; // foto's blijven zoals ze zijn
  delete payload.back_image_key;
  const result = await api.put(`/api/wines/${wineId}`, payload);
  invalidateWines();
  return result;
}

export function applyChanges(wineId, changes) {
  return saveWineFields(wineId, Object.fromEntries(changes.map((c) => [c.field, c.to])));
}

/** Toelichting boven het voorstel: model, foto's, zekerheid en de uitleg van de AI. */
export function reviewSummary(result) {
  const bits = [`Model: ${modelName(result.model)}`, result.photos ? `${result.photos} foto${result.photos === 1 ? '' : "'s"} van het etiket gebruikt` : 'zonder foto\'s'];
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
  try { picker = await modelSelect(); } catch (e) { toast(e.message, 'error'); return; }
  const hasPhotos = !!(wine.label_image_url || wine.back_image_url);
  const usePhotos = el('input', { type: 'checkbox', checked: hasPhotos, disabled: !hasPhotos });
  usePhotos.checked = hasPhotos;
  const status = el('p', { class: 'muted small', role: 'status', style: { margin: 0 } });
  modal({
    title: '🤖 AI-check',
    body: el('div', { class: 'stack' },
      el('p', { class: 'small', style: { margin: 0 }, text: `De AI controleert ${wineTitle(wine)} opnieuw: wijnhuis, herkomst, druiven, drinkvenster, beschrijving, smaakprofiel en meer. Je ziet eerst een voorstel; er verandert niets tot je opslaat.` }),
      el('label', { class: 'field' }, el('span', { text: 'Model' }), picker),
      el('label', { class: 'check' }, usePhotos, hasPhotos ? 'Etiketfoto\'s meesturen (aanbevolen)' : 'Geen etiketfoto bij deze wijn'),
      status),
    actions: [
      { label: 'Annuleren', class: 'ghost' },
      { label: 'Check starten', class: 'gold', onClick: async () => {
        status.textContent = 'De AI controleert de wijn… dit duurt meestal 10 tot 30 seconden.';
        let result;
        try { result = await runReview(wine.id, { model: picker.value, usePhotos: usePhotos.checked }); }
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
  const list = changesList(result.changes);
  modal({
    title: `AI-voorstel · ${result.changes.length} wijziging${result.changes.length === 1 ? '' : 'en'}`,
    body: el('div', { class: 'stack' }, reviewSummary(result), el('p', { class: 'muted small', style: { margin: 0 }, text: 'Vink uit wat je niet wilt overnemen.' }), list.node),
    actions: [
      { label: 'Annuleren', class: 'ghost' },
      { label: 'Gekozen wijzigingen opslaan', class: 'gold', onClick: async () => {
        const chosen = list.selected();
        if (!chosen.length) { toast('Er is niets aangevinkt', 'error'); return true; }
        await applyChanges(wine.id, chosen);
        toast(`${chosen.length} gegeven${chosen.length === 1 ? '' : 's'} bijgewerkt`, 'ok');
        if (onApplied) await onApplied();
        return false;
      } },
    ],
  });
}
