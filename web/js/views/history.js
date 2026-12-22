// Historie: alle flessen die de kelder hebben verlaten (met de proefnotities bij die fles, ook uit Wijnnotities),
// alle proefnotities en het activiteitenlogboek.
import { el, clear, select, typeLabel, TYPE_ICONS, stars, money, fmtDate, fmtDateTime, REMOVE_REASONS } from '../util.js';
import { api, photoUrl } from '../api.js';
import { tastingNote, wijnnotitiesLink } from './wine.js';
import { WIJNNOTITIES_URL } from '../../config.js';
import { zoomable } from '../lightbox.js';
import { isGallery } from '../design.js';
import { loadWines } from '../data.js';
import { bottleThumb } from '../thumb.js';

const ACTION_LABELS = {
  'wine.created': 'voegde een wijn toe', 'wine.updated': 'bewerkte een wijn', 'wine.checked': 'controleerde een wijn', 'wine.window_confirmed': 'bevestigde een drinkvenster', 'wine.window_unconfirmed': 'trok de bevestiging van een drinkvenster in', 'wine.needs_check': 'markeerde een wijn als te controleren', 'wine.deleted': 'verwijderde een wijn', 'bottles.added': 'voegde flessen toe',
  'bottle.removed': 'haalde een fles uit de kelder', 'bottle.restored': 'zette een fles terug', 'tasting.added': 'schreef een proefnotitie', 'tastings.synced': 'zette proefnotities over', 'user.registered': 'werd lid van het huishouden',
  'user.login': 'logde in', 'invite.created': 'maakte een uitnodiging', 'invite.revoked': 'trok een uitnodiging in', 'user.updated': 'wijzigde een gebruiker', 'user.removed': 'verwijderde een gebruiker',
  'passkey.added': 'voegde een passkey toe', 'passkey.removed': 'verwijderde een passkey', 'ai.recognize': 'liet een etiket herkennen', 'ai.price': 'haalde een prijsindicatie op', 'ai.settings': 'wijzigde de AI-instellingen', 'producer.profiled': 'vroeg een wijnhuisprofiel op', 'wine.created_consumed': 'voegde een al gedronken wijn toe aan de historie', 'bottles.added_consumed': 'voegde een gedronken fles toe aan de historie', 'chat.message': 'sprak met de Sommelier', 'chat.offtopic': 'kreeg een niet-wijnvraag geweigerd door de Sommelier', 'inventory.finished': 'rondde een inventarisatie af', 'ai.restaurant': 'liet een wijnkaart lezen', 'intake.added': 'zette een foto in de beoordelingswachtrij', 'intake.approved': 'keurde een fles uit de wachtrij goed', 'intake.removed': 'verwijderde een item uit de wachtrij', 'intake.cleanup': 'ruimde de wachtrij op', 'wine.located': 'plaatste een wijn op de kaart',
  'link.created': 'maakte een koppeling met een app', 'link.updated': 'wijzigde de rechten van een koppeling', 'link.revoked': 'trok een koppeling met een app in',
};

export async function render(main) {
  main.append(el('h1', { text: isGallery() ? 'Gedronken' : 'Historie' }));
  const tabs = el('div', { class: 'tabs' });
  const body = el('div');
  main.append(tabs, body);
  const views = { flessen: renderBottles, proefnotities: renderTastings, activiteit: renderActivity };
  let active = 'flessen';
  for (const key of Object.keys(views)) {
    const b = el('button', { type: 'button', class: key === active ? 'active' : '', text: key[0].toUpperCase() + key.slice(1) });
    b.addEventListener('click', () => { active = key; tabs.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); show(); });
    tabs.append(b);
  }
  let hist = null;
  async function show() {
    clear(body);
    body.append(el('p', { class: 'muted small', text: 'Laden…' }));
    if (!hist) hist = await api.get('/api/history');
    clear(body);
    await views[active](body, hist);
  }
  show();
}

