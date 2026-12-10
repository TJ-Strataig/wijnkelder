// AI-zekerheid per wijn (ai_confidence, 0-1): hoe zeker de AI is dat het de juiste wijn is.
// Gevuld bij toevoegen via AI-herkenning en bijgewerkt na elke AI-check. Gedeeld door Kelder en Wijnoverzicht.

export const CONFIDENCE_TITLE = 'AI-zekerheid: hoe zeker de AI is dat dit de juiste wijn is (bij de herkenning of de laatste AI-check)';

export const CONFIDENCE_FILTERS = [
  ['', 'AI-zekerheid: alles'],
  ['lt50', 'AI-zekerheid onder 50%'],
  ['lt70', 'AI-zekerheid onder 70%'],
  ['lt90', 'AI-zekerheid onder 90%'],
  ['gte70', 'AI-zekerheid 70% of hoger'],
  ['gte90', 'AI-zekerheid 90% of hoger'],
  ['none', 'Zonder AI-zekerheid'],
];

/** Zekerheid als heel percentage, of null als de AI (nog) geen oordeel heeft gegeven. */
export function confidencePct(w) {
  const c = w?.ai_confidence;
  return typeof c === 'number' && Number.isFinite(c) ? Math.round(c * 100) : null;
}

/** Badgekleur: groen vanaf 90%, neutraal 70-89%, oranje 50-69%, rood onder 50%. */
export function confidenceClass(pct) {
  if (pct === null) return '';
  return pct >= 90 ? 'ok' : pct >= 70 ? '' : pct >= 50 ? 'warn' : 'bad';
}

/** Past de wijn bij het gekozen zekerheidsfilter? Wijnen zonder percentage vallen buiten elk drempelfilter. */
export function confidenceMatches(w, filter) {
  if (!filter) return true;
  const pct = confidencePct(w);
  if (filter === 'none') return pct === null;
  if (pct === null) return false;
  const m = /^(lt|gte)(\d+)$/.exec(filter);
  if (!m) return true;
  return m[1] === 'lt' ? pct < Number(m[2]) : pct >= Number(m[2]);
}

/** Sorteren op zekerheid, laag naar hoog; wijnen zonder percentage achteraan. */
export function compareConfidence(a, b) {
  const pa = confidencePct(a), pb = confidencePct(b);
  if (pa === null && pb === null) return 0;
  if (pa === null) return 1;
  if (pb === null) return -1;
  return pa - pb;
}
