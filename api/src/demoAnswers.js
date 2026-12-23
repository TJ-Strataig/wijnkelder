// Voorbeeldantwoorden voor de AI-functies in de demo. Er gaat niets naar een AI en foto's van bezoekers worden niet gelezen.
import { HttpError, json, readJson, str, num } from './util.js';
import { PROVIDERS, USER_MODELS, sanitizeRecognition } from './ai.js';
import { cellarContext, GLASSES_PER_BOTTLE } from './sommelier.js';
import { cellarContext as scanContext } from './scan.js';
import { drinkStatus, currentYear } from './drinkStatus.js';

const list = (v) => { try { return JSON.parse(v || '[]'); } catch { return []; } };
const title = (w) => [w.producer, w.name, w.vintage].filter(Boolean).join(' ');
const PRIORITY = ['snel_drinken', 'op_zijn_best', 'kan_nu', 'over_hoogtepunt', 'te_jong'];

// Welke wijntypes passen bij een gerecht: genoeg voor een geloofwaardig voorbeeld, geen echte AI.
const STYLES = [
  [/chocola|blauwe kaas|roquefort|stilton/i, ['port', 'dessert']],
  [/dessert|taart|toetje|\bijs\b|crème|tiramisu|\bappel|\bfruit\b/i, ['dessert', 'port']],
  [/oester|borrel|hapje|aperitief|kaviaar/i, ['mousserend', 'versterkt', 'wit']],
  [/vis|zalm|tarbot|kabeljauw|garna|kreeft|mossel|sushi|coquille|salade|geitenkaas|asperge|kip|curry|soep/i, ['wit', 'rose', 'mousserend']],
];
const stylesFor = (dish) => STYLES.find(([re]) => re.test(dish || ''))?.[1] || ['rood'];

function ranked(wines, types) {
  const year = currentYear();
  const rank = (w) => PRIORITY.indexOf(drinkStatus(w, year));
  return wines.filter((w) => !types || types.includes(w.type))
    .sort((a, b) => (types ? types.indexOf(a.type) - types.indexOf(b.type) : 0) || rank(a) - rank(b) || (b.avg_rating || 0) - (a.avg_rating || 0));
}

const reason = (w, dish) => {
  const status = { snel_drinken: 'Deze fles moet binnenkort open', op_zijn_best: 'Deze wijn is nu op zijn best', kan_nu: 'Deze wijn is goed op dronk', over_hoogtepunt: 'Deze wijn is over het hoogtepunt, dus wacht niet langer', te_jong: 'Deze wijn is nog jong' }[drinkStatus(w)] || 'Deze wijn is op dronk';
  const taste = list(w.food_pairings)[0];
  return `${status}${w.avg_rating ? ` en scoorde eerder ${Math.round(w.avg_rating)} punten` : ''}. ${dish ? `De stijl sluit aan bij ${dish}.` : taste ? `Lekker bij ${taste.toLowerCase()}.` : ''}`.trim();
};
const serve = (w) => ({ rood: 'Serveer op 16 à 18 °C; een halfuur open laten staan helpt.', port: 'Serveer op 16 à 18 °C, in kleine glazen.' }[w.type] || 'Serveer gekoeld, op 8 à 11 °C.');

export async function tonight(req, env) {
  const body = await readJson(req, 5000);
  const dish = str(body.dish, { max: 200 });
  const { wines } = await cellarContext(env);
  const used = new Set();
  const take = (candidates) => { const w = candidates.find((x) => !used.has(x.id)); if (w) used.add(w.id); return w; };
  const types = dish ? stylesFor(dish) : null;
  const open = take(ranked(wines, types).filter((w) => drinkStatus(w) === 'snel_drinken'));
  const safe = take(ranked(wines, types).filter((w) => drinkStatus(w) === 'op_zijn_best').sort((a, b) => (b.avg_rating || 0) - (a.avg_rating || 0)));
  const surprise = take(wines.filter((w) => !w.avg_rating && !['te_jong', 'over_hoogtepunt'].includes(drinkStatus(w))));
  const picks = [['veilig', safe], ['verrassing', surprise], ['nu-open', open]].filter(([, w]) => w)
    .map(([role, wine]) => ({ role, wine, reason: reason(wine, role === 'verrassing' ? null : dish), serve: serve(wine) }));
  return json({ summary: `Voorbeeldadvies: ${dish ? `drie flessen uit deze kelder bij ${dish}` : 'drie flessen uit deze kelder voor vanavond'}.`, picks });
}

