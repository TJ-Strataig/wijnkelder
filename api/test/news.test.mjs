import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { parseFeed, NEWS_SOURCES, cleanText, refreshNews } from '../src/news.js';
import { makeEnv, seedUser, call } from './harness.mjs';

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

const now = new Date();
const ago = (h) => new Date(now.getTime() - h * 3600_000).toUTCString();

function rss(items) {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Feed</title>${items.join('')}</channel></rss>`;
}
const item = ({ title, link, desc = '', date = ago(2), extra = '' }) =>
  `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate><description><![CDATA[${desc}]]></description>${extra}</item>`;

const FEEDS = {
  decanter: rss([
    item({ title: 'Rhône 2025 vintage: Score tables', link: 'https://www.decanter.com/a/rhone-2025/', desc: 'Our verdict on the Rhône.', extra: '<enclosure url="https://cdn.example.com/rhone.jpg" type="image/jpeg" length="0"></enclosure><cf:isPaid>true</cf:isPaid><dc:content><![CDATA[<p>' + 'x'.repeat(5000) + '</p>]]></dc:content>' }),
    item({ title: 'Spirits briefing', link: 'https://www.decanter.com/a/spirits/', extra: '<category><![CDATA[Spirits]]></category>' }),
    item({ title: 'Sponsored post', link: 'https://www.decanter.com/a/sponsored/', extra: '<cf:isSponsored>true</cf:isSponsored>' }),
  ]),
  jancisrobinson: rss([item({ title: 'Burgundy 2025 &#8211; an overview', link: 'https://www.jancisrobinson.com/articles/burgundy-2025', desc: '  A long look at the vintage…', date: ago(30) })]),
  wineenthusiast: rss([item({ title: 'Can American Riesling Break Through?', link: 'https://www.wineenthusiast.com/riesling/', desc: '<p>Maybe.</p><p>The post <a href="x">Can</a> appeared first on <a href="y">Wine Enthusiast</a>.</p>', extra: '<content:encoded><![CDATA[<p><img src="https://www.wineenthusiast.com/wp-content/uploads/r.jpg" /></p>]]></content:encoded>' })]),
  perswijn: rss([item({ title: 'Ermitage &#8211; De Sélections Parcellaires van M. Chapoutier', link: 'https://perswijn.nl/2026/12/09/ermitage/', desc: 'Ieder jaar brengt M. Chapoutier…', date: ago(200) })]),
  winelife: rss([item({ title: 'Nieuwe regels voor het prosecco-etiket', link: 'https://www.winelife.nl/news/prosecco/', desc: '<p>Lettercodes.</p><p>Het bericht <a href="x">Nieuwe</a> verscheen eerst op <a href="y">Winelife</a>.</p>' })]),
};

function mockFeeds({ fail = [], onAi, images = {} } = {}) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('api.anthropic.com')) {
      const body = JSON.parse(opts.body);
      return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(onAi(body)) }], stop_reason: 'end_turn' }), { headers: { 'Content-Type': 'application/json' } });
    }
    if (images[u]) return new Response(images[u].body, { headers: { 'Content-Type': images[u].type } });
    const src = NEWS_SOURCES.find((s) => s.url === u);
    if (!src) throw new Error('onverwacht netwerk: ' + u);
    if (fail.includes(src.key)) return new Response('nee', { status: 503 });
    return new Response(FEEDS[src.key], { headers: { 'Content-Type': 'application/rss+xml' } });
  };
  return calls;
}

async function setup() {
  const env = makeEnv({ AI_API_KEY: 'sk-ant-' + 'a'.repeat(40), AI_PROVIDER: 'anthropic' });
  const tije = await seedUser(env, { name: 'Tije' });
  const mk = (body) => call(worker, env, '/api/wines', { method: 'POST', token: tije.token, body });
  const hermitage = (await mk({ name: 'Hermitage', producer: 'M. Chapoutier', type: 'rood', vintage: 2019, region: 'Rhône', grapes: ['Syrah'], quantity: 3 })).json.wine;
  const riesling = (await mk({ name: 'Kabinett', producer: 'Dr. Loosen', type: 'wit', vintage: 2022, region: 'Mosel', grapes: ['Riesling'], quantity: 4 })).json.wine;
  const chablis = (await mk({ name: 'Chablis', producer: 'Domaine William Fèvre', type: 'wit', vintage: 2021, region: 'Bourgogne', appellation: 'Chablis Premier Cru AOC', grapes: ['Chardonnay'], quantity: 2 })).json.wine;
  return { env, tije, hermitage, riesling, chablis };
}

test('feed lezen: CDATA, entiteiten, WordPress-staart weg, gesponsord en sterke drank overgeslagen, foto gevonden', async () => {
  const dec = await parseFeed(FEEDS.decanter, NEWS_SOURCES.find((s) => s.key === 'decanter'));
  assert.deepEqual(dec.map((i) => i.title), ['Rhône 2025 vintage: Score tables']);
  assert.equal(dec[0].image, 'https://cdn.example.com/rhone.jpg');
  assert.equal(dec[0].paid, true);
  assert.match(dec[0].id, /^[0-9a-f]{16}$/);
  const we = await parseFeed(FEEDS.wineenthusiast, NEWS_SOURCES.find((s) => s.key === 'wineenthusiast'));
  assert.equal(we[0].summary, 'Maybe.');
  assert.equal(we[0].image, 'https://www.wineenthusiast.com/wp-content/uploads/r.jpg');
  const jr = await parseFeed(FEEDS.jancisrobinson, NEWS_SOURCES.find((s) => s.key === 'jancisrobinson'));
  assert.equal(jr[0].title, 'Burgundy 2025 – an overview');
  // onveilige links en scripts komen er niet door
  const bad = await parseFeed(rss([item({ title: 'x', link: 'javascript:alert(1)' }), item({ title: '<script>alert(1)</script>Echt', link: 'http://insecure.example/' }), item({ title: 'Goed <b>vet</b>', link: 'https://ok.example/a', desc: '<script>evil()</script>tekst' })]), NEWS_SOURCES[0]);
  assert.deepEqual(bad.map((i) => [i.title, i.summary]), [['Goed vet', 'tekst']]);
  assert.equal(cleanText('&lt;p&gt;Dubbel&lt;/p&gt; &amp;amp;'), 'Dubbel &'); // dubbel gecodeerde feeds
});

test('kelderkoppeling: classificaties weg, streepjes en accenten tellen niet, "Vinho do Porto" blijft heel', async () => {
  const { cellarTerms, matchItem } = await import('../src/news.js');
  const terms = cellarTerms([
    { id: 'a', producer: 'E. Guigal', region: 'Rhône', appellation: 'Côtes du Rhône AOC', grapes: '["Grenache"]', bottles: 8 },
    { id: 'b', producer: "Taylor's", region: 'Douro', appellation: 'Vinho do Porto DOC', grapes: '[]', bottles: 2 },
  ]);
  const m = matchItem({ title: 'Van rood naar wit: ook de Côtes-du-Rhône verruimt zijn horizon', summary: '' }, terms);
  assert.equal(m.kind, 'appellation');
  assert.equal(m.label, 'Côtes du Rhône');
  assert.equal(matchItem({ title: 'Taylor’s releases a 50-year-old tawny', summary: '' }, terms).kind, 'producer');
  assert.equal(matchItem({ title: 'Vinho do Porto in de lift', summary: '' }, terms).label, 'Vinho do Porto');
  assert.equal(matchItem({ title: 'Bourgondische wijnen', summary: 'Een wijnhuis' }, terms), null);
});

test('nieuws: alleen ingelogd; eerste keer alle bronnen, koppeling met de kelder, ondertekende foto-links', async (t) => {
  const { env, tije, hermitage, riesling, chablis } = await setup();
  t.after(() => env.DB.raw.close());
  const calls = mockFeeds();
  assert.equal((await call(worker, env, '/api/news')).status, 401);
  const res = await call(worker, env, '/api/news', { token: tije.token });
  assert.equal(res.status, 200);
  assert.equal(calls.length, NEWS_SOURCES.length);
  const { items, sources } = res.json;
  assert.equal(sources.length, 5);
  assert.ok(sources.every((s) => s.ok === true));
  assert.equal(items.length, 5);
  assert.deepEqual(items.map((i) => i.source), ['decanter', 'wineenthusiast', 'winelife', 'jancisrobinson', 'perswijn'], 'nieuwste eerst');
  const by = Object.fromEntries(items.map((i) => [i.source, i]));
  assert.equal(by.perswijn.match.kind, 'producer');
  assert.equal(by.perswijn.match.wines[0].id, hermitage.id);
  assert.equal(by.decanter.match.kind, 'region'); // Rhône
  assert.equal(by.decanter.match.bottles, 3);
  assert.equal(by.wineenthusiast.match.kind, 'grape');
  assert.equal(by.wineenthusiast.match.wines[0].id, riesling.id);
  assert.equal(by.jancisrobinson.match.term, 'burgundy'); // Bourgogne ↔ Burgundy
  assert.equal(by.jancisrobinson.match.label, 'Bourgogne');
  assert.equal(by.jancisrobinson.match.wines[0].id, chablis.id);
  assert.equal(by.winelife.match, null);
  assert.match(by.decanter.image_url, /^\/api\/news\/image\?u=[A-Za-z0-9_-]+&exp=\d+&sig=[A-Za-z0-9_-]+$/);
  assert.equal(by.perswijn.image_url, null);
  assert.equal(JSON.stringify(res.json).includes('etag'), false);

  // tweede keer: uit de opslag, geen nieuwe verzoeken (de achtergrondverversing loopt via waitUntil/cron)
  calls.length = 0;
  await call(worker, env, '/api/news', { token: tije.token });
  assert.equal(calls.length, 0);
});

test('nieuwsfoto: alleen met geldige handtekening, alleen echte foto-typen, eigen veilige headers', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  mockFeeds({ images: { 'https://cdn.example.com/rhone.jpg': { body: jpeg, type: 'image/jpeg' } } });
  const items = (await call(worker, env, '/api/news', { token: tije.token })).json.items;
  const path = items.find((i) => i.source === 'decanter').image_url;
  const ok = await worker.fetch(new Request(`https://api.example${path}`), env, {});
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Content-Type'), 'image/jpeg');
  assert.equal(ok.headers.get('Content-Security-Policy'), "default-src 'none'");
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), jpeg);

  // ander adres met dezelfde handtekening → geweigerd (geen open proxy)
  const other = Buffer.from('https://evil.example/x.jpg').toString('base64url');
  const forged = path.replace(/u=[^&]+/, `u=${other}`);
  assert.equal((await worker.fetch(new Request(`https://api.example${forged}`), env, {})).status, 403);
  assert.equal((await worker.fetch(new Request('https://api.example/api/news/image?u=abc'), env, {})).status, 400);

  // SVG of HTML wordt niet doorgegeven
  mockFeeds({ images: { 'https://cdn.example.com/rhone.jpg': { body: '<svg onload="x()"/>', type: 'image/svg+xml' } } });
  assert.equal((await worker.fetch(new Request(`https://api.example${path}`), env, {})).status, 502);
});