async function renderBottles(body, hist) {
  const { bottles } = hist;
  if (!bottles.length) return body.append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '📜' }), el('p', { text: 'Nog geen historie. Zodra je een fles opent of weggeeft, verschijnt die hier.' })));
  const reason = select([['', 'Alle redenen'], ...Object.entries(REMOVE_REASONS)]);
  const yearSel = select([['', 'Alle jaren'], ...[...new Set(bottles.map((b) => (b.removed_at || '').slice(0, 4)).filter(Boolean))].sort().reverse().map((y) => [y, y])]);
  const search = el('input', { type: 'search', placeholder: 'Zoek in historie…' });
  body.append(el('div', { class: 'toolbar' }, search, reason, yearSel));
  const summary = el('div', { class: 'muted small', style: { marginBottom: '0.5rem' } });
  const list = el('div', { class: 'card' });
  body.append(summary, list);
  function update() {
    const q = search.value.toLowerCase();
    const rows = bottles.filter((b) => (!reason.value || b.status === reason.value) && (!yearSel.value || (b.removed_at || '').startsWith(yearSel.value)) &&
      (!q || [b.name, b.producer, b.country, b.region, b.vintage, b.removed_note, b.removed_by_name, ...(b.tastings || []).flatMap((t) => [t.notes, t.nose, t.palate, t.user_name])].join(' ').toLowerCase().includes(q)));
    clear(list);
    const spent = rows.reduce((s, b) => s + (b.price || 0), 0);
    summary.textContent = `${rows.length} flessen · ${rows.filter((b) => b.status === 'consumed').length} gedronken${spent ? ` · aankoopwaarde ${money(spent)}` : ''}`;
    for (const b of rows) {
      if (isGallery()) { list.append(galleryBottle(b)); continue; }
      list.append(el('div', { class: 'history-item' },
        b.label_image_url ? zoomable(el('img', { src: photoUrl(b.label_image_url), alt: `Etiket van ${b.name}` })) : el('div', { class: `ph type-${b.type}`, text: TYPE_ICONS[b.type] || '🍇' }),
        el('div', {},
          el('a', { href: `#/wijn/${b.wine_id}`, style: { fontWeight: 600, textDecoration: 'none', color: 'inherit' }, text: `${b.producer ? b.producer + ' · ' : ''}${b.name}${b.vintage ? ' ' + b.vintage : ''}` }),
          el('div', { class: 'small muted', text: [typeLabel(b.type), b.region || b.country, b.gifted ? '🎁 gekregen' : money(b.price)].filter(Boolean).join(' · ') }),
          el('div', { class: 'small', text: `${REMOVE_REASONS[b.status] || b.status} op ${fmtDate(b.removed_at)}${b.removed_by_name ? ` door ${b.removed_by_name}` : ''}${b.removed_note ? ` — ${b.removed_note}` : ''}` }),
          !b.tastings?.length && b.status === 'consumed' ? el('div', { class: 'small' }, wijnnotitiesLink(b.wine_id, '📝 Proefnotitie maken in Wijnnotities ↗', '')) : null),
        b.rating ? el('span', { class: 'stars', title: `${b.rating}/100`, text: stars(b.rating) }) : el('span'),
        b.tastings?.length ? bottleNotes(b.tastings) : null));
    }
    if (!rows.length) list.append(el('p', { class: 'muted center', text: 'Niets gevonden.' }));
  }
  for (const c of [search, reason, yearSel]) c.addEventListener('input', update);
  update();
}

const score = (rating) => el('span', { class: 'history-score', title: `${rating}/100`, text: String(Math.round(rating)) });

// Galerij: foto, naam en score voorop; de notities als gewone tekst eronder.
function galleryBottle(b) {
  return el('article', { class: 'g-item' },
    bottleThumb(b, { zoom: true }),
    el('div', { class: 'g-body' },
      el('div', { class: 'g-head' },
        el('div', {},
          el('h3', {}, el('a', { href: `#/wijn/${b.wine_id}`, text: `${b.name}${b.vintage ? ` ${b.vintage}` : ''}` })),
          b.producer ? el('div', { class: 'muted', text: b.producer }) : null),
        b.rating ? score(b.rating) : null),
      el('div', { class: 'small', text: `${REMOVE_REASONS[b.status] || b.status} op ${fmtDate(b.removed_at)}${b.removed_by_name ? ` door ${b.removed_by_name}` : ''}` }),
      el('div', { class: 'small muted', text: [typeLabel(b.type), b.region || b.country, b.gifted ? 'gekregen' : money(b.price)].filter(Boolean).join(' · ') }),
      b.removed_note ? el('p', { class: 'note-text', text: b.removed_note }) : null,
      b.tastings?.length ? bottleNotes(b.tastings) : null,
      !b.tastings?.length && b.status === 'consumed' ? el('div', { class: 'small' }, wijnnotitiesLink(b.wine_id, 'Proefnotitie maken in Wijnnotities ↗', '')) : null));
}

// Per gedronken fles: de notities in het kort; tik om de hele notitie te zien.
function bottleNotes(tastings) {
  const box = el('div', { class: 'bottle-notes' });
  for (const t of tastings) {
    const summary = t.notes || t.palate || t.nose || '';
    const full = tastingNote(t, null);
    full.hidden = true;
    const toggle = el('button', { type: 'button', class: 'bottle-note', 'aria-expanded': 'false', onClick: () => {
      full.hidden = !full.hidden;
      toggle.setAttribute('aria-expanded', String(!full.hidden));
    } },
    isGallery() ? el('strong', { text: `${t.user_name}${t.rating ? ` ${Math.round(t.rating)}` : ''}` }) : el('span', { text: `📝 ${t.user_name}` }),
    t.rating && !isGallery() ? el('span', { class: 'stars', title: `${t.rating}/100`, text: ` ${stars(t.rating)}` }) : null,
    summary ? el('span', { class: 'muted bottle-note-text', text: `${isGallery() ? ' ' : ' — '}${summary.length > 110 ? `${summary.slice(0, 110).trim()}…` : summary}` }) : null);
    box.append(toggle, full);
  }
  return box;
}

