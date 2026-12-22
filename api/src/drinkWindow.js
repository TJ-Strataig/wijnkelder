// Herkomst van het drinkvenster (migratie 0017): waar komen de jaartallen vandaan, hoe zeker zijn ze, sinds wanneer, en
// heeft iemand ze bevestigd? De server leidt dit zelf af uit de wijziging; de app stuurt alleen mee wat de AI voorstelde
// (window_ai). Wijken de opgeslagen jaren daarvan af, dan heeft een mens ze ingevuld.
import { nowIso } from './util.js';
import { gdb, householdOf } from './tenant.js';

export const WINDOW_FIELDS = ['drink_from', 'peak_from', 'peak_until', 'drink_until'];
export const WINDOW_CONFIDENCE = ['laag', 'middel', 'hoog'];
export const WINDOW_SOURCE_LABELS = { ai: 'AI', manual: 'zelf ingevuld', producer: 'wijnhuis' };
export const WINDOW_CONFIRMED = 'Dit drinkvenster is bevestigd. Een AI-voorstel vervangt het alleen als je dat uitdrukkelijk kiest.';

const years = (w) => WINDOW_FIELDS.map((f) => w[f] ?? null);
const same = (a, b) => a.every((v, i) => v === b[i]);
export const windowConfidence = (v) => (WINDOW_CONFIDENCE.includes(v) ? v : null);

/** Wat de AI over het venster zei, om mee te sturen bij het opslaan; null als er geen jaartallen zijn. */
export function windowAi(w, confidence) {
  const list = years(w);
  return list.some((y) => y !== null) ? { years: list, confidence: windowConfidence(confidence) } : null;
}

// Zonder de kolommen (migratie nog niet uitgevoerd) werkt de rest van de app gewoon. Alleen de centrale database wordt
// onthouden: die van een eigen wijnkelder migreert zichzelf bij het openen (zie tenant.js).
const ready = new WeakSet();
export async function hasWindowMeta(env) {
  if (householdOf(env) || ready.has(gdb(env))) return true;
  const cols = (await env.DB.prepare('PRAGMA table_info(wines)').all()).results || [];
  if (!cols.some((c) => c.name === 'window_confirmed_by')) return false;
  ready.add(gdb(env));
  return true;
}

const EMPTY = { window_source: null, window_confidence: null, window_at: null, window_confirmed_at: null, window_confirmed_by: null };

/**
 * Kolommen die bij deze wijziging horen. before = bestaande wijn (null bij toevoegen), fields = nieuwe wijnvelden.
 * body.window_ai: { years, confidence } = voorstel van de AI; null = geen AI gebruikt; ontbreekt = onbekend (oudere app).
 * body.window_from_producer: true = de jaren komen van het wijnhuis.
 */
export function windowMeta(before, fields, body, user) {
  const now = nowIso();
  const next = years(fields);
  const changed = !before || !same(years(before), next);
  if (next.every((y) => y === null)) return changed ? { ...EMPTY } : {};
  const own = (source) => ({ window_source: source, window_confidence: null, window_at: now, window_confirmed_at: now, window_confirmed_by: user.id });
  if (body.window_from_producer === true && (changed || before.window_source !== 'producer')) return own('producer');
  if (!changed) return body.window_from_producer === false && before.window_source === 'producer' ? own('manual') : {};
  if (proposedByAi(fields, body)) return { ...EMPTY, window_source: 'ai', window_confidence: windowConfidence(body.window_ai.confidence), window_at: now };
  if (!before && body.window_ai === undefined) return { ...EMPTY, window_at: now };
  return own('manual');
}

function proposedByAi(fields, body) {
  const proposed = body.window_ai?.years;
  return Array.isArray(proposed) && proposed.length === WINDOW_FIELDS.length && same(proposed.map((y) => y ?? null), years(fields));
}

/** Zou een AI-voorstel hier een bevestigd venster vervangen zonder dat de gebruiker daarvoor koos? */
export function overwritesConfirmed(before, fields, body) {
  return !!before.window_confirmed_at && body.window_overwrite !== true && proposedByAi(fields, body) && !same(years(before), years(fields));
}

export const sameWindow = (w, list) => Array.isArray(list) && list.length === WINDOW_FIELDS.length && same(years(w), list.map((y) => y ?? null));