export async function dinner(req, env) {
  const body = await readJson(req, 10_000);
  const guests = num(body.guests, { min: 1, max: 50, int: true });
  if (!guests) throw new HttpError(400, 'Vul in met hoeveel personen jullie zijn (1 tot en met 50).');
  const courses = (Array.isArray(body.courses) ? body.courses : []).slice(0, 6)
    .map((c, i) => ({ name: str(c?.name, { max: 60 }) || `Gang ${i + 1}`, dish: str(c?.dish, { max: 200 }) })).filter((c) => c.dish);
  if (!courses.length) throw new HttpError(400, 'Vul bij minstens één gang in wat jullie eten.');
  const { wines } = await cellarContext(env);
  const bottles = Math.ceil(guests / GLASSES_PER_BOTTLE);
  const used = new Set();
  const menu = courses.map((c) => {
    const options = ranked(wines, stylesFor(c.dish)).filter((w) => !used.has(w.id) && drinkStatus(w) !== 'te_jong');
    const wine = options.find((w) => w.bottles >= bottles) || options[0];
    if (!wine) return { ...c, wine: null, reason: 'Hier past in deze kelder geen wijn meer bij.' };
    used.add(wine.id);
    const planned = Math.min(bottles, wine.bottles);
    return { ...c, wine, bottles: planned, short: bottles - planned, reason: reason(wine, c.dish), serve: serve(wine) };
  });
  return json({ summary: 'Voorbeeldmenu: per gang een andere wijn uit deze kelder, met de flessen die nu op dronk zijn voorop.', guests, bottles, courses: menu });
}

export async function pair(req, env) {
  const dish = str((await readJson(req, 5000)).dish, { max: 200, required: true, name: 'Gerecht' });
  const { wines } = await cellarContext(env);
  const suggestions = ranked(wines, stylesFor(dish)).filter((w) => drinkStatus(w) !== 'te_jong').slice(0, 4)
    .map((w, i) => ({ wine_id: w.id, score: 94 - i * 6, reason: reason(w, dish), serving_tip: serve(w) }));
  return json({ summary: `Voorbeeldadvies bij ${dish}: deze flessen uit de kelder passen het best.`, suggestions });
}

export async function dishes(req, env) {
  const id = str((await readJson(req, 10_000)).wine_id, { max: 60, required: true, name: 'wine_id' });
  const w = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  return json({
    dishes: list(w.food_pairings).map((name) => ({ name, why: `Past bij de stijl van deze ${w.type === 'wit' ? 'witte' : ''} wijn uit ${w.region}.`.replace('  ', ' ') })),
    avoid: w.type === 'rood' ? ['Witvis', 'Oesters'] : ['Zwaar gestoofd vlees'],
  });
}

export async function chat(req, env) {
  const body = req.headers.get('Content-Length') > 100_000 ? null : await readJson(req, 100_000).catch(() => null);
  const text = str(body?.text, { max: 2000 }) || '';
  const { wines } = await cellarContext(env);
  const line = (w) => `- **${title(w)}** (${w.bottles} ${w.bottles === 1 ? 'fles' : 'flessen'})`;
  const answer = (reply, tool) => json({ reply: `${reply}\n\nDit is een voorbeeldantwoord in de demo. In de echte app denkt de sommelier mee met elke vraag.`, actions: tool ? [{ tool }] : [], refused: false });
  if (!body || body.image) return answer('In de echte app lees ik je foto: een etiket herken ik en zet ik klaar voor de kelder, en van een wijnkaart kies ik wat bij je past. Je foto is nu niet bewaard.');
  if (/snel|opdrinken|over.*hoogtepunt|drinkvenster/i.test(text)) return answer(`Deze flessen gaan voor:\n${ranked(wines).filter((w) => ['snel_drinken', 'over_hoogtepunt'].includes(drinkStatus(w))).slice(0, 5).map(line).join('\n')}`, 'drinkvensters');
  if (/wachtrij/i.test(text)) return answer('Er staat één wijn klaar om te beoordelen: **Vin de Démonstration**. Je vindt hem onder Toevoegen → Bulk → Beoordelen.', 'wachtrij_status');
  if (/\b(kopen|te koop|koop)\b/i.test(text)) return answer('In de echte app zoek ik dan een passende wijn bij wijnwinkels, met de prijs en een link naar de winkel. In de demo zoek ik niet op internet.');
  const found = wines.filter((w) => [w.name, w.producer, w.region, w.type, ...list(w.grapes)].some((v) => v && v.length > 3 && text.toLowerCase().includes(v.toLowerCase())));
  if (found.length) return answer(`Ja, die ligt er. Dit vond ik in de kelder:\n${found.slice(0, 5).map(line).join('\n')}`, 'zoek_kelder');
  return answer(`Voor vanavond zou ik hieruit kiezen:\n${ranked(wines, stylesFor(text)).filter((w) => drinkStatus(w) === 'op_zijn_best').slice(0, 3).map(line).join('\n')}`, 'kies_vanavond');
}

