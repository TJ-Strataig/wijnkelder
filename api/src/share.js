// Een wijn delen met iemand zonder toegang tot de app: een openbare, alleen-lezen pagina op /s/<token>.
//
// Het token (128 bits, willekeurig) is de enige toegang. Uitzetten verwijdert het token; opnieuw aanzetten geeft een
// nieuw token, dus een oude link komt nooit terug. De pagina toont alleen wat hier uitdrukkelijk wordt gekozen: de wijn,
// de etiketfoto's en (naar keuze) de proefnotities. Prijzen, plek, voorraad, aankoopgegevens, gevers en de eigen notitie
// bij de wijn worden niet eens opgevraagd.
import { HttpError, json, readJson, randomToken, logActivity, getOwnPhoto, SECURITY_HEADERS } from './util.js';
import { gdb, householdOf, tenantEnv } from './tenant.js';

const TOKEN_RE = /^[A-Za-z0-9_-]{22}$/;
const missingTable = (e) => /no such table/i.test(String(e?.message));

async function withTable(fn) {
  try { return await fn(); } catch (e) {
    if (missingTable(e)) throw new HttpError(503, 'Delen werkt pas na databasemigratie 0018 (zie README).');
    throw e;
  }
}

// ---- in de app (ingelogd) ----------------------------------------------------------------------------------------

async function ownWine(env, id) {
  const w = await env.DB.prepare('SELECT id, name FROM wines WHERE id = ?').bind(id).first();
  if (!w) throw new HttpError(404, 'Wijn niet gevonden.');
  return w;
}

const findShare = (env, wineId) => gdb(env).prepare('SELECT token, include_notes FROM wine_shares WHERE wine_id = ? AND household_id IS ?').bind(wineId, householdOf(env)).first();

async function shareState(env, wineId) {
  const row = await withTable(() => findShare(env, wineId));
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM tasting_notes WHERE wine_id = ?').bind(wineId).first();
  return json({ share: row ? { path: `/s/${row.token}`, include_notes: !!row.include_notes } : null, tasting_count: n });
}

export async function getShare(req, env, { params }) {
  await ownWine(env, params.id);
  return shareState(env, params.id);
}

// POST { include_notes } — link aanzetten, of bij een bestaande link alleen de keuze voor proefnotities wijzigen.
export async function setShare(req, env, { user, params }) {
  const body = await readJson(req, 1000);
  const w = await ownWine(env, params.id);
  const notes = body.include_notes === false ? 0 : 1;
  const token = randomToken(16);
  await withTable(() => gdb(env).prepare(
    `INSERT INTO wine_shares (token, household_id, wine_id, include_notes, created_by) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(wine_id) DO UPDATE SET include_notes = excluded.include_notes`
  ).bind(token, householdOf(env), w.id, notes, user.id).run());
  if ((await findShare(env, w.id))?.token === token) await logActivity(env, user.id, 'wine.shared', 'wine', w.id, { name: w.name });
  return shareState(env, w.id);
}

export async function deleteShare(req, env, { user, params }) {
  const w = await ownWine(env, params.id);
  const res = await withTable(() => gdb(env).prepare('DELETE FROM wine_shares WHERE wine_id = ? AND household_id IS ?').bind(w.id, householdOf(env)).run());
  if (res.meta.changes) await logActivity(env, user.id, 'wine.unshared', 'wine', w.id, { name: w.name });
  return shareState(env, w.id);
}

/** Bij het verwijderen van een wijn: de link mee weg. Zonder migratie 0018 is er niets te doen. */
export async function removeShare(env, wineId) {
  try {
    await gdb(env).prepare('DELETE FROM wine_shares WHERE wine_id = ? AND household_id IS ?').bind(wineId, householdOf(env)).run();
  } catch (e) { if (!missingTable(e)) throw e; }
}

// ---- openbaar ----------------------------------------------------------------------------------------------------

// Token → { share, env van het juiste huishouden }, of null als de link niet (meer) bestaat of de wijnkelder uitstaat.
async function openShare(env, token) {
  if (!TOKEN_RE.test(token)) return null;
  try {
    const share = await env.DB.prepare(
      `SELECT s.household_id, s.wine_id, s.include_notes FROM wine_shares s LEFT JOIN households h ON h.id = s.household_id
       WHERE s.token = ? AND (s.household_id IS NULL OR h.disabled = 0)`
    ).bind(token).first();
    return share ? { share, env: tenantEnv(env, share.household_id) } : null;
  } catch (e) {
    if (missingTable(e)) return null;
    throw e;
  }
}

