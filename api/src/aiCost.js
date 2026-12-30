// Wat de AI kost: elk antwoord van Anthropic meldt het verbruik; hier wordt dat omgerekend naar dollars, per dag en per
// gebruiker en functie opgeteld en getoetst aan het dagbudget. Alles staat centraal: één sleutel voor alle wijnkelders.
//
// De tellers staan in rate_limits (geen migratie nodig): "k:b:…" = bedrag in miljoensten van een dollar, "k:n:…" = aantal keer.
import { HttpError, json, readJson, num, getSetting, setSetting, logActivity } from './util.js';
import { gdb } from './tenant.js';
import { isOwner } from './auth.js';

const PREFIX = 'k:';
export const COST_DAYS = 30;       // zo ver kijkt het overzicht terug
export const COST_KEEP_DAYS = 35;  // daarna ruimt de cron de tellers op
export const DEFAULT_BUDGET = 3;   // dollar per dag voor iedereen samen, tot de hoofdbeheerder iets anders kiest
export const DEFAULT_PERSON = 1;   // dollar per dag per persoon; geldt niet voor de hoofdbeheerder
const AUTOMATIC = 'automatisch';   // zonder gebruiker, zoals de wekelijkse wijntip
const BUDGET = { min: 0.5, max: 100 };
const PERSON = { min: 0.1, max: 100 };

// Dollar per miljoen tokens (platform.claude.com/docs/en/about-claude/pricing, 23-12-2026).
// cache_read = hergebruikte tekst; tekst bewaren voor hergebruik (5 minuten) kost 1,25 keer de gewone invoer.
const PRICES = {
  'claude-sonnet-5-6': { input: 2, output: 10, cache_read: 0.1 },
  'claude-opus-5-6': { input: 4, output: 20, cache_read: 0.2 },
};
// Een zelf ingevuld model staat niet in de lijst: liever te hoog geschat dan een budget dat niet werkt.
const UNKNOWN_PRICE = { input: 10, output: 50, cache_read: 1 };
const SEARCH_PRICE = 10_000; // $ 10 per 1.000 webzoekopdrachten, in miljoensten per stuk

/** Kosten van één antwoord in miljoensten van een dollar (dollar per miljoen tokens = miljoensten per token). */
export function costOf(model, usage) {
  const p = PRICES[model] || UNKNOWN_PRICE;
  const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
  return Math.round(n(usage?.input_tokens) * p.input + n(usage?.cache_creation_input_tokens) * p.input * 1.25
    + n(usage?.cache_read_input_tokens) * p.cache_read + n(usage?.output_tokens) * p.output
    + n(usage?.server_tool_use?.web_search_requests) * SEARCH_PRICE);
}

const dayOf = (date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

/** Telt één antwoord op. again = vervolg van dezelfde actie (extra beurt, herhaalpoging): wel kosten, geen extra keer. */
export async function recordCost(env, { action, model, usage, again = false }) {
  try {
    const key = `${dayOf(new Date())}:${env.AI_USER_ID || AUTOMATIC}:${action}:${model}`;
    const add = (kind, count) => gdb(env).prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = count + excluded.count')
      .bind(`${PREFIX}${kind}:${key}`, Math.floor(Date.now() / 1000), count);
    await gdb(env).batch([add('b', costOf(model, usage)), add('n', again ? 0 : 1)]);
  } catch (e) { console.error('AI-kosten niet vastgelegd', e); } // het antwoord is al betaald: geef het gewoon door
}

// Uitgaven van vandaag in dollars: van iedereen samen en van één gebruiker. De gebruiker wordt met substr vergeleken: D1 weigert
// een LIKE-patroon van meer dan 50 tekens, en dag plus gebruikers-id is langer.
async function spentToday(env, userId) {
  const day = `${PREFIX}b:${dayOf(new Date())}:`;
  const r = await gdb(env).prepare('SELECT COALESCE(SUM(count), 0) AS total, COALESCE(SUM(CASE WHEN substr(key, 1, length(?1)) = ?1 THEN count END), 0) AS own FROM rate_limits WHERE key LIKE ?2')
    .bind(`${day}${userId}:`, `${day}%`).first();
  return { total: r.total / 1e6, own: r.own / 1e6 };
}
async function budgetOf(env) {
  const saved = await getSetting({ DB: gdb(env) }, 'ai_budget');
  const total = saved?.usd ?? DEFAULT_BUDGET;
  return { total, person: Math.min(saved?.person ?? DEFAULT_PERSON, total) };
}
const amount = (usd) => `$ ${usd.toFixed(2).replace('.', ',')}`;

/**
 * Weigert een nieuwe AI-actie als het dagbudget van iedereen samen of het dagbedrag van deze persoon op is. Een lopende actie wordt afgemaakt en gelijktijdige acties zien elkaars
 * kosten nog niet; het budget kan dus met enkele acties worden overschreden. De harde grens is de limiet in de Claude Console.
 */
export async function checkBudget(env, user) {
  const [spent, budget] = await Promise.all([spentToday(env, user.id), budgetOf(env)]);
  if (!isOwner(user) && spent.own >= budget.person) throw new HttpError(429, `Je AI-budget van ${amount(budget.person)} voor vandaag is op. Morgen kan het weer.`);
  if (spent.total >= budget.total) throw new HttpError(429, `Het AI-budget van vandaag is op. Morgen kan het weer; de hoofdbeheerder kan het verhogen bij Instellingen → AI-kosten.`);
}

function requireOwner(user) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder bepaalt het AI-budget.');
}

