// AI-functies: etiket herkennen vanaf een foto, prijsindicatie en spijs-wijn advies uit de eigen kelder.
// Werkt met Anthropic (Claude) én met elke OpenAI-compatibele API; de beheerder kiest aanbieder, sleutel en model in de app.
import { HttpError, json, readJson, str, num, strArray, oneOf, rateLimit, WINE_TYPES, logActivity, nowIso, getSetting, setSetting, encryptSecret, decryptSecret, safeHttpsUrl, hasAiConfidence, getOwnPhoto, aiLimit, aiUsage } from './util.js';
import { householdOf, gdb } from './tenant.js';
import { isOwner } from './auth.js';
import { drinkStatus, DRINK_STATUS_LABELS } from './drinkStatus.js';
import { recordCost } from './aiCost.js';
import { WINDOW_FIELDS, windowAi, hasWindowMeta } from './drinkWindow.js';

const WINE_SCHEMA_HINT = `{
  "name": "naam van de wijn zoals op het etiket (zonder producent als die apart staat)",
  "producer": "producent / domein / château",
  "country": "land in het Nederlands, bijv. Frankrijk",
  "region": "streek, bijv. Bourgogne",
  "appellation": "appellatie/classificatie, bijv. Gevrey-Chambertin AOC of Rioja DOCa Reserva",
  "type": "één van: ${WINE_TYPES.join(' | ')}",
  "vintage": 2018,
  "grapes": ["druivenrassen"],
  "alcohol": 13.5,
  "volume_ml": 750,
  "sweetness": "droog | halfdroog | halfzoet | zoet",
  "body": "licht | medium | vol",
  "tannin": "laag | medium | hoog | n.v.t.",
  "acidity": "laag | medium | hoog",
  "aging_wine": true,
  "drink_from": 2024,
  "drink_until": 2035,
  "peak_from": 2027,
  "peak_until": 2032,
  "window_confidence": "laag | middel | hoog",
  "development": "korte uitleg hoe deze wijn zich naar verwachting ontwikkelt (jong: ..., op hoogtepunt: ..., ouder: ...)",
  "serving_temp": "16-18 °C",
  "decant_minutes": 60,
  "food_pairings": ["gerechten en categorieën die goed passen, bijv. Lamsrack, Gerijpte kazen, Paddenstoelenrisotto"],
  "description": "2-4 zinnen over stijl, smaakprofiel en karakter",
  "tasting_profile": { "aromas": ["kers", "leer"], "flavors": ["..."], "finish": "lang" },
  "estimated_price_eur": 24.5,
  "estimated_price_min_eur": 20,
  "estimated_price_max_eur": 30,
  "confidence": 0.0
}`;

// ---- AI-provider: Anthropic (Claude) of OpenAI-compatibel, instelbaar door de beheerder ----------

// Effort (output_config.effort): hoe grondig het model nadenkt. Sonnet en Opus 5.5 en 5.6 kennen alle vijf niveaus;
// zonder keuze geldt de standaard van de API (Sonnet 5.5: high; Sonnet 5.6, Opus 5.5 en Opus 5.6: medium).
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Nadenken telt mee in max_tokens; extra ruimte per niveau voorkomt een afgebroken antwoord. Je betaalt alleen wat
// het model echt gebruikt, dus een hogere bovengrens kost niets extra.
const EFFORT_HEADROOM = { low: 1000, medium: 3000, high: 6000, xhigh: 10000, max: 16000 };

export const PROVIDERS = {
  anthropic: {
    label: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com',
    keyPattern: /^sk-ant-[A-Za-z0-9_-]{20,}$/,
    models: [
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — aanbevolen (snel en sterk met foto\'s)', efforts: EFFORT_LEVELS, default_effort: 'high' },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 — nieuwste Sonnet, zelfde tarief als 5.5', efforts: EFFORT_LEVELS, default_effort: 'medium' },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — krachtiger, hogere kosten', efforts: EFFORT_LEVELS, default_effort: 'medium' },
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 — nieuwste Opus, zelfde tarief als 5.5', efforts: EFFORT_LEVELS, default_effort: 'medium' },
    ],
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyPattern: /^sk-[A-Za-z0-9_-]{20,}$/,
    models: [
      { id: 'gpt-4o-mini', label: 'GPT-4o mini — goedkoop en snel' },
      { id: 'gpt-4o', label: 'GPT-4o' },
      { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
      { id: 'gpt-4.1', label: 'GPT-4.1' },
    ],
  },
};

// Anthropic bewaart tekst tot hier vijf minuten; dezelfde tekst opnieuw meesturen kost dan 5% van de gewone invoerprijs.
const REUSE = { type: 'ephemeral' };

const DEFAULT_MODEL = { anthropic: 'claude-sonnet-5-5', openai: 'gpt-4o-mini' };
const CONFIGURABLE_PROVIDERS = ['anthropic'];

// Alleen de hoofdbeheerder kiest vrij. Alle andere gebruikers, ook in het oorspronkelijke huishouden, werken standaard met
// Sonnet 5.6 en mogen per actie naar Opus 5.6, met effort tot en met medium.
const USER_DEFAULT_MODEL = { ...DEFAULT_MODEL, anthropic: 'claude-sonnet-5-6' };
export const USER_MODELS = [
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 — snel en sterk met foto\'s', efforts: EFFORT_LEVELS, default_effort: 'medium' },
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 — krachtiger, hogere kosten', efforts: ['low', 'medium'], default_effort: 'medium' },
];
const modelsFor = (provider, limited) => (limited && provider === 'anthropic' ? USER_MODELS : PROVIDERS[provider].models);
// Automatisch werk (zonder gebruiker) volgt in het oorspronkelijke huishouden de instelling van de hoofdbeheerder.
const isLimited = (env) => !!householdOf(env) || (!!env.AI_USER_ID && !env.AI_OWNER);

function modelInfo(provider, model) {
  return PROVIDERS[provider]?.models.find((m) => m.id === model) || null;
}

// Model van deze configuratie, met de niveaus die deze gebruiker mag kiezen.
const activeModel = (cfg) => cfg.models.find((m) => m.id === cfg.model) || null;

// Effort die werkelijk geldt: per actie gekozen, anders de per model opgeslagen keuze uit Instellingen.
// null = niets meesturen (model zonder effort, of de API-standaard).
function chosenEffort(cfg) {
  const info = activeModel(cfg);
  if (!info?.efforts) return null;
  const level = cfg.effort || cfg.efforts?.[cfg.model] || null;
  return info.efforts.includes(level) ? level : null;
}

/** Effort die het model gebruikt (gekozen of de standaard van het model); null als het model geen effort kent. */
export function effectiveEffort(cfg) {
  return chosenEffort(cfg) || activeModel(cfg)?.default_effort || null;
}

function anthropicEffortParams(cfg, maxTokens) {
  const effort = chosenEffort(cfg);
  const level = effectiveEffort(cfg);
  return { max_tokens: maxTokens + (level ? EFFORT_HEADROOM[level] : 0), ...(effort ? { output_config: { effort } } : {}) };
}

// Sonnet en Opus 5.5 en 5.6 weigeren een eigen temperature (fout 400).
function anthropicSamplingParams(model, temperature) {
  if (/^claude-(?:sonnet|opus)-5-[56]$/.test(model || '')) return {};
  return { temperature };
}

// Leest de actieve AI-configuratie: instellingen uit de app gaan vóór de omgevingsvariabelen van de Worker.
// Een sleutel uit de app gaat altijd naar het vaste, officiële adres van de aanbieder. Een eventueel eerder opgeslagen
// base_url wordt genegeerd, zodat een (gestolen) beheersessie de sleutel niet naar een ander adres kan laten sturen.
// AI_BASE_URL uit de Worker-configuratie (alleen te wijzigen via een publicatie) blijft voor de terugvalsleutel bruikbaar.
// Eén sleutel voor iedereen: de hoofdbeheerder stelt hem in (centraal opgeslagen). Het model en de effort uit die instelling
// gelden alleen voor de hoofdbeheerder zelf; andere gebruikers krijgen USER_MODELS.
const central = (env) => ({ ...env, DB: gdb(env) });

