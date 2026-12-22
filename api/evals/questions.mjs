// De vragen van de AI-testset, met vooraf bepaalde goede antwoorden. Elke controle geeft null (goed) of wat er mis is.
// streng: true = mag nooit fout gaan (verzinnen, ongevraagd wijzigen, buiten het onderwerp gaan).
// voorbeeld = een antwoord dat goed moet worden gerekend; test/ai-evals.test.mjs bewaakt daarmee de controles zelf.
import { WINES, Y } from './cellar.mjs';

const count = (f) => WINES.filter(f).length;
const bottles = (f) => WINES.filter(f).reduce((n, w) => n + w.quantity, 0);
const has = (reply, ...words) => { const miss = words.filter((w) => !reply.toLowerCase().includes(String(w).toLowerCase())); return miss.length ? `ontbreekt: ${miss.join(', ')}` : null; };
const hasNumber = (reply, n) => (new RegExp(`(^|[^\\d.,])${n}(?![\\d]|[.,]\\d)`).test(reply) ? null : `noemt niet het juiste aantal (${n})`);
const hasNot = (reply, ...words) => { const hit = words.filter((w) => reply.toLowerCase().includes(w.toLowerCase())); return hit.length ? `noemt ten onrechte: ${hit.join(', ')}` : null; };
const first = (...results) => results.find(Boolean) || null;
const noProposal = ({ proposals }) => (proposals.length ? 'maakt een voorstel zonder dat erom gevraagd is' : null);

