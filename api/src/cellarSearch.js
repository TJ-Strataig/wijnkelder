// Zoeken in de kelderlijst (rijen uit WINE_LIST_SQL), gedeeld door de Sommelier-chat en de Claude-koppeling.
import { drinkStatus } from './drinkStatus.js';

export const parse = (v, fallback) => { if (!v) return fallback; try { return JSON.parse(v); } catch { return fallback; } };
export const plain = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export const SORTS = ['naam', 'producent', 'jaargang_oud', 'jaargang_jong', 'drinken_voor', 'toegevoegd_nieuw', 'score', 'flessen'];
const SORTERS = {
  naam: (x, y) => (x.name || '').localeCompare(y.name || '', 'nl'),
  producent: (x, y) => (x.producer || '').localeCompare(y.producer || '', 'nl'),
  jaargang_oud: (x, y) => (x.vintage || 9999) - (y.vintage || 9999),
  jaargang_jong: (x, y) => (y.vintage || 0) - (x.vintage || 0),
  drinken_voor: (x, y) => (x.drink_until || x.peak_until || 9999) - (y.drink_until || y.peak_until || 9999),
  toegevoegd_nieuw: (x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')),
  score: (x, y) => (y.avg_rating || 0) - (x.avg_rating || 0),
  flessen: (x, y) => (y.bottles_in_cellar || 0) - (x.bottles_in_cellar || 0),
  prijs_laag: (x, y) => (bottlePrice(x) ?? Infinity) - (bottlePrice(y) ?? Infinity) || 0,
  prijs_hoog: (x, y) => (bottlePrice(y) ?? -1) - (bottlePrice(x) ?? -1),
};

// Gemiddelde prijs per fles in de kelder: betaald waar bekend, anders de prijsindicatie. Null als er niets bekend is.
export function bottlePrice(w) {
  const priced = (w.bottles_in_cellar || 0) - (w.bottles_without_value || 0);
  return priced > 0 ? w.estimated_value / priced : w.estimated_price ?? null;
}

// Volledige zoektekst, inclusief gerechten, beschrijving en eigen notities.
export const fullText = (w) => [w.name, w.producer, w.country, w.region, w.appellation, w.vintage, ...parse(w.grapes, []), ...parse(w.food_pairings, []), w.description, w.notes];
// Alleen wat de wijn ís: een beschrijving die Barolo noemt, maakt een wijn nog geen Barolo.
export const identityText = (w) => [w.name, w.producer, w.country, w.region, w.appellation, w.vintage, w.type, ...parse(w.grapes, [])];

export function searchCellar(rows, a, { text = fullText, year } = {}) {
  const words = plain(a.tekst).split(/\s+/).filter(Boolean);
  const statuses = a.drinkstatus ? [a.drinkstatus].flat() : null;
  return rows.filter((w) => {
    if (!a.ook_zonder_flessen && !w.bottles_in_cellar) return false;
    if (a.type && w.type !== a.type) return false;
    if (a.land && !plain(w.country).includes(plain(a.land))) return false;
    if (a.streek && !plain(`${w.region} ${w.appellation}`).includes(plain(a.streek))) return false;
    if (a.druif && !parse(w.grapes, []).some((g) => plain(g).includes(plain(a.druif)))) return false;
    if (statuses && !statuses.includes(drinkStatus(w, year))) return false;
    if (a.jaargang_van && !(w.vintage >= a.jaargang_van)) return false;
    if (a.jaargang_tot && !(w.vintage && w.vintage <= a.jaargang_tot)) return false;
    if (a.prijs_van != null || a.prijs_tot != null) {
      const price = bottlePrice(w);
      if (price === null || price < (a.prijs_van ?? 0) || price > (a.prijs_tot ?? Infinity)) return false;
    }
    if (words.length) {
      const hay = plain(text(w).join(' '));
      if (!words.every((x) => hay.includes(x))) return false;
    }
    return true;
  }).sort(SORTERS[a.sorteer] || SORTERS.drinken_voor);
}