async function aiConfig(env) {
  const saved = await getSetting(central(env), 'ai');
  const limited = isLimited(env);
  if (saved?.provider && saved?.key_enc) {
    if (!Object.hasOwn(PROVIDERS, saved.provider)) throw new HttpError(500, 'Onbekende AI-aanbieder in de instellingen. Sla de AI-instellingen opnieuw op.');
    let apiKey;
    try { apiKey = await decryptSecret(env, saved.key_enc); } catch { throw new HttpError(500, 'De opgeslagen AI-sleutel kan niet worden ontsleuteld. Sla de sleutel opnieuw op in Instellingen.'); }
    const model = limited ? USER_DEFAULT_MODEL[saved.provider] : saved.model || DEFAULT_MODEL[saved.provider];
    return { provider: saved.provider, apiKey, model, limited, models: modelsFor(saved.provider, limited), efforts: limited ? {} : cleanEfforts(saved.provider, saved.efforts), baseUrl: PROVIDERS[saved.provider].baseUrl, source: 'settings' };
  }
  if (env.AI_API_KEY) {
    const provider = env.AI_PROVIDER === 'anthropic' || /^sk-ant-/.test(env.AI_API_KEY) ? 'anthropic' : 'openai';
    const model = limited ? USER_DEFAULT_MODEL[provider] : (env.AI_MODEL || DEFAULT_MODEL[provider]);
    return { provider, apiKey: env.AI_API_KEY, model, limited, models: modelsFor(provider, limited), baseUrl: env.AI_BASE_URL || PROVIDERS[provider].baseUrl, source: 'env' };
  }
  throw new HttpError(503, 'AI is nog niet ingesteld. De hoofdbeheerder kan onder Instellingen → AI-sommelier een API-sleutel invoeren.');
}

// Alleen geldige combinaties van model en effort uit de opgeslagen instellingen.
function cleanEfforts(provider, efforts) {
  const out = {};
  if (!efforts || typeof efforts !== 'object') return out;
  for (const [model, level] of Object.entries(efforts)) {
    if (modelInfo(provider, model)?.efforts?.includes(level)) out[model] = level;
  }
  return out;
}

// Zet de interne (OpenAI-achtige) berichten om naar de Anthropic Messages API.
function toAnthropic(messages) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const rest = messages.filter((m) => m.role !== 'system').map((m) => ({
    role: m.role,
    content: typeof m.content === 'string' ? m.content : m.content.map((part) => {
      if (part.type === 'text') return { type: 'text', text: part.text };
      if (part.type === 'image_url') {
        const m2 = part.image_url.url.match(/^data:(image\/[a-z]+);base64,(.+)$/);
        return { type: 'image', source: { type: 'base64', media_type: m2[1], data: m2[2] } };
      }
      return { type: 'text', text: '' };
    }),
  }));
  return { system, messages: rest };
}

// action = functie waaronder de kosten tellen; reuse = de vaste instructie bewaren omdat dezelfde vraag vaak achter elkaar komt.
async function callProvider(env, cfg, messages, { maxTokens, temperature, action, again, reuse }) {
  const base = cfg.baseUrl.replace(/\/$/, '');
  if (cfg.provider === 'anthropic') {
    const { system, messages: msgs } = toAnthropic(messages);
    const instruction = `${system}\n\nAntwoord uitsluitend met één geldig JSON-object, zonder uitleg of markdown eromheen.`;
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: cfg.model, ...anthropicEffortParams(cfg, maxTokens), ...anthropicSamplingParams(cfg.model, temperature),
        system: reuse ? [{ type: 'text', text: instruction, cache_control: REUSE }] : instruction,
        messages: msgs,
      }),
    });
    if (!res.ok) throw await providerError(res);
    const data = await res.json();
    await recordCost(env, { action, model: cfg.model, usage: data.usage, again });
    const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (data.stop_reason === 'max_tokens' && !text.trim()) {
      throw new HttpError(502, 'De AI dacht zo lang na dat er geen ruimte meer was voor een antwoord. Probeer opnieuw of kies een lagere effort.');
    }
    return text;
  }
  const url = base.includes('openai.azure.com') && !base.includes('/chat/completions')
    ? `${base}/chat/completions?api-version=2024-10-21`
    : `${base}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.apiKey}`, 'api-key': cfg.apiKey },
    body: JSON.stringify({ model: cfg.model, ...openaiParams(cfg.model, maxTokens, temperature), response_format: { type: 'json_object' }, messages }),
  });
  if (!res.ok) throw await providerError(res);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new HttpError(502, 'De AI gaf geen bruikbaar antwoord. Probeer het opnieuw.');
  return content;
}

async function providerError(res) {
  const t = await res.text().catch(() => '');
  console.error('AI fout', res.status, t.slice(0, 500));
  // Anthropic en OpenAI zetten de reden in error.message; die tonen we ingekort (nooit sleutels: die staan niet in foutteksten, maar we filteren voor de zekerheid)
  let detail = '';
  try { const j = JSON.parse(t); detail = String(j.error?.message || j.error?.type || j.message || ''); } catch { detail = t.replace(/<[^>]+>/g, ' '); }
  detail = detail.replace(/\b(sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+)/g, '[sleutel]').replace(/\s+/g, ' ').trim().slice(0, 240);
  const met = detail ? ` Melding van de aanbieder: "${detail}"` : '';
  if (/credit balance|insufficient_quota|billing|exceeded your current quota|tegoed/i.test(detail)) return new HttpError(502, 'Het tegoed bij de AI-aanbieder is op. Vul het saldo aan (Anthropic: console.anthropic.com → Billing; OpenAI: platform.openai.com → Billing) en probeer het daarna opnieuw.' + met);
  if (res.status === 401 || res.status === 403) return new HttpError(502, 'De AI-sleutel is ongeldig of heeft geen toegang. Controleer de sleutel in Instellingen.' + met);
  if (res.status === 404) return new HttpError(502, 'Het gekozen model bestaat niet (meer) bij deze aanbieder. Kies een ander model in Instellingen.' + met);
  if (res.status === 429) return new HttpError(502, 'De AI-aanbieder meldt een limiet (te veel verzoeken of tegoed op).' + met);
  if (res.status === 529 || res.status === 503 || res.status >= 500) return new HttpError(502, `De AI-aanbieder is tijdelijk overbelast of gestoord (${res.status}). Probeer het over een minuut opnieuw.` + met);
  return new HttpError(502, `De AI-aanbieder weigerde het verzoek (${res.status}).` + met);
}

// Nieuwere OpenAI-modellen (gpt-5, o-serie) accepteren geen temperature en willen max_completion_tokens.
function openaiParams(model, maxTokens, temperature) {
  return /^(gpt-5|o\d)/i.test(model || '') ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens, temperature };
}

