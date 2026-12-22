// "Nu opdrinken" op het startscherm: welke flessen gaan voor, en waarom. Rekent alleen met voorraad en drinkvensters, zonder AI.
import { drinkStatus } from './util.js';

const STATUS_ORDER = { soon: 0, past: 0, peak: 1, ok: 2 };

// Afstand in jaren tussen nu en het einde van het venster (eind december van dat jaar). Wat het dichtst bij zijn einde
// ligt gaat voor: een fles die nu afloopt wint het meest bij openen, meer dan een die al jaren over zijn hoogtepunt is.
const distance = (w, now) => {
  const until = w.drink_until || w.peak_until;
  const at = now.getFullYear() + (now.getMonth() + now.getDate() / 31) / 12;
  return until ? Math.abs(until + 1 - at) : 99;
};

export function drinkReason(w, now = new Date()) {
  const year = now.getFullYear();
  const status = drinkStatus(w, year)?.key;
  const until = w.drink_until || w.peak_until;
  if (status === 'past') return `Drinkvenster liep tot en met ${until}; niet langer bewaren`;
  if (status === 'soon') return until === year ? 'Drinkvenster eindigt dit jaar' : `Drinkvenster eindigt in ${until}`;
  if (status === 'peak') return `Nu op z'n best${until ? `, drinken tot en met ${until}` : ''}`;
  if (status === 'ok') return until ? `Kan nu, drinken tot en met ${until}` : 'Kan nu gedronken worden';
  if (status === 'young') return `Drinkbaar vanaf ${w.drink_from || w.peak_from}`;
  return '';
}

/** Wijnen op voorraad die nu open kunnen, de dringendste eerst. Te jonge wijnen en wijnen zonder venster doen niet mee. */
export function drinkNowOrder(wines, now = new Date()) {
  const year = now.getFullYear();
  return wines.filter((w) => w.bottles_in_cellar > 0)
    .map((w) => ({ wine: w, order: STATUS_ORDER[drinkStatus(w, year)?.key], distance: distance(w, now) }))
    .filter((x) => x.order !== undefined)
    .sort((a, b) => a.order - b.order || a.distance - b.distance || b.wine.bottles_in_cellar - a.wine.bottles_in_cellar
      || (b.wine.avg_rating || 0) - (a.wine.avg_rating || 0) || String(a.wine.name).localeCompare(String(b.wine.name), 'nl'));
}

/** Groepjes van `size`, met zo mogelijk verschillende wijntypes zolang een andere fles niet meer dan een jaar minder dringend is. */
export function drinkNowGroups(wines, { size = 3, now = new Date() } = {}) {
  const rest = drinkNowOrder(wines, now);
  const groups = [];
  while (rest.length) {
    const group = [rest.shift()];
    while (group.length < size && rest.length) {
      const types = new Set(group.map((x) => x.wine.type));
      const first = rest[0];
      const i = rest.findIndex((x) => !types.has(x.wine.type) && x.order === first.order && x.distance - first.distance <= 1);
      group.push(...rest.splice(Math.max(0, i), 1));
    }
    groups.push(group.map((x) => x.wine));
  }
  return groups;
}
