// Drinkplan: verdeelt de flessen die eerst op moeten over de komende maanden. Rekent alleen met voorraad en drinkvensters, zonder AI.
import { drinkNowOrder } from './drinkNow.js';

export const PLAN_MONTHS = [3, 6, 12];
const START_NEXT_MONTH_AFTER = 20; // daarna is deze maand bijna om

/** De maanden van het plan als { year, month } (month 0-11). */
export function planMonths(count, now = new Date()) {
  const first = now.getMonth() + (now.getDate() > START_NEXT_MONTH_AFTER ? 1 : 0);
  return Array.from({ length: count }, (_, i) => { const d = new Date(now.getFullYear(), first + i, 1); return { year: d.getFullYear(), month: d.getMonth() }; });
}

/** Gemiddeld aantal gedronken flessen per maand over de laatste drie hele maanden; null als er niets gedronken is. */
export function usualPace(consumedPerMonth = [], now = new Date()) {
  const labels = [1, 2, 3].map((i) => { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  const total = consumedPerMonth.filter((m) => labels.includes(m.label)).reduce((s, m) => s + m.n, 0);
  return total ? Math.max(1, Math.round(total / 3)) : null;
}

/**
 * Per maand hooguit `perMonth` flessen. Volgorde: wat het dichtst bij het einde van zijn venster ligt gaat voor; daarbinnen
 * wisselen types af en komt een wijn waarvan nog geen fles is ingepland eerst. Dezelfde wijn staat hooguit één keer per maand.
 * Er wordt nooit meer ingepland dan er op voorraad is, en geen wijn vóór het begin van zijn venster.
 */
export function buildPlan(wines, { months = 3, perMonth = 4, now = new Date() } = {}) {
  const stock = wines.filter((w) => w.bottles_in_cellar > 0);
  const list = planMonths(months, now);
  const lastYear = list.at(-1).year;
  // Wijnen die pas volgend jaar drinkbaar worden doen mee vanaf dat jaar.
  const known = new Map(drinkNowOrder(stock, now).map((x) => [x.wine.id, x]));
  for (const x of drinkNowOrder(stock, new Date(lastYear, 0, 1))) if (!known.has(x.wine.id)) known.set(x.wine.id, x);
  const pool = [...known.values()].map((x) => ({ ...x, left: x.wine.bottles_in_cellar, planned: 0 }));
  const plan = list.map(({ year, month }) => {
    const picks = [];
    const types = new Set();
    while (picks.length < perMonth) {
      const best = pool.filter((x) => x.left > 0 && !picks.includes(x) && (x.wine.drink_from || x.wine.peak_from || 0) <= year)
        .sort((a, b) => a.order - b.order || a.distance - b.distance || types.has(a.wine.type) - types.has(b.wine.type) || a.planned - b.planned)[0];
      if (!best) break;
      picks.push(best); types.add(best.wine.type); best.left--; best.planned++;
    }
    return { year, month, wines: picks.map((x) => x.wine) };
  });
  // Flessen die al over hun venster zijn of er tijdens dit plan overheen gaan.
  const due = pool.filter((x) => { const until = x.wine.drink_until || x.wine.peak_until; return until && (until < lastYear || (until === lastYear && list.at(-1).month === 11)); });
  const dueBottles = due.reduce((s, x) => s + x.wine.bottles_in_cellar, 0);
  const duePlanned = due.reduce((s, x) => s + x.planned, 0);
  return { months: plan, due: dueBottles, duePlanned, neededPace: Math.ceil(dueBottles / months), withoutWindow: stock.filter((w) => !(w.drink_from || w.drink_until || w.peak_from || w.peak_until)).length };
}