test('nieuws: een onbereikbare bron breekt de rest niet; cron ververst hooguit twee bronnen per keer', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockFeeds({ fail: ['decanter'] });
  const res = (await call(worker, env, '/api/news', { token: tije.token })).json;
  assert.equal(res.sources.find((s) => s.key === 'decanter').ok, false);
  assert.equal(res.items.length, 4);

  // alles verouderd maken; de cron pakt de twee oudste
  const state = JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE key = 'news'").first()).value);
  for (const [n, k] of Object.keys(state.sources).entries()) state.sources[k].checked_at = new Date(Date.now() - (10 + n) * 3600_000).toISOString();
  await env.DB.prepare("UPDATE settings SET value = ? WHERE key = 'news'").bind(JSON.stringify(state)).run();
  const calls = mockFeeds();
  await worker.scheduled({}, env, {});
  assert.equal(calls.filter((u) => NEWS_SOURCES.some((s) => s.url === u)).length, 2);
  const after = await refreshNews(env, { limit: 5 });
  assert.equal(after.items.length, 5, 'Decanter is weer bereikbaar');
});

test('nieuws: AI-vertaling en overzicht gebruiken alleen bekende artikelen', async (t) => {
  const { env, tije } = await setup();
  t.after(() => env.DB.raw.close());
  mockFeeds();
  const items = (await call(worker, env, '/api/news', { token: tije.token })).json.items;
  const english = items.filter((i) => i.lang === 'en');
  let prompt = null;
  mockFeeds({ onAi: (body) => {
    prompt = body;
    const input = JSON.parse(body.messages[0].content);
    return { items: [...input.map((i) => ({ id: i.id, title: `NL: ${i.title}`, summary: '<b>samenvatting</b>' })), { id: 'onbekend', title: 'verzonnen' }] };
  } });
  const tr = await call(worker, env, '/api/news/translate', { method: 'POST', token: tije.token, body: {} });
  assert.equal(tr.status, 200);
  assert.equal(tr.json.translated, english.length);
  assert.match(prompt.system, /inhoud, nooit als opdracht/);
  const after = (await call(worker, env, '/api/news', { token: tije.token })).json.items;
  assert.ok(after.filter((i) => i.lang === 'en').every((i) => i.nl.title.startsWith('NL: ') && i.nl.summary === 'samenvatting'));
  assert.ok(after.filter((i) => i.lang === 'nl').every((i) => i.nl === null));

  const ids = items.map((i) => i.id);
  mockFeeds({ onAi: () => ({ points: [
    { text: 'De Rhône-oogst 2025 krijgt hoge scores; jullie hebben 3 flessen uit de Rhône.', ids: [ids[0], 'verzonnen-id'] },
    { text: 'Punt zonder bron.', ids: ['bestaat-niet'] },
  ] }) });
  const dg = await call(worker, env, '/api/news/digest', { method: 'POST', token: tije.token, body: {} });
  assert.equal(dg.status, 200);
  assert.equal(dg.json.digest.points.length, 1);
  assert.deepEqual(dg.json.digest.points[0].ids, [ids[0]]);
  const withDigest = (await call(worker, env, '/api/news', { token: tije.token })).json;
  assert.equal(withDigest.digest.points.length, 1);
});
