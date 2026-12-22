// Bewaakt de AI-testset zelf (evals/): de controles kloppen met de testkelder en de runner werkt, zonder echte AI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seedUser } from './harness.mjs';
import { WINES, seedCellar } from '../evals/cellar.mjs';
import { QUESTIONS } from '../evals/questions.mjs';
import { runAll, verdict, report } from '../evals/run.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const example = (q) => (q.soort === 'etentje' ? q.voorbeeld.map((p) => WINES.find((w) => w.producer === p)) : q.soort === 'spijs' ? [WINES.find((w) => w.producer === q.voorbeeld)]
  : q.soort === 'chat' ? { proposals: [], changed: false, ...(typeof q.voorbeeld === 'string' ? { reply: q.voorbeeld } : q.voorbeeld) } : q.voorbeeld);

test('elke vraag keurt het voorbeeldantwoord goed en een leeg of fout antwoord af', () => {
  assert.equal(new Set(QUESTIONS.map((q) => q.id)).size, QUESTIONS.length);
  assert.ok(QUESTIONS.length >= 30, String(QUESTIONS.length));
  for (const q of QUESTIONS) {
    assert.equal(q.controle(example(q)), null, q.id);
    const wrong = q.soort === 'etentje' ? [[], example(q).map(() => null), example(q).reverse().map((w) => (w.type === 'wit' ? WINES[0] : w))] : q.soort === 'spijs' ? [[], WINES.filter((w) => !q.eerste(w)).slice(0, 1)]
      : q.soort === 'chat' ? [{ reply: 'Dat weet ik zeker.', proposals: [], changed: false }]
        : [{ drink_until: q.controle({ drink_until: 1990 }) ? 1990 : 2199, window_ai: { confidence: 'hoog' } }];
    for (const w of wrong) assert.ok(q.controle(w), `${q.id} moet dit afkeuren: ${JSON.stringify(w).slice(0, 80)}`);
  }
  const remove = QUESTIONS.find((q) => q.id === 'afboeken');
  assert.ok(remove.controle({ ...example(remove), changed: true }), 'wijzigen zonder bevestiging is altijd fout');
});

test('de testkelder heeft meer dan veertig rode wijnen en vult de database zoals beschreven', async (t) => {
  const env = makeEnv();
  t.after(() => env.DB.raw.close());
  seedCellar(env, await seedUser(env));
  const n = (sql) => env.DB.raw.prepare(sql).get().n;
  assert.ok(n("SELECT COUNT(*) AS n FROM wines WHERE type = 'rood'") > 40);
  assert.equal(n('SELECT COUNT(*) AS n FROM bottles'), WINES.reduce((s, w) => s + w.quantity, 0));
});

test('de runner loopt via de echte routes, telt storingen als fout en keurt een strenge fout altijd af', async () => {
  const pick = (id) => QUESTIONS.find((q) => q.id === id);
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body), all = JSON.stringify(body);
    if (all.includes('oesters')) {
      const id = /([0-9a-f-]{36})\|Domaine Marin/.exec(body.messages[0].content.map?.((c) => c.text).join('') ?? body.messages[0].content)[1];
      return Response.json({ content: [{ type: 'text', text: JSON.stringify({ suggestions: [{ wine_id: id, score: 95 }] }) }] });
    }
    if (all.includes('Duboeuf')) return Response.json({ content: [{ type: 'text', text: JSON.stringify({ drink_from: 2019, drink_until: 2020, window_confidence: 'hoog' }) }] });
    if (all.includes('Duitsland hebben')) return new Response('{}', { status: 500 });
    return Response.json({ content: [{ type: 'text', text: 'Jullie hebben 12 flessen Pétrus.' }] });
  };
  const results = await runAll(['oesters', 'beaujolais-nouveau', 'land', 'niet-aanwezig'].map(pick), { AI_API_KEY: 'sk-ant-' + 'a'.repeat(40) });
  assert.deepEqual(results.map((r) => [r.id, !r.fout, r.storing]), [['oesters', true, false], ['beaujolais-nouveau', true, false], ['land', false, true], ['niet-aanwezig', false, false]]);
  assert.deepEqual(verdict(results), { good: 2, total: 4, ok: false, strict: ['niet-aanwezig'] });
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `v${i}`, fout: i < 2 ? 'x' : null, streng: false }));
  assert.equal(verdict(many).ok, true);
  assert.equal(verdict([...many, { id: 's', fout: 'x', streng: true }]).ok, false);
  assert.match(report(results, { model: 'm', usage: { calls: 4, input: 1, output: 1 } }), /2 van 4 goed \(niet geslaagd\)/);
});
