// Wijnnieuws: het laatste van bekende wijnbronnen, met wat raakt aan de eigen kelder bovenaan.
import { el, clear, toast } from '../util.js';
import { api, photoUrl } from '../api.js';
import { heading } from '../design.js';

const FILTER_KEY = 'wijnkelder.news.filter';
const LANG_KEY = 'wijnkelder.news.dutch';
const KIND_LABEL = { producer: 'wijnhuis', appellation: 'herkomstbenaming', region: 'streek', grape: 'druif' };

function load(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, value); } catch { /* alleen gemak */ }
}

function cap(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function timeAgo(iso, now = Date.now()) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.round((now - t) / 60000);
  if (min < 60) return min <= 1 ? 'zojuist' : `${min} min geleden`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} uur geleden`;
  const days = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 1) return 'gisteren';
  if (days < 7) return `${days} dagen geleden`;
  return new Date(t).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' });
}

function groupOf(iso, now = Date.now()) {
  const t = Date.parse(iso || '');
  if (Number.isNaN(t)) return 'Eerder';
  const days = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return 'Vandaag';
  if (days === 1) return 'Gisteren';
  if (days < 7) return 'Deze week';
  return 'Eerder';
}

export async function render(main) {
  const head = el('div', { class: 'news-head' },
    el('h1', { text: 'Wijnnieuws' }),
    el('p', { class: 'muted', text: 'Het laatste uit de wijnwereld, met bovenaan wat over jullie eigen kelder gaat.' }));
  const body = el('div', {}, el('div', { class: 'empty' }, el('div', { class: 'big', text: '📰' }), el('p', { text: 'Nieuws ophalen…' })));
  main.append(head, body);

  let data;
  try {
    data = await api.get('/api/news');
  } catch (e) {
    clear(body).append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '📰' }), el('p', { text: e.message || 'Het nieuws kon niet worden geladen.' })));
    return;
  }
  draw(body, data, () => { clear(main); render(main); });
}

const PAGE = 24;

function draw(body, data, reload, limit = PAGE) {
  const sources = Object.fromEntries(data.sources.map((s) => [s.key, s]));
  const items = data.items;
  let filter = load(FILTER_KEY, 'all');
  let dutch = load(LANG_KEY, '1') === '1';
  const english = items.filter((i) => i.lang !== 'nl');
  const untranslated = english.filter((i) => !i.nl).length;
  const matches = items.filter((i) => i.match);

  clear(body);
  if (!items.length) {
    body.append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '📰' }),
      el('p', { text: 'Er is nog geen nieuws binnen. De bronnen worden elk uur bijgewerkt; probeer het straks opnieuw.' })));
    body.append(sourcesFooter(data.sources));
    return;
  }

  // ---- AI-knoppen
  const aiRow = el('div', { class: 'row news-actions' });
  const digestBtn = el('button', { class: 'btn gold sm', type: 'button', text: data.digest ? '✨ Overzicht vernieuwen' : '✨ Wat speelt er? (AI)' });
  const digestLabel = digestBtn.textContent;
  digestBtn.addEventListener('click', async () => {
    digestBtn.disabled = true; digestBtn.textContent = 'De sommelier leest het nieuws…';
    try { await api.post('/api/news/digest', {}); reload(); } catch (e) { toast(e.message, 'error'); digestBtn.disabled = false; digestBtn.textContent = digestLabel; }
  });
  aiRow.append(digestBtn);
  if (untranslated) {
    const tBtn = el('button', { class: 'btn secondary sm', type: 'button', text: `🇳🇱 Vertaal ${untranslated} Engelse ${untranslated === 1 ? 'kop' : 'koppen'} (AI)` });
    const tLabel = tBtn.textContent;
    tBtn.addEventListener('click', async () => {
      tBtn.disabled = true; tBtn.textContent = 'Vertalen…';
      try { await api.post('/api/news/translate', {}); save(LANG_KEY, '1'); reload(); } catch (e) { toast(e.message, 'error'); tBtn.disabled = false; tBtn.textContent = tLabel; }
    });
    aiRow.append(tBtn);
  }
  if (english.some((i) => i.nl)) {
    const langBtn = el('button', { class: 'btn ghost sm', type: 'button', 'aria-pressed': String(dutch), text: dutch ? '🇬🇧 Origineel tonen' : '🇳🇱 Nederlands tonen' });
    langBtn.addEventListener('click', () => { save(LANG_KEY, dutch ? '0' : '1'); draw(body, data, reload, limit); });
    aiRow.append(langBtn);
  }
  body.append(aiRow);

  const byId = new Map(items.map((i) => [i.id, i]));
  const shown = (i) => (dutch && i.nl ? { title: i.nl.title, summary: i.nl.summary ?? i.summary, translated: true } : { title: i.title, summary: i.summary, translated: false });

  // ---- AI-overzicht
  if (data.digest?.points?.length) {
    body.append(el('section', { class: 'card news-digest', 'aria-label': 'Kort overzicht' },
      el('div', { class: 'row between' }, el('h2', { text: heading('✨ Wat speelt er') }), el('span', { class: 'small muted', text: `AI-samenvatting · ${timeAgo(data.digest.created_at)}` })),
      el('ul', {}, data.digest.points.map((p) => el('li', {},
        el('span', { text: p.text }), ' ',
        p.ids.map((id) => byId.get(id)).filter(Boolean).map((i) => el('a', { class: 'news-ref', href: i.link, target: '_blank', rel: 'noopener noreferrer', title: shown(i).title, text: `${sources[i.source]?.name || 'Bron'} ↗` })))))));
  }

  // ---- Over jullie kelder
  if (matches.length) {
    body.append(el('section', { class: 'news-cellar', 'aria-label': 'Over jullie kelder' },
      el('h2', { text: heading('🍷 Over jullie kelder') }),
      el('div', { class: 'news-strip' }, matches.slice(0, 8).map((i) => el('article', { class: 'news-mini' },
        el('div', { class: 'news-meta' }, el('span', { class: 'news-src', text: sources[i.source]?.name || '' }), el('span', { text: timeAgo(i.published_at) })),
        el('a', { class: 'news-title', href: i.link, target: '_blank', rel: 'noopener noreferrer', text: shown(i).title }),
        matchChips(i.match))))));
  }

  // ---- filters
  const chips = el('div', { class: 'chips news-filters', role: 'group', 'aria-label': 'Filter' });
  const options = [
    ['all', `Alles (${items.length})`],
    ...(matches.length ? [['cellar', `🍷 Jullie kelder (${matches.length})`]] : []),
    ['nl', `🇳🇱 Nederlandstalig (${items.filter((i) => i.lang === 'nl').length})`],
    ...data.sources.filter((s) => items.some((i) => i.source === s.key)).map((s) => [`src:${s.key}`, s.name]),
  ];
  if (!options.some(([k]) => k === filter)) filter = 'all';
  for (const [key, label] of options) {
    chips.append(el('button', { class: `chip${key === filter ? ' active' : ''}`, type: 'button', 'aria-pressed': String(key === filter), text: label,
      onClick: () => { save(FILTER_KEY, key); draw(body, data, reload); } }));
  }
  body.append(chips);

  const visible = items.filter((i) => filter === 'all' || (filter === 'cellar' && i.match) || (filter === 'nl' && i.lang === 'nl') || filter === `src:${i.source}`);
  let group = null;
  let grid = null;
  for (const i of visible.slice(0, limit)) {
    const g = groupOf(i.published_at);
    if (g !== group) {
      group = g;
      grid = el('div', { class: 'news-grid' });
      body.append(el('h2', { class: 'news-group', text: g }), grid);
    }
    grid.append(card(i, sources[i.source], shown(i)));
  }
  if (visible.length > limit) {
    body.append(el('button', { class: 'btn ghost block news-more-btn', type: 'button', text: `Meer tonen (${visible.length - limit})`,
      onClick: () => { const y = window.scrollY; draw(body, data, reload, limit + PAGE); window.scrollTo(0, y); } }));
  }
  body.append(sourcesFooter(data.sources));
}

function matchChips(match) {
  if (!match) return null;
  return el('div', { class: 'news-match' },
    el('span', { class: 'news-match-why', title: `Herkend op: ${KIND_LABEL[match.kind] || 'naam'}`, text: `Over ${match.label || cap(match.term)} · ${match.bottles} ${match.bottles === 1 ? 'fles' : 'flessen'} in jullie kelder` }),
    match.wines.map((w) => el('a', { class: 'badge news-wine', href: `#/wijn/${encodeURIComponent(w.id)}`, text: `🍷 ${w.name}` })));
}

