// Wat de AI kost: elk antwoord van Anthropic meldt het verbruik; hier wordt dat omgerekend naar dollars, per dag en per
// functie opgeteld en getoetst aan het dagbudget. Alles staat centraal: er is één sleutel voor alle wijnkelders.
//
// De tellers staan in rate_limits (geen migratie nodig): "k:b:…" = bedrag in miljoensten van een dollar, "k:n:…" = aantal keer.
import { HttpError, json, readJson, num, getSetting, setSetting, logActivity } from './util.js';
import { gdb } from './tenant.js';
import { isOwner } from './auth.js';

const PREFIX = 'k:';
export const COST_DAYS = 30;       // zo ver kijkt het overzicht terug
export const COST_KEEP_DAYS = 35;  // daarna ruimt de cron de tellers op
export const DEFAULT_BUDGET = 3;   // dollar per dag, tot de hoofdbeheerder iets anders kiest
const BUDGET = { min: 0.5, max: 100 };

// Dollar per miljoen tokens (platform.claude.com/docs/en/about-claude/pricing, 23-12-2026).
// cache_read = hergebruikte tekst; tekst bewaren voor hergebruik (5 minuten) kost 1,25 keer de gewone invoer.
const PRICES = {
  'claude-sonnet-5-5': { input: 2, output: 10, cache_read: 0.1 },
  'claude-sonnet-5-6': { input: 2, output: 10, cache_read: 0.1 },
  'claude-opus-5-5': { input: 4, output: 20, cache_read: 0.2 },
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
    const key = `${dayOf(new Date())}:${action}:${model}`;
    const add = (kind, count) => gdb(env).prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = count + excluded.count')
      .bind(`${PREFIX}${kind}:${key}`, Math.floor(Date.now() / 1000), count);
    await gdb(env).batch([add('b', costOf(model, usage)), add('n', again ? 0 : 1)]);
  } catch (e) { console.error('AI-kosten niet vastgelegd', e); } // het antwoord is al betaald: geef het gewoon door
}

const spentToday = async (env) => (await gdb(env).prepare('SELECT COALESCE(SUM(count), 0) AS total FROM rate_limits WHERE key LIKE ?')
  .bind(`${PREFIX}b:${dayOf(new Date())}:%`).first()).total / 1e6;
const budgetOf = async (env) => (await getSetting({ DB: gdb(env) }, 'ai_budget'))?.usd ?? DEFAULT_BUDGET;
const dollars = (v) => `$ ${v.toFixed(2).replace('.', ',')}`;

/**
 * Weigert een nieuwe AI-actie als het dagbudget op is. Een lopende actie wordt afgemaakt en gelijktijdige acties zien elkaars
 * kosten nog niet; het budget kan dus met enkele acties worden overschreden. De harde grens is de limiet in de Claude Console.
 */
export async function checkBudget(env) {
  const [spent, budget] = await Promise.all([spentToday(env), budgetOf(env)]);
  if (spent >= budget) throw new HttpError(429, `Het AI-budget van vandaag (${dollars(budget)}) is op. Morgen kan het weer; de hoofdbeheerder kan het verhogen bij Instellingen → AI-sommelier.`);
}

function requireOwner(user) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder ziet en begrenst de AI-kosten.');
}

// GET /api/ai/costs: verbruik van vandaag en de laatste 30 dagen per functie en model, van alle wijnkelders samen.
export async function getCosts(req, env, { user }) {
  requireOwner(user);
  const since = dayOf(new Date(Date.now() - (COST_DAYS - 1) * 86400e3));
  const [rows, today, budget] = await Promise.all([
    gdb(env).prepare('SELECT key, count FROM rate_limits WHERE key LIKE ?').bind(`${PREFIX}%`).all(), spentToday(env), budgetOf(env),
  ]);
  const items = new Map();
  for (const { key, count } of rows.results) {
    const [, kind, day, action, ...model] = key.split(':');
    if (day < since) continue;
    const id = `${action}:${model.join(':')}`;
    if (!items.has(id)) items.set(id, { action, model: model.join(':'), usd: 0, times: 0 });
    if (kind === 'b') items.get(id).usd += count / 1e6; else items.get(id).times += count;
  }
  const list = [...items.values()].sort((a, b) => b.usd - a.usd);
  return json({ budget, budget_min: BUDGET.min, budget_max: BUDGET.max, today, days: COST_DAYS, total: list.reduce((s, i) => s + i.usd, 0), items: list });
}

// PUT /api/ai/budget { usd }
export async function saveBudget(req, env, { user }) {
  requireOwner(user);
  const usd = num((await readJson(req, 1000)).usd, { ...BUDGET, name: 'Dagbudget' });
  if (usd === null) throw new HttpError(400, 'Vul een dagbudget in dollars in.');
  await setSetting({ DB: gdb(env) }, 'ai_budget', { usd }, user.id);
  await logActivity(env, user.id, 'ai.settings', 'settings', 'ai', { budget_usd: usd });
  return getCosts(req, env, { user });
}