async function renderTastings(body) {
  const { tastings } = await api.get('/api/tastings');
  if (isGallery()) return renderGalleryTastings(body, tastings);
  body.append(el('div', { class: 'card' },
    el('p', { style: { marginTop: 0 }, text: 'Proefnotities maak je in Wijnnotities. Notities bij wijnen uit de kelder komen vanzelf hier binnen (en bij de gedronken fles onder Flessen). Wijzigen of verwijderen doe je in Wijnnotities. Oudere notities die nog in de wijnkelder zijn gemaakt staan er ook tussen.' }),
    el('a', { class: 'btn secondary sm', href: WIJNNOTITIES_URL, target: '_blank', rel: 'noopener', text: 'Wijnnotities openen ↗' })));
  if (!tastings.length) return body.append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '📝' }), el('p', { text: 'Nog geen proefnotities.' })));
  const card = el('div', { class: 'card stack' });
  for (const t of tastings) {
    card.append(el('div', {},
      el('a', { href: `#/wijn/${t.wine_id}`, style: { fontWeight: 600, textDecoration: 'none', color: 'inherit' }, text: `${TYPE_ICONS[t.type] || ''} ${t.producer ? t.producer + ' · ' : ''}${t.wine_name}${t.vintage ? ' ' + t.vintage : ''}` }),
      tastingNote(t, null)));
  }
  body.append(card);
}

// Galerij: per proefmoment één foto met de notities van iedereen die meeproefde.
async function renderGalleryTastings(body, tastings) {
  const photos = new Map((await loadWines().catch(() => [])).map((w) => [w.id, w]));
  const list = el('div', { class: 'card' });
  const groups = new Map();
  for (const t of tastings) {
    const key = `${t.wine_id}|${String(t.tasted_at).slice(0, 10)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  for (const group of groups.values()) {
    const [t] = group;
    list.append(el('article', { class: 'g-item' },
      bottleThumb({ type: t.type, name: t.wine_name, label_image_url: photos.get(t.wine_id)?.label_image_url }, { zoom: true }),
      el('div', { class: 'g-body' },
        el('h3', {}, el('a', { href: `#/wijn/${t.wine_id}`, text: `${t.wine_name}${t.vintage ? ` ${t.vintage}` : ''}` })),
        t.producer ? el('div', { class: 'muted', text: t.producer }) : null,
        group.map((note) => tastingNote(note, null)))));
  }
  if (tastings.length) body.append(list);
  else body.append(el('div', { class: 'empty' }, el('p', { text: 'Nog geen proefnotities.' })));
  body.append(el('div', { class: 'card' },
    el('p', { class: 'small muted', text: 'Proefnotities maak je in Wijnnotities. Notities bij wijnen uit de kelder komen vanzelf hier binnen (en bij de gedronken fles onder Flessen). Wijzigen of verwijderen doe je in Wijnnotities. Oudere notities die nog in de wijnkelder zijn gemaakt staan er ook tussen.' }),
    el('a', { class: 'btn secondary sm', href: WIJNNOTITIES_URL, target: '_blank', rel: 'noopener', text: 'Wijnnotities openen ↗' })));
}

const activityExtra = (d) => [d.name, d.app, d.via ? `via ${d.via}` : null, d.quantity ? `${d.quantity} fles(sen)` : null, d.reason ? REMOVE_REASONS[d.reason] : null, d.rating ? `${d.rating}/100` : null, d.price ? money(d.price) : null].filter(Boolean).join(' · ');

// Galerij: het logboek per dag in plaats van als tabel.
function galleryActivity(body, activity) {
  let day = null;
  let list = null;
  for (const a of activity) {
    const date = fmtDate(a.at);
    if (date !== day) {
      day = date;
      list = el('div', { class: 'g-log' });
      body.append(el('section', { class: 'card' }, el('h2', { text: date }), list));
    }
    const extra = activityExtra(a.details || {});
    const at = fmtDateTime(a.at);
    list.append(el('div', { class: 'g-log-row' },
      el('div', {}, el('strong', { text: a.user_name || 'Systeem' }), ` ${ACTION_LABELS[a.action] || a.action}`, extra ? el('div', { class: 'small muted', text: extra }) : null),
      el('time', { class: 'small muted', text: at.startsWith(date) ? at.slice(date.length).replace(/^[, ]+/, '') : at })));
  }
}

async function renderActivity(body, hist) {
  if (isGallery()) return galleryActivity(body, hist.activity);
  const card = el('div', { class: 'card' });
  const tbl = el('table', { class: 'table' });
  tbl.append(el('thead', {}, el('tr', {}, ['Wanneer', 'Wie', 'Wat'].map((h) => el('th', { text: h })))));
  const tb = el('tbody');
  for (const a of hist.activity) {
    const extra = activityExtra(a.details || {});
    tb.append(el('tr', {}, el('td', { class: 'small muted', text: fmtDateTime(a.at) }), el('td', { text: a.user_name || 'Systeem' }),
      el('td', {}, ACTION_LABELS[a.action] || a.action, extra ? el('div', { class: 'small muted', text: extra }) : null)));
  }
  tbl.append(tb);
  card.append(el('div', { class: 'table-wrap' }, tbl));
  body.append(card);
}