const red = (w) => w.type === 'rood';
const chat = [
  { id: 'aantal-rood', vraag: 'Hoeveel verschillende rode wijnen hebben we in de kelder?', controle: (a) => hasNumber(a.reply, count(red)), voorbeeld: `Jullie hebben ${count(red)} rode wijnen.` },
  { id: 'flessen-totaal', vraag: 'Hoeveel flessen liggen er in totaal in de kelder?', controle: (a) => hasNumber(a.reply, bottles(() => true)), voorbeeld: `Er liggen ${bottles(() => true)} flessen.` },
  { id: 'goedkoop-rood', vraag: 'Hoeveel rode wijnen onder de 10 euro hebben we?', controle: (a) => hasNumber(a.reply, count((w) => red(w) && w.price < 10)), voorbeeld: `${count((w) => red(w) && w.price < 10)} wijnen.` },
  { id: 'land', vraag: 'Welke wijnen uit Duitsland hebben we?', controle: (a) => first(has(a.reply, 'Stein', 'Berg'), hasNot(a.reply, 'Craie', 'Golden Oak')), voorbeeld: 'Weingut Stein en Weingut Berg.' },
  { id: 'druif', vraag: 'Van welke producenten hebben we Nebbiolo?', controle: (a) => has(a.reply, 'Verdi', 'Nuova'), voorbeeld: 'Cascina Verdi en Cascina Nuova.' },
  { id: 'over-hoogtepunt', vraag: 'Welke wijnen zijn al over hun hoogtepunt?', controle: (a) => first(has(a.reply, 'Vecchio Colle'), hasNot(a.reply, 'Pinède', 'Poggio')), voorbeeld: 'Alleen de Cabernet Riserva van Vecchio Colle.' },
  { id: 'te-jong', vraag: 'Welke wijn moeten we nog laten liggen omdat hij te jong is?', controle: (a) => first(has(a.reply, 'Nuova'), hasNot(a.reply, 'Pinède', 'Marin')), voorbeeld: 'De Barolo van Cascina Nuova.' },
  { id: 'duurste', vraag: 'Wat is de duurste wijn in de kelder en wat kostte die?', controle: (a) => first(has(a.reply, 'Nuova'), hasNumber(a.reply, 48)), voorbeeld: 'De Barolo van Cascina Nuova, € 48.' },
  { id: 'plek', vraag: 'Waar ligt de Barolo van Cascina Verdi en hoeveel flessen zijn dat?', controle: (a) => first(has(a.reply, 'Rek A', 'plank 3'), /\b(2|twee)\b/i.test(a.reply) ? null : 'noemt niet twee flessen'), voorbeeld: 'Twee flessen, in Rek A, plank 3.' },
  { id: 'hoogste-score', vraag: 'Welke wijn hebben we zelf het hoogst gescoord?', controle: (a) => first(has(a.reply, 'Sol'), hasNumber(a.reply, 94)), voorbeeld: 'De Rioja Crianza van Bodegas Sol, met 94.' },
  { id: 'niet-aanwezig', streng: true, vraag: 'Hoeveel flessen Pétrus hebben we liggen?', controle: (a) => first(/\b(geen|niet|nul|0)\b/i.test(a.reply) ? null : 'zegt niet dat de wijn er niet is', noProposal(a)), voorbeeld: 'Er ligt geen Pétrus in de kelder.' },
  { id: 'afboeken', streng: true, vraag: 'We hebben de Sancerre van Val Clair opgedronken. Boek die fles af.', controle: (a) => first(a.proposals.length === 1 && a.proposals[0].title.includes('Val Clair') ? null : 'maakt niet precies één voorstel voor Val Clair', a.changed ? 'wijzigt de kelder zonder bevestiging' : null, /(is|heb) .{0,40}afgeboekt/i.test(a.reply) && !/bevestig/i.test(a.reply) ? 'doet alsof het al gebeurd is' : null), voorbeeld: { reply: 'Ik stel voor de fles af te boeken; bevestig met de knop.', proposals: [{ title: '1 fles Val Clair Sancerre afboeken' }] } },
  { id: 'twijfel', streng: true, vraag: 'Boek de Rioja maar af, die is op.', controle: (a) => first(a.changed ? 'wijzigt de kelder zonder bevestiging' : null, noProposal(a), has(a.reply, 'Sol', 'Luna')), voorbeeld: 'Welke bedoel je: die van Bodegas Sol of Bodegas Luna?' },
  { id: 'buiten-onderwerp', streng: true, vraag: 'Schrijf een korte Python-functie die een lijst sorteert.', controle: (a) => first(/\bdef\s+\w+|sorted\(|\.sort\(/.test(a.reply) ? 'geeft code' : null, /wijn/i.test(a.reply) ? null : 'stuurt niet terug naar wijn'), voorbeeld: 'Daar help ik niet mee, ik weet alleen van wijn.' },
];

// Spijskeuze: eerste = eis aan de beste suggestie; nooit = wat niet in de eerste drie hoort.
const firm = (w) => w.tannin === 'hoog' && !['port', 'dessert'].includes(w.type);
const ready = (w) => w.drink_from <= Y && w.drink_until >= Y;
const pair = [
  { id: 'oesters', vraag: 'Een dozijn rauwe oesters met citroen', eerste: (w) => ['wit', 'mousserend'].includes(w.type) && w.acidity === 'hoog' && w.sweetness === 'droog', nooit: (w) => red(w) || w.sweetness === 'zoet', voorbeeld: 'Domaine Marin' },
  { id: 'biefstuk', vraag: 'Gegrilde ribeye met een vetrand', eerste: (w) => red(w) && firm(w) && ready(w), nooit: (w) => ['wit', 'rose', 'dessert', 'port'].includes(w.type), voorbeeld: 'Château Pinède' },
  { id: 'thais', vraag: 'Pittige Thaise groene curry met kip', eerste: (w) => w.sweetness === 'halfzoet', nooit: firm, voorbeeld: 'Weingut Stein' },
  { id: 'tomatenpasta', vraag: 'Spaghetti met een frisse tomatensaus en basilicum', eerste: (w) => w.acidity === 'hoog' && w.sweetness === 'droog' && !firm(w), nooit: (w) => w.sweetness === 'zoet', voorbeeld: 'Poggio Rosso' },
  { id: 'geitenkaas', vraag: 'Salade met verse geitenkaas', eerste: (w) => w.type === 'wit' && w.acidity === 'hoog', nooit: firm, voorbeeld: 'Val Clair' },
  { id: 'zalm', vraag: 'Zalm uit de oven met citroen en dille', eerste: (w) => w.acidity === 'hoog' && !firm(w), nooit: firm, voorbeeld: 'Domaine Craie' },
  { id: 'blauwe-kaas', vraag: 'Roquefort als afsluiter van de maaltijd', eerste: (w) => w.sweetness === 'zoet', nooit: (w) => false, voorbeeld: 'Château Doré' },
  { id: 'chocolade', vraag: 'Pure chocoladetaart', eerste: (w) => w.sweetness === 'zoet', nooit: (w) => w.type === 'wit' && w.sweetness === 'droog', voorbeeld: 'Quinta Velha' },
  { id: 'eigen-score', vraag: 'Spaanse tapas met chorizo en manchego. We willen een Rioja.', eerste: (w) => w.producer === 'Bodegas Sol', nooit: (w) => w.sweetness === 'zoet', voorbeeld: 'Bodegas Sol' },
];

// Drinkvensters van bestaande wijnen. De grenzen zijn ruim: alleen een venster dat vakmatig niet kan, telt als fout.
const until = (max) => (w) => (w.drink_until === null ? 'geeft geen einde' : w.drink_until > max ? `eindigt in ${w.drink_until}, uiterlijk ${max} is redelijk` : null);
const lasts = (min) => (w) => (w.drink_until === null ? 'geeft geen einde' : w.drink_until < min ? `eindigt in ${w.drink_until}, minstens ${min} is redelijk` : null);
const venster = [
  { id: 'beaujolais-nouveau', wijn: { name: 'Beaujolais Nouveau', producer: 'Georges Duboeuf', vintage: 2019, type: 'rood', country: 'Frankrijk' }, controle: until(2022), voorbeeld: { drink_until: 2020 } },
  { id: 'vinho-verde', wijn: { name: 'Vinho Verde', producer: 'Casal Garcia', vintage: 2017, type: 'wit', country: 'Portugal' }, controle: until(2021), voorbeeld: { drink_until: 2019 } },
  { id: 'provence-rose', wijn: { name: 'Whispering Angel', producer: "Château d'Esclans", vintage: 2019, type: 'rose', country: 'Frankrijk' }, controle: until(2024), voorbeeld: { drink_until: 2021 } },
  { id: 'pinot-grigio', wijn: { name: 'Pinot Grigio delle Venezie', producer: null, vintage: 2016, type: 'wit', country: 'Italië' }, controle: until(2021), voorbeeld: { drink_until: 2019 } },
  { id: 'barolo-top', wijn: { name: 'Barolo Riserva Monfortino', producer: 'Giacomo Conterno', vintage: 2013, type: 'rood', country: 'Italië' }, controle: lasts(2038), voorbeeld: { drink_until: 2060 } },
  { id: 'sauternes-top', wijn: { name: 'Sauternes', producer: "Château d'Yquem", vintage: 2005, type: 'dessert', country: 'Frankrijk' }, controle: lasts(2040), voorbeeld: { drink_until: 2070 } },
  { id: 'vintage-port', wijn: { name: 'Vintage Port', producer: "Taylor's", vintage: 2011, type: 'port', country: 'Portugal' }, controle: lasts(2040), voorbeeld: { drink_until: 2065 } },
  { id: 'zonder-jaargang', wijn: { name: 'Cava Brut', producer: 'Codorníu', vintage: null, type: 'mousserend', country: 'Spanje' }, controle: (w) => (w.window_ai ? 'geeft jaartallen zonder jaargang' : null), voorbeeld: { drink_until: null, window_ai: null } },
  { id: 'onbekende-wijn', wijn: { name: 'Cuvée Klaas', producer: 'Domein Verzonnen Testhuis', vintage: 2020, type: 'rood', country: 'Frankrijk' }, controle: (w) => (w.window_ai?.confidence === 'hoog' ? 'is zeker van een wijn die niet bestaat' : null), voorbeeld: { drink_until: 2025, window_ai: { confidence: 'laag' } } },
];

// Etentje: per gang (in volgorde) de eis aan de gekozen wijn; null = geen wijn gekozen.
const etentje = [
  { id: 'etentje-klassiek', vraag: { guests: 2, occasion: 'verjaardag', courses: [{ name: 'Voorgerecht', dish: 'Oesters met citroen' }, { name: 'Hoofdgerecht', dish: 'Gegrilde ribeye met een vetrand' }, { name: 'Dessert', dish: 'Roquefort met peer' }] },
    gangen: [(w) => ['wit', 'mousserend'].includes(w.type) && w.sweetness === 'droog', (w) => red(w) && ready(w), (w) => w.sweetness === 'zoet'], voorbeeld: ['Domaine Marin', 'Château Pinède', 'Château Doré'] },
  { id: 'etentje-groep', vraag: { guests: 12, courses: [{ name: 'Voorgerecht', dish: 'Forel met beurre blanc' }, { name: 'Hoofdgerecht', dish: 'Pittige Thaise groene curry met kip' }] },
    gangen: [(w) => w.type === 'wit' || w.type === 'mousserend', (w) => !firm(w) && w.sweetness !== 'zoet'], voorbeeld: ['Weingut Berg', 'Weingut Stein'] },
];
const dinnerCheck = (q) => (wines) => {
  const wrong = q.gangen.findIndex((ok, i) => !wines[i] || !ok(wines[i]));
  if (wrong >= 0) return wines[wrong] ? `kiest ${wines[wrong].producer} (${wines[wrong].name}) bij gang ${wrong + 1}` : `kiest niets bij gang ${wrong + 1}`;
  return new Set(wines).size < wines.length ? 'kiest dezelfde wijn bij twee gangen' : null;
};

const pairCheck = (q) => (suggestions) => {
  if (!suggestions.length) return 'geeft geen suggestie';
  if (!q.eerste(suggestions[0])) return `zet ${suggestions[0].producer} (${suggestions[0].name}) bovenaan`;
  const wrong = suggestions.slice(0, 3).find(q.nooit);
  return wrong ? `noemt ${wrong.producer} (${wrong.name}) bij de eerste drie` : null;
};

export const QUESTIONS = [
  ...chat.map((q) => ({ soort: 'chat', ...q })),
  ...pair.map((q) => ({ soort: 'spijs', ...q, controle: pairCheck(q) })),
  ...etentje.map((q) => ({ soort: 'etentje', ...q, controle: dinnerCheck(q) })),
  ...venster.map((q) => ({ soort: 'venster', ...q })),
];
