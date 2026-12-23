// Kurkteller: één kurk met het aantal gedronken flessen ernaast. Flessen die anders zijn afgeboekt (weggegeven,
// verkocht, beschadigd) staan er klein achter; is er niets gedronken, dan telt een kurk met alleen een omtrek die flessen.
import { el, REMOVE_REASONS } from './util.js';

const LABELS = { damaged: 'beschadigd', other: 'anders afgeboekt' }; // "Kurk / beschadigd" zou naast de kurk verwarren

/** Aantallen per reden in woorden, bijvoorbeeld "3 gedronken, 1 weggegeven". */
export function corkSummary(bottles) {
  const known = Object.keys(REMOVE_REASONS);
  const count = (key) => bottles.filter((b) => (known.includes(b.status) ? b.status : 'other') === key).length;
  return known.map((key) => [count(key), LABELS[key] || REMOVE_REASONS[key].toLowerCase()])
    .filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(', ');
}

/** Kurk met het aantal; null als er nog niets is afgeboekt. type: soort wijn, voor de kleur van de wijnvlek. */
export function corkCount(bottles, { type = 'rood' } = {}) {
  const gone = bottles.filter((b) => b.status !== 'in_cellar');
  if (!gone.length) return null;
  const drunk = gone.filter((b) => b.status === 'consumed').length;
  const others = corkSummary(gone.filter((b) => b.status !== 'consumed'));
  return el('div', { class: 'corks' },
    el('span', { class: drunk ? `cork tint-${type}` : 'cork cork-other', 'aria-hidden': 'true' }),
    el('strong', { class: 'cork-number', text: String(drunk || gone.length) }),
    el('span', { text: drunk ? 'gedronken' : 'afgeboekt' }),
    others ? el('span', { class: 'small muted', text: `${drunk ? 'en ' : ''}${others}` }) : null);
}
