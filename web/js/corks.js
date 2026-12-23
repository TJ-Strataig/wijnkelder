// Kurkjes: één kurk per fles die de kelder heeft verlaten. Gedronken flessen krijgen een echte kurk met een wijnvlek in
// de kleur van de wijn; flessen die anders zijn afgeboekt (weggegeven, verkocht, beschadigd) alleen de omtrek.
import { el, REMOVE_REASONS } from './util.js';

// "Kurk / beschadigd" zou naast de kurkjes verwarren.
const LABELS = { damaged: 'beschadigd', other: 'anders afgeboekt' };
const MAX_CORKS = 60; // daarna een getal, zodat de lijst eronder in beeld blijft

/** Aantallen per reden in woorden, bijvoorbeeld "3 gedronken, 1 weggegeven". */
export function corkSummary(bottles) {
  const known = Object.keys(REMOVE_REASONS);
  const count = (key) => bottles.filter((b) => (known.includes(b.status) ? b.status : 'other') === key).length;
  return known.map((key) => [count(key), LABELS[key] || REMOVE_REASONS[key].toLowerCase()])
    .filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(', ');
}

/** Rij kurkjes met de aantallen eronder; null als er nog niets is afgeboekt. type: soort wijn als de fles die zelf niet heeft. */
export function corkRow(bottles, { type } = {}) {
  const gone = bottles.filter((b) => b.status !== 'in_cellar');
  if (!gone.length) return null;
  // Gedronken eerst, zodat de kurken bij elkaar liggen.
  const sorted = [...gone.filter((b) => b.status === 'consumed'), ...gone.filter((b) => b.status !== 'consumed')];
  const rest = sorted.length - MAX_CORKS;
  return el('div', { class: 'corks' },
    el('div', { class: 'cork-row', 'aria-hidden': 'true' },
      sorted.slice(0, MAX_CORKS).map((b) => el('span', { class: b.status === 'consumed' ? `cork tint-${b.type || type || 'overig'}` : 'cork cork-other' })),
      rest > 0 ? el('span', { class: 'cork-rest', text: `+ ${rest}` }) : null),
    el('div', { class: 'small muted', text: corkSummary(gone) }));
}