// Haalt het eerste JSON-object uit een tekst (Claude zet er soms nog een zin of ```json omheen).
function extractJson(text) {
  const cleaned = String(text).replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(cleaned); } catch { /* val terug op zoeken */ }
  for (let start = cleaned.indexOf('{'); start >= 0; start = cleaned.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const char = cleaned[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') inString = true;
      else if (char === '{') depth++;
      else if (char === '}' && --depth === 0) {
        try { return JSON.parse(cleaned.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  throw new HttpError(502, 'De AI gaf een onleesbaar antwoord.');
}

export async function chatJson(env, messages, opts = {}) { return chat(env, messages, opts); }
export async function getAiConfig(env) { return aiConfig(env); }

// ---- Tool-calling (agent) voor Anthropic en OpenAI ---------------------------------------------
// tools: [{ name, description, input_schema }]  messages: interne vorm (role user/assistant/tool)
// Antwoord: { text, toolCalls: [{ id, name, input }], stop }
// Langste gereedschapsresultaat dat het model te zien krijgt; langere tekst wordt afgekapt (zie zoek_kelder in agent.js).
export const TOOL_RESULT_MAX = 40000;
// system = vaste instructie, context = wat per bericht verschilt (naam, herkenning, voorstellen). Die scheiding maakt dat
// Anthropic de vaste instructie en de gereedschappen kan hergebruiken; ook het gesprek tot nu toe wordt per beurt hergebruikt.
export async function chatWithTools(env, { system, context = '', messages, tools, maxTokens = 1200, temperature = 0.4, action = 'chat', again = false }) {
  const cfg = await aiConfig(env);
  const base = cfg.baseUrl.replace(/\/$/, '');
  if (cfg.provider === 'anthropic') {
    const msgs = messages.map((m) => {
      if (m.role === 'tool') return { role: 'user', content: [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content).slice(0, TOOL_RESULT_MAX) }] };
      if (m.role === 'assistant' && m.tool_calls?.length) return { role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.tool_calls.map((t) => ({ type: 'tool_use', id: t.id, name: t.name, input: t.input }))] };
      if (typeof m.content === 'string') return { role: m.role, content: m.content };
      return { role: m.role, content: m.content.map((part) => part.type === 'image_url' ? (() => { const mm = part.image_url.url.match(/^data:(image\/[a-z]+);base64,(.+)$/); return { type: 'image', source: { type: 'base64', media_type: mm[1], data: mm[2] } }; })() : { type: 'text', text: part.text }) };
    });
    // Anthropic vereist dat opeenvolgende berichten van dezelfde rol samengevoegd zijn
    const merged = [];
    for (const m of msgs) { const last = merged[merged.length - 1]; if (last && last.role === m.role) { last.content = [...(typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content), ...(typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content)]; } else merged.push({ ...m }); }
    const res = await fetch(`${base}/v1/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.model, ...anthropicEffortParams(cfg, maxTokens), ...anthropicSamplingParams(cfg.model, temperature), cache_control: REUSE,
        system: [{ type: 'text', text: system, cache_control: REUSE }, ...(context ? [{ type: 'text', text: context }] : [])], messages: merged, tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })) }) });
    if (!res.ok) throw await providerError(res);
    const data = await res.json();
    await recordCost(env, { action, model: cfg.model, usage: data.usage, again });
    const text = (data.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
    const toolCalls = (data.content || []).filter((c) => c.type === 'tool_use').map((c) => ({ id: c.id, name: c.name, input: c.input || {} }));
    return { text, toolCalls, stop: data.stop_reason };
  }
  // OpenAI-compatibel
  const msgs = [{ role: 'system', content: system + context }, ...messages.map((m) => {
    if (m.role === 'tool') return { role: 'tool', tool_call_id: m.tool_call_id, content: String(m.content).slice(0, TOOL_RESULT_MAX) };
    if (m.role === 'assistant' && m.tool_calls?.length) return { role: 'assistant', content: m.content || null, tool_calls: m.tool_calls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: JSON.stringify(t.input) } })) };
    return { role: m.role, content: m.content };
  })];
  const url = base.includes('openai.azure.com') && !base.includes('/chat/completions') ? `${base}/chat/completions?api-version=2024-10-21` : `${base}/chat/completions`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.apiKey}`, 'api-key': cfg.apiKey },
    body: JSON.stringify({ model: cfg.model, ...openaiParams(cfg.model, maxTokens, temperature), messages: msgs, tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) }) });
  if (!res.ok) throw await providerError(res);
  const data = await res.json();
  const msg = data.choices?.[0]?.message || {};
  const toolCalls = (msg.tool_calls || []).map((t) => { let input = {}; try { input = JSON.parse(t.function.arguments || '{}'); } catch { /* leeg */ } return { id: t.id, name: t.function.name, input }; });
  return { text: (msg.content || '').trim(), toolCalls, stop: data.choices?.[0]?.finish_reason };
}

// Zoeken op het web met de zoek- en leesfunctie van Anthropic zelf (web_search, web_fetch). Geeft het JSON-antwoord terug én de
// tekst van elke pagina die echt is geopend, zodat de server het antwoord daarmee kan controleren.
// domains = alleen deze domeinen (en hun subdomeinen); null = het hele web, met Nederland als plaats.
// Gelezen pagina's zijn verreweg de grootste kostenpost van deze app: deze grenzen gelden per zoekronde.
export const WEB_LIMITS = { searches: 3, pages: 5, pageTokens: 6000 };
const WEB_ROUNDS = 4; // een lange zoekopdracht pauzeert (pause_turn) en gaat verder met hetzelfde antwoord
export async function chatWeb(env, { system, prompt, domains = null, maxTokens = 2500 }) {
  const cfg = { ...(await aiConfig(env)), effort: 'medium' }; // hoger maakt vooral trager: het denkwerk zit in het zoeken
  if (cfg.provider !== 'anthropic') throw new HttpError(400, 'Zoeken bij wijnwinkels werkt alleen met Anthropic (Claude) als AI-aanbieder.');
  const only = domains ? { allowed_domains: domains } : {};
  const tools = [
    { type: 'web_search_20250305', name: 'web_search', max_uses: WEB_LIMITS.searches, ...only, user_location: { type: 'approximate', country: 'NL', timezone: 'Europe/Amsterdam' } },
    { type: 'web_fetch_20250910', name: 'web_fetch', max_uses: WEB_LIMITS.pages, max_content_tokens: WEB_LIMITS.pageTokens, ...only },
  ];
  const messages = [{ role: 'user', content: prompt }];
  const content = [];
  for (let round = 0; round < WEB_ROUNDS; round++) {
    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.model, ...anthropicEffortParams(cfg, maxTokens), cache_control: REUSE, system, messages, tools }),
    });
    if (!res.ok) {
      const error = await providerError(res);
      if (/web.?(search|fetch)/i.test(error.message)) error.message = `Zoeken op het web staat uit bij de AI-aanbieder. De hoofdbeheerder zet het aan in de Claude Console onder Settings → Capabilities. ${error.message}`;
      throw error;
    }
    const data = await res.json();
    await recordCost(env, { action: 'winkelzoeken', model: cfg.model, usage: data.usage, again: round > 0 });
    content.push(...(data.content || []));
    if (data.stop_reason !== 'pause_turn') {
      const pages = content.filter((c) => c.type === 'web_fetch_tool_result' && c.content?.type === 'web_fetch_result' && c.content.content?.source?.type === 'text')
        .map((c) => ({ url: c.content.url, text: String(c.content.content.source.data || '') }));
      // Alleen de tekst na de laatste zoekactie is het antwoord; daarvoor kan het model hardop hebben nagedacht.
      const last = content.findLastIndex((c) => c.type.endsWith('_tool_result'));
      return { data: extractJson(content.slice(last + 1).filter((c) => c.type === 'text').map((c) => c.text).join('')), pages };
    }
    messages.splice(1, 1, { role: 'assistant', content: [...content] });
  }
  throw new HttpError(502, 'Het zoeken bij wijnwinkels duurde te lang. Probeer het opnieuw met een gerichtere vraag.');
}

const shortLabel = (m) => m.label.split(' — ')[0];

// Model per actie: alleen een model dat deze gebruiker mag kiezen; zonder keuze het model uit Instellingen.
export function modelFor(cfg, requested) {
  if (requested === undefined || requested === null || requested === '') return cfg;
  const id = typeof requested === 'string' ? requested.trim() : '';
  if (!cfg.models.some((m) => m.id === id)) {
    throw new HttpError(400, cfg.limited ? `Je kunt kiezen uit ${cfg.models.map(shortLabel).join(' en ')}.` : `Kies een model van ${PROVIDERS[cfg.provider].label}.`);
  }
  return { ...cfg, model: id, effort: null };
}

