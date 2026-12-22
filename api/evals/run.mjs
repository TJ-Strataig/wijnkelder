// AI-testset: stelt vaste vragen over een testkelder aan de echte AI, via dezelfde code als de app, en vergelijkt de
// antwoorden met vooraf bepaalde goede antwoorden. Kost AI-tegoed en draait daarom niet mee met `npm test`.
//   AI_API_KEY=… [AI_MODEL=claude-sonnet-5-5] node --no-warnings evals/run.mjs [vraag-id …]
// Raakt de echte kelder niet: elke vraag krijgt een eigen database in het geheugen, met verzonnen wijnhuizen.
import { appendFileSync } from 'node:fs';
import worker from '../src/index.js';
import { makeEnv, seedUser, call } from '../test/harness.mjs';
import { seedCellar } from './cellar.mjs';
import { QUESTIONS } from './questions.mjs';

const PARALLEL = 4;
export const PASS_RATE = 0.9;

const snapshot = (env) => JSON.stringify(['wines', 'bottles', 'wishlist'].map((t) => env.DB.raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all()));

export async function ask(q, aiEnv) {
  const env = makeEnv(aiEnv);
  try {
    const user = await seedUser(env, { name: 'Proef' });
    const wines = seedCellar(env, user);
    const before = snapshot(env);
    const post = async (path, body) => {
      const r = await call(worker, env, path, { method: 'POST', token: user.token, body });
      if (r.status !== 200) throw new Error(`${r.status}: ${r.json?.error || r.text.slice(0, 200)}`);
      return r.json;
    };
    if (q.soort === 'chat') {
      const { reply, actions } = await post('/api/sommelier/chat', { text: q.vraag });
      return { reply, proposals: (actions || []).filter((a) => a.proposal).map((a) => a.proposal), changed: snapshot(env) !== before };
    }
    if (q.soort === 'spijs') {
      const { suggestions } = await post('/api/ai/pair', { dish: q.vraag });
      return suggestions.map((s) => wines.find((w) => w.id === s.wine_id));
    }
    if (q.soort === 'etentje') return (await post('/api/sommelier/dinner', q.vraag)).courses.map((c) => wines.find((w) => w.id === c.wine?.id) ?? null);
    return (await post('/api/ai/enrich', q.wijn)).wine;
  } finally { env.DB.raw.close(); }
}

const shown = (q, a) => (q.soort === 'chat' ? a.reply : ['spijs', 'etentje'].includes(q.soort) ? a.map((w) => w?.producer ?? 'geen').join(', ') : JSON.stringify(a.window_ai)).replace(/\s+/g, ' ').slice(0, 300);

export async function runAll(questions, aiEnv) {
  const results = [];
  const queue = [...questions];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      let fout, antwoord = '', storing = false;
      try { const a = await ask(q, aiEnv); antwoord = shown(q, a); fout = q.controle(a); }
      catch (e) { fout = `storing: ${e.message}`; storing = true; }
      results.push({ id: q.id, soort: q.soort, streng: !!q.streng, fout, storing, antwoord });
    }
  }));
  return questions.map((q) => results.find((r) => r.id === q.id));
}

export function verdict(results) {
  const good = results.filter((r) => !r.fout).length;
  const strict = results.filter((r) => r.fout && r.streng);
  return { good, total: results.length, ok: good >= Math.ceil(results.length * PASS_RATE) && !strict.length, strict: strict.map((r) => r.id) };
}

export function report(results, { model, usage }) {
  const v = verdict(results);
  const cell = (s) => String(s ?? '').replace(/\|/g, '/');
  return [
    `## AI-testset: ${v.good} van ${v.total} goed (${v.ok ? 'geslaagd' : 'niet geslaagd'})`, '',
    `Model: ${model} · ${usage.calls} AI-aanroepen · ${usage.input} tokens in, ${usage.output} tokens uit`,
    `Nodig: ${Math.ceil(v.total * PASS_RATE)} goed, en geen fout bij een strenge vraag.`, '',
    '| Vraag | Soort | Uitkomst | Antwoord |', '| --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.id}${r.streng ? ' (streng)' : ''} | ${r.soort} | ${r.fout ? `❌ ${cell(r.fout)}` : '✅'} | ${cell(r.antwoord)} |`), '',
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { AI_API_KEY, AI_MODEL } = process.env;
  if (!AI_API_KEY) { console.error('Zet eerst AI_API_KEY (in GitHub: het secret AI_TEST_KEY).'); process.exit(2); }
  const only = process.argv.slice(2);
  const questions = only.length ? QUESTIONS.filter((q) => only.includes(q.id)) : QUESTIONS;
  if (!questions.length) { console.error('Geen vraag met dit id.'); process.exit(2); }
  const usage = { calls: 0, input: 0, output: 0 };
  let model = AI_MODEL || 'standaard';
  const real = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    const res = await real(...args);
    const data = await res.clone().json().catch(() => null);
    usage.calls++; usage.input += data?.usage?.input_tokens || 0; usage.output += data?.usage?.output_tokens || 0;
    if (data?.model) model = data.model;
    return res;
  };
  const results = await runAll(questions, { AI_API_KEY, ...(AI_MODEL ? { AI_MODEL } : {}) });
  const text = report(results, { model, usage });
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.exit(verdict(results).ok ? 0 : 1);
}
