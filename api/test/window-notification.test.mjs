import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, seedUser, call } from './harness.mjs';
import worker from '../src/index.js';
import { runScheduledNotifications } from '../src/sommelier.js';

test('drinkmelding: elke week andere wijnen, stil als alles genoemd is, en volgend jaar opnieuw', async () => {
  const env = makeEnv(); const u = await seedUser(env);
  const add = (name, extra) => call(worker, env, '/api/wines', { method: 'POST', token: u.token, body: { name, type: 'rood', vintage: 2018, quantity: 1, ...extra } });
  for (const n of ['Een', 'Twee', 'Drie', 'Vier']) assert.equal((await add(n, { drink_from: 2020, drink_until: 2027 })).status, 200);
  await add('Vijf', { drink_from: 2020, drink_until: 2026 });
  await add('Nieuw', { drink_from: 2026, drink_until: 2034 });
  await call(worker, env, '/api/notifications/prefs', { method: 'PUT', token: u.token, body: { weekly_day: null, drink_window: true, low_stock: false } });
  const monday = async (iso) => {
    await env.DB.prepare('UPDATE notification_prefs SET last_window_at = NULL').run();
    await env.DB.prepare('DELETE FROM notifications').run();
    await runScheduledNotifications(env, new Date(iso));
    return (await env.DB.prepare("SELECT body, link FROM notifications WHERE kind = 'drink_window'").all()).results;
  };
  const [first, ...more] = await monday('2026-09-14T07:00:00Z');
  assert.equal(more.length, 0);
  assert.match(first.body, /aan de beurt: Nieuw 2018/);
  assert.match(first.body, /Snel drinken: Vijf 2018/, 'het venster dat het eerst sluit staat voorop');
  assert.equal(first.link, '#/drinkplan');
  const [second] = await monday('2026-09-21T07:00:00Z');
  const names = (b) => ['Een', 'Twee', 'Drie', 'Vier', 'Vijf', 'Nieuw'].filter((n) => b.includes(`${n} `));
  assert.equal(names(second.body).filter((n) => names(first.body).includes(n)).length, 0, 'geen herhaling');
  assert.deepEqual([...names(first.body), ...names(second.body)].sort(), ['Drie', 'Een', 'Nieuw', 'Twee', 'Vier', 'Vijf']);
  assert.deepEqual(await monday('2026-09-28T07:00:00Z'), []);
  assert.equal((await monday('2027-01-04T08:00:00Z')).length, 1);
});