// Effort per actie: alleen een niveau dat het gekozen model kent; zonder keuze de instelling voor dat model.
export function effortFor(cfg, requested) {
  if (requested === undefined || requested === null || requested === '') return cfg;
  const info = activeModel(cfg);
  if (!info?.efforts) throw new HttpError(400, `${info ? shortLabel(info) : cfg.model} heeft geen effort-instelling.`);
  if (typeof requested !== 'string' || !info.efforts.includes(requested)) throw new HttpError(400, `Kies een effort: ${info.efforts.join(', ')}.`);
  return { ...cfg, effort: requested };
}

async function chat(env, messages, { maxTokens = 1500, temperature = 0.2, retryInvalidJson = true, model, effort, action = 'overig', again = false, reuse = false } = {}) {
  const cfg = effortFor(modelFor(await aiConfig(env), model), effort);
  try {
    return extractJson(await callProvider(env, cfg, messages, { maxTokens, temperature, action, again, reuse }));
  } catch (error) {
    if (!retryInvalidJson || !(error instanceof HttpError) || error.message !== 'De AI gaf een onleesbaar antwoord.') throw error;
    const retryMessages = [...messages, {
      role: 'system',
      content: 'Je vorige antwoord was niet parseerbaar. Genereer het antwoord opnieuw als één compact, strikt geldig JSON-object, zonder markdown of tekst eromheen.',
    }];
    try {
      return extractJson(await callProvider(env, cfg, retryMessages, { maxTokens: Math.max(maxTokens * 2, 2000), temperature: 0.2, action, again: true }));
    } catch (retryError) {
      if (retryError instanceof HttpError && retryError.message === 'De AI gaf een onleesbaar antwoord.') {
        throw new HttpError(502, 'De AI gaf na een herhaalpoging nog steeds geen geldig JSON-antwoord. Probeer opnieuw; blijft dit gebeuren, controleer de AI-instelling.');
      }
      throw retryError;
    }
  }
}

// ---- instellingen-endpoints ---------------------------------------------------------------

// GET /api/ai/settings — voor iedereen zichtbaar: welke aanbieder/model actief is (nooit de sleutel zelf).
export async function getAiSettings(req, env, { user } = {}) {
  const saved = await getSetting(central(env), 'ai');
  const owner = isOwner(user);
  const household = !!householdOf(env);
  const providers = Object.fromEntries(CONFIGURABLE_PROVIDERS.map((key) => [key, { label: PROVIDERS[key].label, models: modelsFor(key, !owner) }]));
  let active = null;
  try {
    const cfg = await aiConfig(env);
    // Een eigen wijnkelder ziet nooit iets van de sleutel (ook geen begin en eind).
    active = { provider: cfg.provider, model: cfg.model, effort: effectiveEffort(cfg), efforts: cfg.efforts || {}, source: cfg.source, key_hint: household ? null : saved?.key_hint || null, updated_at: saved?.updated_at || null, updated_by: household ? null : saved?.updated_by_name || null };
  } catch { /* niet ingesteld */ }
  // Modellen waaruit je per actie (bijv. de AI-check van een wijn) kunt kiezen: die van de actieve aanbieder.
  const models = active ? modelsFor(active.provider, !owner) : [];
  return json({
    providers, active, models, env_fallback: !household && !!env.AI_API_KEY, can_edit: owner,
    ...(household && user ? { quota: await aiUsage(env, user.id) } : {}),
  });
}

// PUT /api/ai/settings — alleen beheerder. { provider, model, api_key? }  (api_key leeg = bestaande sleutel behouden)
// Een eigen API-adres (base_url) kan niet meer worden ingesteld: de sleutel gaat alleen naar de officiële API.
export async function saveAiSettings(req, env, { user }) {
  requireAiOwner(user);
  const body = await readJson(req, 10_000);
  const provider = oneOf(body.provider, CONFIGURABLE_PROVIDERS, { name: 'Aanbieder', required: true });
  const model = str(body.model, { max: 80, required: true, name: 'Model' });
  if (!/^[A-Za-z0-9._:-]+$/.test(model)) throw new HttpError(400, 'Ongeldige modelnaam.');
  const baseUrl = str(body.base_url, { max: 200 });
  if (baseUrl && baseUrl.replace(/\/+$/, '') !== PROVIDERS[provider].baseUrl) {
    throw new HttpError(400, `Een eigen API-adres is niet toegestaan; de sleutel wordt alleen naar ${PROVIDERS[provider].baseUrl} gestuurd.`);
  }

  // Effort wordt per model bewaard: wisselen van model houdt de keuze voor elk model vast. Leeg = standaard van het model.
  const effortInfo = modelInfo(provider, model);
  const effort = body.effort === undefined || body.effort === null || body.effort === '' ? null : body.effort;
  if (effort !== null && !effortInfo?.efforts?.includes(effort)) {
    throw new HttpError(400, effortInfo?.efforts ? `Kies een effort: ${effortInfo.efforts.join(', ')}.` : 'Dit model heeft geen effort-instelling.');
  }

  const existing = await getSetting(central(env), 'ai');
  const efforts = cleanEfforts(provider, existing?.efforts);
  if (body.effort !== undefined) { if (effort) efforts[model] = effort; else delete efforts[model]; }
  const apiKey = str(body.api_key, { max: 300 });
  let keyEnc = existing?.key_enc, keyHint = existing?.key_hint;
  if (apiKey) {
    if (!PROVIDERS[provider].keyPattern.test(apiKey)) throw new HttpError(400, `Dit ziet er niet uit als een geldige ${PROVIDERS[provider].label}-sleutel.`);
    keyEnc = await encryptSecret(env, apiKey);
    keyHint = `${apiKey.slice(0, 7)}…${apiKey.slice(-4)}`;
  } else if (!keyEnc || existing?.provider !== provider) {
    throw new HttpError(400, 'Vul een API-sleutel in voor deze aanbieder.');
  }
  await setSetting(central(env), 'ai', { provider, model, efforts, key_enc: keyEnc, key_hint: keyHint, updated_at: nowIso(), updated_by_name: user.name }, user.id);
  await logActivity(env, user.id, 'ai.settings', 'settings', 'ai', { provider, model, effort: efforts[model] || null, key_changed: !!apiKey, endpoint: PROVIDERS[provider].baseUrl, ...(existing?.base_url ? { removed_base_url: String(existing.base_url).slice(0, 200) } : {}) });
  return getAiSettings(req, env, { user });
}

// DELETE /api/ai/settings — sleutel verwijderen (val terug op eventuele server-configuratie).
export async function deleteAiSettings(req, env, { user }) {
  requireAiOwner(user);
  await gdb(env).prepare("DELETE FROM settings WHERE key = 'ai'").run();
  await logActivity(env, user.id, 'ai.settings', 'settings', 'ai', { removed: true });
  return getAiSettings(req, env, { user });
}

// POST /api/ai/test — beheerder: korte proefaanroep met de actieve instellingen.
// Alleen de hoofdbeheerder beheert de (gedeelde) AI-sleutel.
function requireAiOwner(user) {
  if (!isOwner(user)) throw new HttpError(403, 'Alleen de hoofdbeheerder beheert de AI-instellingen.');
}