const HTML_HEADERS = {
  ...SECURITY_HEADERS, // no-store: uitzetten werkt meteen
  'Content-Type': 'text/html; charset=utf-8',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export async function sharePhoto(req, env, { params }) {
  const open = await openShare(env, params.token);
  const column = params.side === 'achter' ? 'back_image_key' : 'label_image_key';
  const w = open && await open.env.DB.prepare(`SELECT ${column} AS k FROM wines WHERE id = ?`).bind(open.share.wine_id).first();
  const obj = w?.k ? await getOwnPhoto(open.env, w.k) : null;
  if (!obj) throw new HttpError(404, 'Foto niet gevonden.');
  return new Response(obj.body, {
    headers: { ...SECURITY_HEADERS, 'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'" },
  });
}

export async function sharePage(req, env, { params }) {
  const open = await openShare(env, params.token);
  const w = open && await open.env.DB.prepare(
    `SELECT name, producer, vintage, type, country, region, appellation, grapes, alcohol, volume_ml, sweetness, body, tannin, acidity,
            drink_from, drink_until, peak_from, peak_until, serving_temp, decant_minutes, food_pairings, description, label_image_key, back_image_key
     FROM wines WHERE id = ?`
  ).bind(open.share.wine_id).first();
  if (!w) {
    return new Response(page({ title: 'Deze link werkt niet meer', body: '<h1>Deze link werkt niet meer</h1><p class="muted">De wijn wordt niet meer gedeeld, of de link is niet compleet. Vraag de afzender om een nieuwe link.</p>' }), { status: 404, headers: HTML_HEADERS });
  }
  const notes = open.share.include_notes ? (await open.env.DB.prepare(
    `SELECT t.tasted_at, t.rating, t.appearance, t.nose, t.palate, t.finish, t.notes, t.paired_with, u.name AS user_name
     FROM tasting_notes t JOIN users u ON u.id = t.user_id WHERE t.wine_id = ? ORDER BY t.tasted_at DESC`
  ).bind(open.share.wine_id).all()).results : [];
  return new Response(winePage(w, notes, `${new URL(req.url).origin}/s/${params.token}`), { headers: HTML_HEADERS });
}

// ---- opmaak ------------------------------------------------------------------------------------------------------

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = (v) => esc(v).replace(/\r?\n/g, '<br>');
const list = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a.join(', ') : ''; } catch { return ''; } };
const dec = (n) => String(n).replace('.', ',');
const TYPES = { rood: 'Rode wijn', wit: 'Witte wijn', rose: 'Rosé', mousserend: 'Mousserende wijn', port: 'Port', dessert: 'Dessertwijn', versterkt: 'Versterkte wijn', oranje: 'Oranje wijn' };
const MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
function date(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v || '');
  return m ? `${Number(m[3])} ${MONTHS[m[2] - 1]} ${m[1]}` : '';
}
function period(from, until) {
  if (from && until) return from === until ? String(from) : `${from} – ${until}`;
  return from ? `vanaf ${from}` : until ? `tot en met ${until}` : '';
}
function facts(rows) {
  const filled = rows.filter(([, v]) => v);
  return filled.length ? `<dl>${filled.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
}

function winePage(w, notes, url) {
  const heading = [w.name, w.vintage].filter(Boolean).join(' ');
  const title = [w.producer, heading].filter(Boolean).join(' – ');
  const origin = [...new Set([w.appellation, w.region, w.country].filter(Boolean))].join(', ');
  const sub = [TYPES[w.type], origin].filter(Boolean).join(' · ');
  const grapes = list(w.grapes);
  const rated = notes.filter((n) => n.rating);
  const avg = rated.length ? Math.round(rated.reduce((s, n) => s + n.rating, 0) / rated.length) : null;
  const description = [sub, grapes, avg ? `${avg}/100` : '', w.description].filter(Boolean).join(' · ').slice(0, 280);
  const photo = (side, alt) => `<img src="${esc(url)}/${side}" alt="${alt}">`;
  const photos = [w.label_image_key && photo('voor', 'Etiket, voorkant'), w.back_image_key && photo('achter', 'Etiket, achterkant')].filter(Boolean);

  const wine = facts([
    ['Druiven', grapes],
    ['Alcohol', w.alcohol ? `${dec(w.alcohol)}%` : ''],
    ['Inhoud', w.volume_ml ? `${dec(w.volume_ml / 10)} cl` : ''],
    ['Stijl', [w.sweetness, w.body && `${w.body} van body`, w.tannin && `tannine ${w.tannin}`, w.acidity && `zuren ${w.acidity}`].filter(Boolean).join(', ')],
    ['Drinken', period(w.drink_from, w.drink_until)],
    ['Op z’n best', period(w.peak_from, w.peak_until)],
    ['Serveren', [w.serving_temp, w.decant_minutes ? `${w.decant_minutes} minuten decanteren` : ''].filter(Boolean).join(', ')],
    ['Lekker bij', list(w.food_pairings)],
  ]);
  const head = `<meta name="description" content="${esc(description)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Wijnkelder">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(url)}">