function card(i, source, text) {
  const media = el('a', { class: 'news-media', href: i.link, target: '_blank', rel: 'noopener noreferrer', tabindex: '-1', 'aria-hidden': 'true', dataset: { source: i.source } },
    el('span', { class: 'news-media-mark', text: (source?.name || '?').slice(0, 1) }));
  if (i.image_url) {
    const img = el('img', { src: photoUrl(i.image_url), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove());
    media.append(img);
  }
  return el('article', { class: `card news-card${i.match ? ' has-match' : ''}` },
    media,
    el('div', { class: 'news-body' },
      el('div', { class: 'news-meta' },
        el('span', { class: 'news-src', text: source?.name || i.source }),
        el('span', { text: timeAgo(i.published_at) }),
        i.paid ? el('span', { title: 'Mogelijk alleen voor abonnees', text: '🔒' }) : null,
        text.translated ? el('span', { class: 'news-tr', title: `Vertaald met AI. Origineel: ${i.title}`, text: 'vertaald' }) : null),
      el('h3', {}, el('a', { class: 'news-title', href: i.link, target: '_blank', rel: 'noopener noreferrer', text: text.title })),
      text.summary ? el('p', { class: 'news-summary', text: text.summary }) : null,
      matchChips(i.match),
      el('a', { class: 'news-more', href: i.link, target: '_blank', rel: 'noopener noreferrer', text: `Lees verder bij ${source?.name || 'de bron'} ↗` })));
}

function sourcesFooter(sources) {
  return el('footer', { class: 'news-sources small muted' },
    el('p', { text: 'Koppen en inleidingen komen van de bronnen zelf; het hele artikel lees je op hun website (soms alleen voor abonnees). Vertalingen en het overzicht maakt de AI op verzoek.' }),
    el('p', {}, 'Bronnen: ', sources.map((s, n) => [n ? ' · ' : '', el('a', { href: s.site, target: '_blank', rel: 'noopener noreferrer', text: s.name }),
      s.ok === false ? ' (nu niet bereikbaar)' : ''])));
}