export async function testAi(req, env, { user }) {
  requireAiOwner(user);
  await rateLimit(env, `aitest:${user.id}`, 10, 600);
  const cfg = await aiConfig(env);
  const started = Date.now();
  const result = await chat(env, [
    { role: 'system', content: 'Antwoord uitsluitend met JSON: {"ok": true, "wijn": "<naam van één beroemde wijnstreek>"}.' },
    { role: 'user', content: 'Test.' },
  ], { maxTokens: 60, action: 'test' });
  return json({ ok: !!result, provider: cfg.provider, model: cfg.model, ms: Date.now() - started, sample: str(result.wijn, { max: 80 }) });
}

// Drinkvensters: het lopende jaar mag het einde niet bepalen. Anders rekt de AI vensters van oude wijnen op tot "nu"
// en lijken wijnen die allang op zijn nog op dronk.
export const windowRules = (year) =>
  'Drinkvenster (drink_from t/m drink_until) en hoogtepunt (peak_from t/m peak_until) zijn jaartallen. ' +
  'Bepaal ze uit de wijn zelf: jaargang plus het aantal jaren dat een wijn van deze druif, herkomst, stijl en kwaliteit gewoonlijk goed blijft. ' +
  `Het is nu ${year}, maar dat jaar speelt daarbij geen rol: rek het einde niet op tot ${year} of later omdat de fles nog in de kelder ligt. ` +
  'Een venster dat al voorbij is, geef je gewoon zo terug. Is de jaargang onbekend, gebruik dan null voor alle vier. ' +
  'Volgorde: drink_from <= peak_from <= peak_until <= drink_until. ' +
  '"window_confidence" zegt hoe zeker je van dit drinkvenster bent: "hoog" alleen als je deze wijn en deze jaargang echt kent, ' +
  '"middel" als je het afleidt uit vergelijkbare wijnen, "laag" als je vooral op type en streek afgaat. ';

const windowOrdered = (values) => values.filter((v) => v !== null && v !== undefined).every((v, i, all) => !i || all[i - 1] <= v);

// Onmogelijke AI-vensters niet overnemen: een omgekeerd venster vervalt helemaal, een hoogtepunt buiten het venster alleen zelf.
export function cleanWindow(w) {
  if (!windowOrdered([w.drink_from, w.drink_until])) return { ...w, drink_from: null, drink_until: null, peak_from: null, peak_until: null };
  if (!windowOrdered([w.drink_from, w.peak_from, w.peak_until, w.drink_until])) return { ...w, peak_from: null, peak_until: null };
  return w;
}

export function sanitizeRecognition(r) {
  const out = {
    name: str(r.name, { max: 200 }),
    producer: str(r.producer, { max: 200 }),
    country: str(r.country, { max: 100 }),
    region: str(r.region, { max: 150 }),
    appellation: str(r.appellation, { max: 150 }),
    type: WINE_TYPES.includes(r.type) ? r.type : guessType(r),
    vintage: safeNum(r.vintage, 1800, 2100, true),
    grapes: Array.isArray(r.grapes) ? r.grapes.map((g) => String(g).slice(0, 60)).slice(0, 12) : [],
    alcohol: safeNum(r.alcohol, 0, 30),
    volume_ml: safeNum(r.volume_ml, 50, 30000, true) ?? 750,
    sweetness: str(r.sweetness, { max: 40 }),
    body: str(r.body, { max: 40 }),
    tannin: str(r.tannin, { max: 40 }),
    acidity: str(r.acidity, { max: 40 }),
    aging_wine: !!r.aging_wine,
    drink_from: safeNum(r.drink_from, 1800, 2200, true),
    drink_until: safeNum(r.drink_until, 1800, 2200, true),
    peak_from: safeNum(r.peak_from, 1800, 2200, true),
    peak_until: safeNum(r.peak_until, 1800, 2200, true),
    development: str(r.development, { max: 2000 }),
    serving_temp: str(r.serving_temp, { max: 40 }),
    decant_minutes: safeNum(r.decant_minutes, 0, 600, true),
    food_pairings: Array.isArray(r.food_pairings) ? r.food_pairings.map((g) => String(g).slice(0, 80)).slice(0, 20) : [],
    description: str(r.description, { max: 4000 }),
    tasting_profile: r.tasting_profile && typeof r.tasting_profile === 'object' ? r.tasting_profile : null,
    estimated_price: safeNum(r.estimated_price_eur, 0, 1e6),
    estimated_price_min: safeNum(r.estimated_price_min_eur, 0, 1e6),
    estimated_price_max: safeNum(r.estimated_price_max_eur, 0, 1e6),
    confidence: safeNum(r.confidence, 0, 1),
  };
  const clean = cleanWindow(out);
  return { ...clean, window_ai: windowAi(clean, r.window_confidence) };
}

function guessType(r) {
  const s = `${r.type || ''} ${r.name || ''} ${r.description || ''}`.toLowerCase();
  if (/port|porto/.test(s)) return 'port';
  if (/champagne|cava|prosecco|cr[ée]mant|sekt|mousserend|sparkling|spumante/.test(s)) return 'mousserend';
  if (/ros[ée]/.test(s)) return 'rose';
  if (/sauternes|dessert|late harvest|ice ?wine|eiswein|tokaji|moscatel/.test(s)) return 'dessert';
  if (/sherry|madeira|marsala|vermouth|versterkt/.test(s)) return 'versterkt';
  if (/orange|oranje/.test(s)) return 'oranje';
  if (/wit|white|blanc|bianco|blanco|weiss|riesling|chardonnay|sauvignon|chenin|pinot gris|grüner/.test(s)) return 'wit';
  if (/rood|red|rouge|rosso|tinto|rot/.test(s)) return 'rood';
  return 'rood';
}

function safeNum(v, min, max, int = false) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return int ? Math.round(n) : n;
}

// POST /api/ai/recognize  { image: "data:image/jpeg;base64,..." , hint?: "..." }
export async function recognize(req, env, { user }) {
  await aiLimit(env, user);
  const body = await readJson(req, 23_000_000);
  const image = body.image;
  if (typeof image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) {
    throw new HttpError(400, 'Stuur de foto als data-URL (JPEG, PNG of WebP).');
  }
  if (image.length > 11_000_000) throw new HttpError(413, 'Foto is te groot.');
  // Optioneel: foto van het achteretiket (druiven, alcohol, inhoud, bottelaar staan vaak alleen achterop).
  const backImage = body.back_image === undefined || body.back_image === null || body.back_image === '' ? null : body.back_image;
  if (backImage !== null && (typeof backImage !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(backImage))) {
    throw new HttpError(400, 'Stuur de foto van de achterkant als data-URL (JPEG, PNG of WebP).');
  }
  if (backImage && backImage.length > 11_000_000) throw new HttpError(413, 'Foto van de achterkant is te groot.');
  const hint = str(body.hint, { max: 300 });
  const rawCorrections = body.corrections;
  if (rawCorrections !== undefined && (!rawCorrections || typeof rawCorrections !== 'object' || Array.isArray(rawCorrections))) {
    throw new HttpError(400, 'Ongeldige handmatige correcties.');
  }
  const corrections = {};
  if (rawCorrections) {
    const correctionMax = { name: 200, producer: 200, country: 100, region: 150, appellation: 150 };
    for (const [key, max] of Object.entries(correctionMax)) {
      if (Object.hasOwn(rawCorrections, key)) {
        const value = str(rawCorrections[key], { max });
        if (value) corrections[key] = value;
      }
    }
    if (Object.hasOwn(rawCorrections, 'type')) corrections.type = oneOf(rawCorrections.type, WINE_TYPES, { name: 'Type', required: true });
    if (Object.hasOwn(rawCorrections, 'vintage')) {
      const vintage = num(rawCorrections.vintage, { min: 1800, max: 2100, int: true, name: 'Jaargang' });
      if (vintage !== null) corrections.vintage = vintage;
    }
    if (Object.hasOwn(rawCorrections, 'grapes')) corrections.grapes = strArray(rawCorrections.grapes, { maxItems: 12, maxLen: 60 });
  }
  const year = new Date().getFullYear();

  const correctionText = Object.keys(corrections).length
    ? `\nDoor de gebruiker gecontroleerde gegevens (leidend; gebruik deze correcties en herken de overige gegevens opnieuw): ${JSON.stringify(corrections)}`
    : '';
  const result = await chat(env, [
    {
      role: 'system',
      content:
        `Je bent een ervaren sommelier en wijnkenner. Je herkent wijnen op basis van een foto van het etiket en vult alle relevante gegevens aan uit je kennis. ` +
        `Antwoord uitsluitend met geldige JSON volgens dit schema (Nederlandse teksten; gebruik null voor onbekende waarden, verzin geen jaargang als die niet leesbaar is):\n${WINE_SCHEMA_HINT}\n` +
        `${windowRules(year)}"aging_wine" is true als de wijn baat heeft bij enkele jaren rijping. ` +
        `Geef bij "estimated_price_eur" de gangbare Nederlandse/Europese winkelprijs per fles in euro's. "confidence" is 0-1 hoe zeker je bent van de herkenning.`,
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: `${hint ? `Herken deze wijn. Extra aanwijzing: ${hint}` : 'Herken deze wijn en vul alle velden zo volledig mogelijk in.'}${backImage ? '\nFoto 1 is de voorkant (hoofdetiket), foto 2 de achterkant (achteretiket) van dezelfde fles. Gebruik beide: druiven, alcohol, inhoud, appellatie en bottelaar staan vaak alleen achterop.' : ''}${correctionText}` },
        { type: 'image_url', image_url: { url: image, detail: 'high' } },
        ...(backImage ? [{ type: 'image_url', image_url: { url: backImage, detail: 'high' } }] : []),
      ],
    },
  ], { maxTokens: 1800, action: 'etiket' });

  const wine = { ...sanitizeRecognition(result), ...corrections };
  await logActivity(env, user.id, 'ai.recognize', 'wine', null, { name: wine.name, photos: backImage ? 2 : 1 });
  return json({ wine });
}