// Kosten van de laatste 30 dagen per gebruiker: Map van gebruiker naar { today, total, items per functie en model }.
async function costsByUser(env, onlyUser = null) {
  const now = new Date(), day0 = dayOf(now), since = dayOf(new Date(now - (COST_DAYS - 1) * 86400e3));
  const like = `${PREFIX}%:${onlyUser || '%'}:%`;
  const rows = (await gdb(env).prepare('SELECT key, count FROM rate_limits WHERE key LIKE ?').bind(like).all()).results;
  const users = new Map();
  for (const { key, count } of rows) {
    const [, kind, day, user, action, ...rest] = key.split(':');
    if (day < since || (onlyUser && user !== onlyUser)) continue;
    const model = rest.join(':'), id = `${action}:${model}`;
    if (!users.has(user)) users.set(user, { today: 0, total: 0, items: new Map() });
    const u = users.get(user);
    if (!u.items.has(id)) u.items.set(id, { action, model, usd: 0, times: 0 });
    if (kind === 'n') { u.items.get(id).times += count; continue; }
    u.items.get(id).usd += count / 1e6; u.total += count / 1e6;
    if (day === day0) u.today += count / 1e6;
  }
  for (const u of users.values()) u.items = [...u.items.values()].sort((a, b) => b.usd - a.usd);
  return users;
}

// GET /api/ai/costs: ieder ziet de eigen kosten en het eigen dagbedrag; alleen de hoofdbeheerder krijgt ook het budget en alle gebruikers van
// alle wijnkelders. Een beheerder van een eigen wijnkelder ziet dus alleen zichzelf.
export async function getCosts(req, env, { user }) {
  const none = () => ({ today: 0, total: 0, items: [] });
  if (!isOwner(user)) {
    const [mine, { person }] = await Promise.all([costsByUser(env, user.id), budgetOf(env)]);
    return json({ days: COST_DAYS, own: mine.get(user.id) || none(), own_budget: person });
  }
  const [costs, budget, people] = await Promise.all([costsByUser(env), budgetOf(env), gdb(env).prepare(
    'SELECT u.id, u.name, u.disabled, h.name AS household FROM users u LEFT JOIN households h ON h.id = u.household_id ORDER BY u.name').all()]);
  const users = people.results.map((p) => ({ name: p.name, household: p.household, disabled: !!p.disabled, ...(costs.get(p.id) || none()) }));
  const known = new Set(people.results.map((p) => p.id));
  for (const [id, c] of costs) if (!known.has(id)) users.push({ name: id === AUTOMATIC ? 'Automatisch (weektip)' : 'Verwijderde gebruiker', household: null, disabled: false, ...c });
  users.sort((a, b) => b.total - a.total);
  const sum = (field) => [...costs.values()].reduce((s, c) => s + c[field], 0);
  return json({ days: COST_DAYS, own: costs.get(user.id) || none(), all: { today: sum('today'), total: sum('total'), budget: budget.total, budget_min: BUDGET.min, budget_max: BUDGET.max, person: budget.person, person_min: PERSON.min, users } });
}

// PUT /api/ai/budget { usd, person? }: voor iedereen samen en per persoon. Zonder person blijft dat bedrag zoals het was.
export async function saveBudget(req, env, { user }) {
  requireOwner(user);
  const body = await readJson(req, 1000);
  const usd = num(body.usd, { ...BUDGET, name: 'Dagbudget' });
  if (usd === null) throw new HttpError(400, 'Vul een dagbudget in dollars in.');
  const person = num(body.person, { ...PERSON, name: 'Dagbedrag per persoon' }) ?? (await budgetOf(env)).person;
  if (body.person !== undefined && person > usd) throw new HttpError(400, 'Het bedrag per persoon kan niet hoger zijn dan het dagbudget voor iedereen samen.');
  await setSetting({ DB: gdb(env) }, 'ai_budget', { usd, person }, user.id);
  await logActivity(env, user.id, 'ai.settings', 'settings', 'ai', { budget_usd: usd, person_usd: person });
  return getCosts(req, env, { user });
}