const exampleLabel = () => {
  const year = currentYear();
  return sanitizeRecognition({
    name: 'Cuvée Voorbeeld', producer: 'Domaine de l’Exemple', vintage: year - 3, type: 'rood', country: 'Frankrijk', region: 'Rhône', appellation: 'Côtes du Rhône Villages',
    grapes: ['Grenache', 'Syrah'], alcohol: 14, volume_ml: 750, sweetness: 'droog', body: 'vol', tannin: 'medium', acidity: 'medium',
    drink_from: year - 1, drink_until: year + 4, peak_from: year, peak_until: year + 2, window_confidence: 'hoog', development: 'Wordt de komende jaren ronder.',
    serving_temp: '16-18 °C', decant_minutes: 30, food_pairings: ['Stoofvlees', 'Ratatouille', 'Harde kaas'],
    description: 'Voorbeeld van een herkenning in de demo: je eigen foto is niet gelezen. Rijp rood fruit, kruiden en zachte tannine.',
    estimated_price_eur: 13, estimated_price_min_eur: 11, estimated_price_max_eur: 16, confidence: 0.94,
  });
};

export const recognize = () => json({ wine: exampleLabel() });

export async function scan(req, env) {
  const wine = exampleLabel();
  return json({
    wine, summary: 'Voorbeeld van een oordeel in de demo; je eigen foto is niet gelezen. Een gulle, kruidige rode wijn uit de zuidelijke Rhône.',
    expect: 'Rijp rood fruit, tijm en een vleugje peper, met een zachte afdronk.', aromas: ['kers', 'tijm', 'zwarte peper', 'zoethout'],
    quality: { score: 7, label: 'goed', why: 'Veel fruit en een goede balans voor deze prijsklasse.' },
    value: { verdict: 'goede koop', why: 'Vergelijkbare wijnen kosten vaak iets meer.' },
    producer_note: null, vintage_note: null, drink_now: 'nu drinken', advice: 'kopen', advice_why: 'Lekker bij stoofvlees en nu al op dronk.',
    answer: null, watch_out: null, shelf_price: null, store: null, question: null, cellar: await scanContext(env, wine),
  });
}

export function restaurant() {
  const row = (name, producer, age, type, price, fit, why, known = null) => ({ name, producer, vintage: currentYear() - age, type, price, by_glass: false, known: !!known, known_note: known, fit, reason: why });
  return json({
    summary: 'Voorbeeld van een gelezen wijnkaart in de demo; je eigen foto is niet gelezen. De Rioja past het best bij jullie smaak en is eerlijk geprijsd.',
    wines: [
      row('Reserva', 'Bodegas Ejemplo', 9, 'rood', 46, 92, 'Jullie gaven deze wijn eerder hoge scores.', 'Eerder gemiddeld 90 punten'),
      row('Chianti Classico', 'Tenuta Campione', 4, 'rood', 38, 84, 'Fris en soepel, past bij veel gerechten.', 'Eerder 87 punten'),
      row('Sancerre', 'Domaine de la Démo', 2, 'wit', 44, 71, 'Mooi bij vis, wat duur op deze kaart.', 'Eerder 89 punten'),
      row('Merlot', 'Huiswijn', 1, 'rood', 26, 42, 'Prima, maar weinig karakter voor deze prijs.'),
    ],
    top3: ['Reserva', 'Chianti Classico', 'Sancerre'], avoid: ['De huiswijn per fles'],
  });
}

export async function review(req, env) {
  const id = str((await readJson(req, 5000)).wine_id, { max: 60, required: true, name: 'wine_id' });
  const w = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  const food = list(w.food_pairings);
  return json({
    wine_id: w.id, model: 'claude-sonnet-5-6', effort: 'medium', photos: 1, confidence: 0.95,
    note: 'Voorbeeld van een AI-check in de demo: de gegevens kloppen, met twee kleine aanvullingen.',
    changes: [
      { field: 'food_pairings', from: food, to: [...food, 'Kaasplank'] },
      { field: 'development', from: w.development, to: 'Is nu mooi open en wordt de komende jaren zachter en complexer.' },
    ],
    window_confidence: 'hoog', window_confirmed: !!w.window_confirmed_at,
  });
}

export function aiSettings() {
  const { label } = PROVIDERS.anthropic, models = USER_MODELS;
  return json({
    providers: { anthropic: { label, models } }, models, env_fallback: false, can_edit: false,
    active: { provider: 'anthropic', model: models[0].id, effort: models[0].default_effort, efforts: {}, source: 'server', key_hint: null, updated_at: null, updated_by: null },
  });
}