// POST /api/ai/enrich  { name, producer, vintage, ... }  -> aanvullen van een handmatig ingevoerde wijn
export async function enrich(req, env, { user }) {
  await aiLimit(env, user);
  const body = await readJson(req, 20_000);
  const name = str(body.name, { max: 200, required: true, name: 'Naam' });
  const year = new Date().getFullYear();
  const known = JSON.stringify({ name, producer: body.producer, vintage: body.vintage, country: body.country, region: body.region, grapes: body.grapes, type: body.type }).slice(0, 2000);
  const result = await chat(env, [
    { role: 'system', content: `Je bent een ervaren sommelier. Vul de ontbrekende gegevens van een wijn aan op basis van je kennis. Antwoord uitsluitend met JSON volgens dit schema (Nederlands, null bij onbekend):\n${WINE_SCHEMA_HINT}\n${windowRules(year)}` },
    { role: 'user', content: `Bekende gegevens: ${known}. Vul aan.` },
  ], { maxTokens: 1500, action: 'aanvullen' });
  return json({ wine: sanitizeRecognition({ ...result, ...stripEmpty(body) }) });
}

function stripEmpty(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
}

// POST /api/ai/price  { wine_id }  -> prijsindicatie, met webbronnen als BRAVE_API_KEY is ingesteld
export async function priceEstimate(req, env, { user }) {
  await aiLimit(env, user);
  const body = await readJson(req, 10_000);
  const w = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(str(body.wine_id, { max: 60, required: true, name: 'wine_id' })).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');

  const query = [w.producer, w.name, w.vintage, w.region].filter(Boolean).join(' ');
  let sources = [];
  if (env.BRAVE_API_KEY) {
    try {
      const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query + ' wijn prijs kopen')}&count=8&country=NL&search_lang=nl`, {
        headers: { 'Accept': 'application/json', 'X-Subscription-Token': env.BRAVE_API_KEY },
      });
      if (res.ok) {
        const data = await res.json();
        sources = (data.web?.results || []).slice(0, 8)
          .map((r) => ({ title: str(r.title, { max: 200 }), url: safeHttpsUrl(r.url), snippet: String(r.description || '').slice(0, 300) }))
          .filter((r) => r.url);
      }
    } catch (e) {
      console.error('Zoekfout', e);
    }
  }

  const result = await chat(env, [
    {
      role: 'system',
      content: 'Je bent een wijnprijsexpert voor de Nederlandse/Europese markt. Geef een realistische winkelprijs per fles in euro. Antwoord uitsluitend met JSON: {"price_eur": 0, "min_eur": 0, "max_eur": 0, "confidence": 0.0, "reasoning": "korte uitleg in het Nederlands", "sources_used": ["url", ...]}. ' +
        (sources.length ? 'Baseer je waar mogelijk op de meegegeven zoekresultaten en noem de gebruikte URL\'s.' : 'Er zijn geen zoekresultaten; geef een schatting op basis van kennis en zet confidence laag.'),
    },
    {
      role: 'user',
      content: `Wijn: ${query} (${w.type}${w.volume_ml && w.volume_ml !== 750 ? `, ${w.volume_ml} ml` : ''}).\nZoekresultaten:\n${sources.map((s, i) => `${i + 1}. ${s.title} — ${s.url}\n   ${s.snippet}`).join('\n') || '(geen)'}`,
    },
  ], { maxTokens: 600, action: 'prijs' });

  if (!result || typeof result !== 'object' || Array.isArray(result)
    || ['price_eur', 'min_eur', 'max_eur'].some((key) => typeof result[key] !== 'number')) {
    throw new HttpError(502, 'De AI gaf geen geldige prijsschatting. De bestaande prijs blijft bewaard.');
  }
  const price = safeNum(result.price_eur, 0, 1e6);
  const min = safeNum(result.min_eur, 0, 1e6);
  const max = safeNum(result.max_eur, 0, 1e6);
  if (price === null || min === null || max === null || min > price || price > max) {
    throw new HttpError(502, 'De AI gaf geen geldige prijsschatting. De bestaande prijs blijft bewaard.');
  }
  const source = { at: nowIso(), confidence: safeNum(result.confidence, 0, 1), reasoning: str(result.reasoning, { max: 1000 }), sources: sources.filter((s) => (Array.isArray(result.sources_used) ? result.sources_used : []).includes(s.url)).map((s) => ({ title: s.title, url: s.url })).slice(0, 5), method: sources.length ? 'web+ai' : 'ai' };
  await env.DB.prepare('UPDATE wines SET estimated_price = ?, estimated_price_min = ?, estimated_price_max = ?, estimated_price_source = ?, estimated_price_at = ?, updated_at = ? WHERE id = ?')
    .bind(price, min, max, JSON.stringify(source), nowIso(), nowIso(), w.id).run();
  await logActivity(env, user.id, 'ai.price', 'wine', w.id, { name: w.name, price });
  return json({ estimated_price: price, estimated_price_min: min, estimated_price_max: max, source });
}

// Vaste vakregels voor spijs-wijn, gedeeld door "Bij een gerecht" en "Vanavond".
export const PAIRING_RULES =
  'Weeg bij een gerecht de structuur van de wijn mee, niet alleen het type en de druif: ' +
  'veel tannine past bij vet en eiwitrijk rood vlees en harde kaas, maar wordt hard of metalig bij vis en scherper bij pittig eten; ' +
  'zuur, vet of zout eten (tomaat, citroen, room, schaaldieren, gefrituurd) vraagt om hoge zuren; ' +
  'pittig eten past bij weinig tannine, matig alcohol en liever iets restzoet; een dessert vraagt een wijn die minstens zo zoet is als het gerecht. ' +
  'Past een wijn goed, dan geven hun eigen proefscores de doorslag: liever een wijn (of stijl) die ze hoog scoorden dan een die ze laag scoorden. ' +
  'Ontbreekt een gegeven, ga dan uit van wat normaal is voor die wijn en verzin geen score. ';

// Gemiddelde proefscore per persoon per wijn, bijv. "Tije 88, Angela 92".
export async function scoresPerWine(env) {
  const rows = (await env.DB.prepare('SELECT t.wine_id, u.name, ROUND(AVG(t.rating)) AS avg FROM tasting_notes t JOIN users u ON u.id = t.user_id WHERE t.rating IS NOT NULL GROUP BY t.wine_id, u.id ORDER BY u.name').all()).results;
  const out = new Map();
  for (const r of rows) out.set(r.wine_id, [...(out.get(r.wine_id) || []), `${r.name} ${r.avg}`]);
  return { of: (id) => (out.get(id) || []).join(', ') || '-' };
}
export const TASTE_SQL = `SELECT u.name AS user_name, w.type, w.region, AVG(t.rating) AS avg, COUNT(*) AS n FROM tasting_notes t JOIN users u ON u.id = t.user_id JOIN wines w ON w.id = t.wine_id WHERE t.rating IS NOT NULL GROUP BY u.id, w.type, w.region ORDER BY n DESC LIMIT 40`;
export const tasteText = (tastes) => tastes.map((t) => `${t.user_name}|${t.type}|${t.region || '-'}|${Math.round(t.avg)}|${t.n}`).join('; ') || 'nog geen scores';

// POST /api/ai/pair  { dish }  -> beste wijnen uit de eigen kelder bij een gerecht
export async function pairFromCellar(req, env, { user }) {
  await aiLimit(env, user);
  const body = await readJson(req, 10_000);
  const dish = str(body.dish, { max: 300, required: true, name: 'Gerecht' });
  const wines = (await env.DB.prepare(
    `SELECT w.id, w.name, w.producer, w.country, w.region, w.type, w.vintage, w.grapes, w.alcohol, w.body, w.sweetness, w.tannin, w.acidity, w.drink_from, w.drink_until, w.peak_from, w.peak_until, w.food_pairings,
            COUNT(b.id) AS bottles
     FROM wines w JOIN bottles b ON b.wine_id = w.id AND b.status = 'in_cellar' GROUP BY w.id LIMIT 400`
  ).all()).results;
  if (!wines.length) return json({ suggestions: [], summary: 'De kelder is leeg.' });
  const [scores, tastes] = await Promise.all([scoresPerWine(env), env.DB.prepare(TASTE_SQL).all()]);
  const compact = wines.map((w) => `${w.id}|${w.producer || ''} ${w.name}${w.vintage ? ' ' + w.vintage : ''}|${w.type}|${w.country || ''} ${w.region || ''}|${(JSON.parse(w.grapes || '[]')).join('/')}|${w.body || ''}|${w.sweetness || ''}|${w.tannin || '?'}|${w.acidity || '?'}|${w.alcohol ? `${w.alcohol}%` : '?'}|${scores.of(w.id)}|drink ${w.drink_from || '?'}-${w.drink_until || '?'} (${DRINK_STATUS_LABELS[drinkStatus(w)].toLowerCase()})|${w.bottles} fles(sen)`).join('\n');
  const result = await chat(env, [
    { role: 'system', content: `Je bent een sommelier die uitsluitend wijnen uit de kelder van het huishouden aanbeveelt. Het is ${new Date().getFullYear()}. Antwoord uitsluitend met JSON: {"summary": "1-2 zinnen", "suggestions": [{"wine_id": "id uit de lijst", "score": 0-100, "reason": "waarom dit past, Nederlands, max 2 zinnen", "serving_tip": "korte serveertip"}]}. Geef maximaal 5 suggesties, beste eerst. ${PAIRING_RULES}Houd rekening met drinkvensters (liever wijnen die nu op z'n best zijn of snel gedronken moeten worden; geen wijnen die te jong zijn als er een goed alternatief is).` },
    { role: 'user', content: `Gerecht: ${dish}\n\nSmaakprofiel (persoon|type|streek|gem. score|aantal): ${tasteText(tastes.results)}\n\nKelder (id|wijn|type|herkomst|druiven|body|zoetheid|tannine|zuren|alcohol|eigen scores|drinkvenster|voorraad):\n${compact}` },
  ], { maxTokens: 900, action: 'gerecht' });
  const ids = new Set(wines.map((w) => w.id));
  const suggestions = (Array.isArray(result.suggestions) ? result.suggestions : [])
    .filter((s) => ids.has(s.wine_id))
    .slice(0, 5)
    .map((s) => ({ wine_id: s.wine_id, score: safeNum(s.score, 0, 100), reason: str(s.reason, { max: 500 }), serving_tip: str(s.serving_tip, { max: 200 }) }));
  return json({ summary: str(result.summary, { max: 500 }), suggestions });
}