${w.label_image_key ? `<meta property="og:image" content="${esc(url)}/voor">\n<meta name="twitter:card" content="summary_large_image">` : ''}`;
  const body = `${photos.length ? `<div class="photos">${photos.join('')}</div>` : ''}
${w.producer ? `<p class="house">${esc(w.producer)}</p>` : ''}
<h1>${esc(heading)}</h1>
${sub ? `<p class="muted">${esc(sub)}</p>` : ''}
${avg ? `<p class="avg"><b>${avg}</b>/100 <span class="muted">${rated.length === 1 ? '1 beoordeling' : `gemiddeld van ${rated.length} beoordelingen`}</span></p>` : ''}
${w.description ? `<p>${lines(w.description)}</p>` : ''}
${wine ? `<h2>De wijn</h2>${wine}` : ''}
${notes.length ? `<h2>Proefnotities</h2>${notes.map(note).join('')}` : ''}`;
  return page({ title, head, body });
}

function note(n) {
  return `<section><p class="who"><b>${esc(n.user_name)}</b> <span class="muted">${date(n.tasted_at)}</span>${n.rating ? `<span class="score">${n.rating}/100</span>` : ''}</p>
${n.notes ? `<p>${lines(n.notes)}</p>` : ''}${facts([['Kleur', n.appearance], ['Neus', n.nose], ['Smaak', n.palate], ['Afdronk', n.finish], ['Gegeten met', n.paired_with]])}</section>`;
}

function page({ title, head = '', body }) {
  return `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} · Wijnkelder</title>
${head}
<style>
:root{--bg:#fbf6ef;--fg:#2b1a1e;--muted:#705a5f;--accent:#96202f;--line:#ebdfd1;--soft:#efe5d8;--serif:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Times New Roman",serif;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#180b0d;--fg:#f1e6dc;--muted:#bfa79f;--accent:#eab98c;--line:#46292c;--soft:#2b1719}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:var(--bg);color:var(--fg);overflow-wrap:break-word}
header{background:#4a0612;color:#f0bf7c;padding:14px 16px;font:600 1.1rem/1.3 var(--serif)}
header span,main{display:block;max-width:680px;margin:0 auto}
main{padding:16px 16px 48px}
.photos{display:flex;gap:10px;margin-bottom:18px}
.photos img{flex:1 1 0;min-width:0;width:100%;max-height:65vh;object-fit:contain;border-radius:14px;background:var(--soft)}
h1{font:600 1.9rem/1.15 var(--serif);margin:0 0 6px}
h2{font:600 1.35rem/1.2 var(--serif);border-top:1px solid var(--line);margin:26px 0 12px;padding-top:22px}
p{margin:0 0 10px}.muted{color:var(--muted)}.house{color:var(--accent);font-weight:600;margin:0 0 2px}
.avg b,.score{font-family:var(--serif);color:var(--accent)}.avg b{font-size:1.6rem}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0}dt{color:var(--muted)}dd{margin:0;min-width:0}
section+section{border-top:1px solid var(--line);margin-top:18px;padding-top:18px}
.who{display:flex;gap:8px;align-items:baseline}.score{margin-left:auto;font-weight:600;font-size:1.15rem}
</style>
</head>
<body><header><span>Wijnkelder</span></header><main>
${body}
</main></body></html>`;
}