// POST /api/ai/dishes  { wine_id }  -> gerechten die bij een wijn passen
export async function dishesForWine(req, env, { user }) {
  await aiLimit(env, user);
  const body = await readJson(req, 10_000);
  const w = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(str(body.wine_id, { max: 60, required: true, name: 'wine_id' })).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  const result = await chat(env, [
    { role: 'system', content: 'Je bent een sommelier. Antwoord uitsluitend met JSON: {"dishes": [{"name": "gerecht", "why": "korte reden"}], "avoid": ["wat juist niet past"]}. Geef 6-8 gerechten (Nederlandse keuken en internationaal), Nederlands.' },
    { role: 'user', content: `Wijn: ${[w.producer, w.name, w.vintage].filter(Boolean).join(' ')}, ${w.type}, ${w.country || ''} ${w.region || ''}, druiven: ${JSON.parse(w.grapes || '[]').join(', ')}, body: ${w.body || '?'}, zoetheid: ${w.sweetness || '?'}.` },
  ], { maxTokens: 700, action: 'gerechten' });
  const dishes = (Array.isArray(result.dishes) ? result.dishes : []).slice(0, 10).map((d) => ({ name: str(d.name, { max: 100 }), why: str(d.why, { max: 300 }) }));
  if (dishes.length) {
    const existing = JSON.parse(w.food_pairings || '[]');
    const merged = [...new Set([...existing, ...dishes.map((d) => d.name).filter(Boolean)])].slice(0, 40);
    await env.DB.prepare('UPDATE wines SET food_pairings = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(merged), nowIso(), w.id).run();
  }
  return json({ dishes, avoid: Array.isArray(result.avoid) ? result.avoid.slice(0, 5).map((a) => String(a).slice(0, 100)) : [] });
}

// ---- AI-check van een bestaande wijn --------------------------------------------------------

// Velden die de AI-check mag voorstellen. Prijs, notities, favoriet, flessen en foto's blijven buiten schot.
export const REVIEW_FIELDS = ['name', 'producer', 'country', 'region', 'appellation', 'type', 'vintage', 'grapes', 'alcohol', 'volume_ml',
  'sweetness', 'body', 'tannin', 'acidity', 'aging_wine', 'drink_from', 'drink_until', 'peak_from', 'peak_until', 'development',
  'serving_temp', 'decant_minutes', 'food_pairings', 'description', 'tasting_profile'];
const MAX_REVIEW_PHOTO_BYTES = 3_700_000; // ~5 MB als base64, de grens van de aanbieders per afbeelding

function toBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

// Opgeslagen etiketfoto als data-URL voor de AI; null als die ontbreekt, te groot is of een formaat heeft dat de AI niet leest.
async function storedPhotoDataUrl(env, key) {
  if (!key) return null;
  const obj = await getOwnPhoto(env, key);
  if (!obj) return null;
  const type = obj.httpMetadata?.contentType || 'image/jpeg';
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
  if (!bytes.length || bytes.length > MAX_REVIEW_PHOTO_BYTES) return null;
  return `data:${type};base64,${toBase64(bytes)}`;
}

function parseStored(v, fallback) {
  if (!v) return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}

function reviewCurrent(w) {
  const current = {};
  for (const f of REVIEW_FIELDS) current[f] = w[f] ?? null;
  current.grapes = parseStored(w.grapes, []);
  current.food_pairings = parseStored(w.food_pairings, []);
  current.tasting_profile = parseStored(w.tasting_profile, null);
  current.aging_wine = !!w.aging_wine;
  return current;
}

function reviewTastingProfile(tp) {
  if (!tp || typeof tp !== 'object' || Array.isArray(tp)) return null;
  const out = {};
  for (const k of ['aromas', 'flavors']) {
    const list = Array.isArray(tp[k]) ? tp[k].map((x) => String(x).trim().slice(0, 60)).filter(Boolean).slice(0, 20) : [];
    if (list.length) out[k] = list;
  }
  const finish = typeof tp.finish === 'string' ? tp.finish.trim().slice(0, 200) : '';
  if (finish) out.finish = finish;
  return Object.keys(out).length ? out : null;
}

// Alleen velden waarvoor de AI echt een waarde gaf; null/leeg betekent "bestaande waarde laten staan".
function reviewProposal(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const s = sanitizeRecognition(r);
  const out = {};
  for (const f of ['name', 'producer', 'country', 'region', 'appellation', 'sweetness', 'body', 'tannin', 'acidity', 'development', 'serving_temp', 'description']) if (s[f]) out[f] = s[f];
  for (const f of ['vintage', 'alcohol', 'drink_from', 'drink_until', 'peak_from', 'peak_until', 'decant_minutes']) if (s[f] !== null) out[f] = s[f];
  if (WINE_TYPES.includes(r.type)) out.type = r.type;
  if (r.volume_ml !== undefined && r.volume_ml !== null && safeNum(r.volume_ml, 50, 30000, true) !== null) out.volume_ml = s.volume_ml;
  if (typeof r.aging_wine === 'boolean') out.aging_wine = r.aging_wine;
  if (s.grapes.length) out.grapes = s.grapes;
  if (s.food_pairings.length) out.food_pairings = s.food_pairings;
  const tp = reviewTastingProfile(r.tasting_profile);
  if (tp) out.tasting_profile = tp;
  return out;
}

const normText = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
function sameValue(a, b) {
  const empty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  if (empty(a) && empty(b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    const list = (v) => (Array.isArray(v) ? v : []).map(normText).join('|');
    return list(a) === list(b);
  }
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  if (typeof a === 'boolean' || typeof b === 'boolean') return !!a === !!b;
  return normText(a) === normText(b);
}

// POST /api/ai/review  { wine_id, model?, effort?, use_photos? }  -> voorstel per veld; er wordt niets opgeslagen.
// Toepassen gebeurt daarna door de gebruiker (PUT /api/wines/:id met de gekozen wijzigingen).
export async function reviewWine(req, env, { user }) {
  const body = await readJson(req, 5_000);
  const wineId = str(body.wine_id, { max: 60, required: true, name: 'wine_id' });
  const cfg = effortFor(modelFor(await aiConfig(env), body.model), body.effort);
  const effort = effectiveEffort(cfg);
  const w = await env.DB.prepare('SELECT * FROM wines WHERE id = ?').bind(wineId).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  await aiLimit(env, user);

  const photos = body.use_photos === false ? [] : (await Promise.all([w.label_image_key, w.back_image_key].map((key) => storedPhotoDataUrl(env, key)))).filter(Boolean);
  const current = reviewCurrent(w);
  const year = new Date().getFullYear();
  const photoText = photos.length === 2 ? 'Foto 1 is de voorkant (hoofdetiket), foto 2 de achterkant van de fles.'
    : photos.length === 1 ? 'Er is één foto van het etiket.' : 'Er zijn geen foto\'s; werk op basis van de gegevens en je kennis.';
  const result = await chat(env, [
    {
      role: 'system',
      content:
        `Je bent een ervaren sommelier en wijnkenner. Je controleert de registratie van een wijn in een wijnkelder-app en verbetert die. ` +
        `Antwoord uitsluitend met geldige JSON volgens dit schema (Nederlandse teksten), plus het veld "review_note": "1-3 zinnen: wat je hebt gecorrigeerd of aangevuld en waarom":\n${WINE_SCHEMA_HINT}\n` +
        `Regels: controleer elk veld; corrigeer wat onjuist is en vul ontbrekende gegevens aan. Herhaal gegevens die kloppen ongewijzigd. ` +
        `Gebruik null alleen als je het echt niet weet; de bestaande waarde blijft dan staan. Verzin geen jaargang. ` +
        `Als er foto's zijn, zijn die leidend voor naam, producent, jaargang, appellatie, alcohol en inhoud. Schrijf de producent zoals die gangbaar wordt geschreven. ` +
        `${windowRules(year)}Beoordeel ook het bestaande drinkvenster opnieuw volgens deze regels; het kan te ruim zijn. Geef bij een ander venster alle vier de jaartallen. "confidence" is 0-1 hoe zeker je bent van de identiteit van de wijn.`,
    },
    {
      role: 'user',
      content: [
        { type: 'text', text: `Huidige gegevens van de wijn:\n${JSON.stringify(current).slice(0, 12000)}\n\n${photoText}` },
        ...photos.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } })),
      ],
    },
  ], { maxTokens: 2200, model: cfg.model, effort: cfg.effort || undefined, action: 'check', reuse: true });

  const proposal = reviewProposal(result);
  // Past het voorstel niet bij de jaartallen die blijven staan, dan geen half venster voorstellen.
  const merged = { ...current, ...proposal };
  if (!windowOrdered(WINDOW_FIELDS.map((f) => merged[f]))) for (const f of WINDOW_FIELDS) delete proposal[f];
  const changes = REVIEW_FIELDS.filter((f) => Object.hasOwn(proposal, f) && !sameValue(current[f], proposal[f]))
    .map((field) => ({ field, from: current[field], to: proposal[field] }));
  // Bevestigd venster: de app vinkt een afwijkend voorstel niet vooraf aan. Komt de AI op hetzelfde venster uit, dan
  // bewaren we alleen haar zekerheid; de bron blijft wat die was.
  const ai = windowAi(merged, result?.window_confidence);
  const windowChanged = changes.some((c) => WINDOW_FIELDS.includes(c.field));
  const aiGaveWindow = WINDOW_FIELDS.some((f) => Object.hasOwn(proposal, f));
  if (aiGaveWindow && !windowChanged && ai?.confidence && !['manual', 'producer'].includes(w.window_source) && await hasWindowMeta(env)) {
    await env.DB.prepare('UPDATE wines SET window_confidence = ? WHERE id = ?').bind(ai.confidence, w.id).run();
  }
  const note = typeof result?.review_note === 'string' ? result.review_note.trim().slice(0, 1000) || null : null;
  // De zekerheid is een oordeel over de identiteit van de wijn, geen wijngegeven: die wordt altijd bijgewerkt (ook als je
  // het voorstel niet overneemt), zodat de kelder het meest recente AI-oordeel toont. "Gewijzigd" blijft ongemoeid.
  const confidence = safeNum(result?.confidence, 0, 1);
  if (confidence !== null && await hasAiConfidence(env)) await env.DB.prepare('UPDATE wines SET ai_confidence = ? WHERE id = ?').bind(confidence, w.id).run();
  await logActivity(env, user.id, 'ai.review', 'wine', w.id, { name: w.name, model: cfg.model, effort, photos: photos.length, changes: changes.map((c) => c.field) });
  return json({ wine_id: w.id, model: cfg.model, effort, photos: photos.length, confidence, note, changes, window_confidence: ai?.confidence ?? null, window_confirmed: !!w.window_confirmed_at });
}
