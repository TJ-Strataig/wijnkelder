// Sommelier "In de winkel": foto van een fles → wat is het, wat mag je verwachten, kwaliteit en prijs/kwaliteit.
import { el, clear, toast, money, field, TYPE_ICONS, typeLabel, shrinkImage } from '../util.js';
import { api, session } from '../api.js';
import { labelPhotoPicker } from '../photos.js';

const HISTORY_KEY = session.demo ? 'wijnkelder.scans.demo' : 'wijnkelder.scans'; // eigen scans horen niet in de demo
const ADVICE = { kopen: ['✅', 'Kopen', 'good'], overwegen: ['🤔', 'Overwegen', 'mid'], 'laten staan': ['✋', 'Laten staan', 'bad'] };
const VALUE_TONE = { koopje: 'good', 'goede koop': 'good', 'eerlijke prijs': 'mid', 'aan de dure kant': 'bad', 'te duur': 'bad', onbekend: '' };

function loadHistory() {
  try { const v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function saveHistory(list) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 8))); } catch { /* vol of privé-modus: niet erg */ }
}

function wineName(w) {
  return [w.producer, w.name, w.vintage].filter(Boolean).join(' · ') || 'Onbekende wijn';
}

function priceRange(w) {
  const lo = w.estimated_price_min, hi = w.estimated_price_max, mid = w.estimated_price;
  if (lo && hi && lo !== hi) return `${money(lo)} – ${money(hi)}`;
  return mid ? money(mid) : null;
}

export async function render(main) {
  main.append(
    el('h1', { text: 'In de winkel' }),
    el('p', { class: 'muted', text: 'Twijfel je in de winkel of supermarkt? Maak een foto van de fles (liefst ook van de achterkant). De sommelier vertelt wat het is, wat je mag verwachten, hoe goed hij is en of de prijs klopt.' }));

  const form = el('div', { class: 'card scan-form' });
  const result = el('div', { class: 'scan-result' });
  const history = el('div', { class: 'scan-history' });
  main.append(form, result, history);

  const picker = labelPhotoPicker({ onChange: () => { go.disabled = !picker.has('front'); } });
  const price = el('input', { type: 'number', inputmode: 'decimal', min: 0, step: '0.01', placeholder: 'bijv. 9,99' });
  const store = el('input', { type: 'text', maxlength: 80, placeholder: 'bijv. Albert Heijn' });
  const question = el('input', { type: 'text', maxlength: 300, placeholder: 'bijv. "Past dit bij stoofvlees?" (optioneel)' });
  const go = el('button', { class: 'btn gold block', type: 'button', disabled: true, text: '🔍 Beoordeel deze fles' });
  form.append(picker.node,
    el('div', { class: 'scan-fields' },
      field('Prijs in de winkel (€)', price), field('Winkel', store),
      el('div', { class: 'scan-q' }, field('Vraag aan de sommelier', question))),
    go);

  go.addEventListener('click', async () => {
    go.disabled = true;
    go.textContent = 'De sommelier bekijkt de fles…';
    clear(result);
    try {
      const { image, backImage } = await picker.dataUrls();
      const data = await api.post('/api/sommelier/scan', {
        image, ...(backImage ? { back_image: backImage } : {}),
        shelf_price: price.value === '' ? null : Number(price.value),
        store: store.value.trim() || null,
        question: question.value.trim() || null,
      });
      const frontBlob = picker.current().front?.blob;
      const thumb = frontBlob ? await shrinkImage(frontBlob, 160, 0.7).then((t) => t.dataUrl).catch(() => null) : null;
      saveHistory([{ at: new Date().toISOString(), thumb, data }, ...loadHistory()]);
      show(data, { fresh: true });
      drawHistory();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      go.disabled = !picker.has('front');
      go.textContent = '🔍 Beoordeel deze fles';
    }
  });

  function show(data, { fresh = false } = {}) {
    clear(result).append(resultCard(data, fresh ? picker : null, () => {
      picker.reset(); price.value = ''; question.value = ''; go.disabled = true; clear(result);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function drawHistory() {
    clear(history);
    const list = loadHistory();
    if (!list.length) return;
    history.append(el('h2', { text: 'Eerder gescand' }), el('div', { class: 'scan-hist-list' }, list.map((h) => el('button', {
      class: 'scan-hist', type: 'button', onClick: () => show(h.data),
    },
    h.thumb ? el('img', { src: h.thumb, alt: '' }) : el('span', { class: 'scan-hist-ico', text: TYPE_ICONS[h.data.wine?.type] || '🍷' }),
    el('span', { class: 'scan-hist-text' },
      el('strong', { text: wineName(h.data.wine || {}) }),
      el('span', { class: 'small muted', text: [ADVICE[h.data.advice]?.[1], h.data.shelf_price != null ? money(h.data.shelf_price) : null, new Date(h.at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ') }))))),
    el('button', { class: 'btn ghost sm', type: 'button', text: 'Lijst wissen', onClick: () => { saveHistory([]); drawHistory(); } }));
  }
  drawHistory();
}

function tile(label, value, sub, tone = '') {
  return el('div', { class: `scan-tile ${tone}` }, el('div', { class: 'scan-tile-label', text: label }), el('div', { class: 'scan-tile-value', text: value }), sub ? el('div', { class: 'scan-tile-sub', text: sub }) : null);
}

function section(title, ...children) {
  const kids = children.flat().filter(Boolean);
  return kids.length ? el('section', { class: 'scan-sec' }, el('h3', { text: title }), kids) : null;
}

function resultCard(d, picker, onNew) {
  const w = d.wine || {};
  const conf = typeof w.confidence === 'number' ? w.confidence : null;
  const confText = conf === null ? null : conf >= 0.8 ? 'zeker herkend' : conf >= 0.5 ? 'redelijk zeker' : 'onzeker: controleer het etiket';
  const [aIco, aText, aTone] = ADVICE[d.advice] || ADVICE.overwegen;
  const range = priceRange(w);
  const style = [w.body && `${w.body} van body`, w.sweetness, w.acidity && `zuren ${w.acidity}`, w.tannin && w.tannin !== 'n.v.t.' && `tannine ${w.tannin}`].filter(Boolean);
  const window_ = w.drink_from || w.drink_until ? `${w.drink_from || '…'} – ${w.drink_until || '…'}` : null;
  const drinkLine = [d.drink_now && d.drink_now !== 'onbekend' ? d.drink_now[0].toUpperCase() + d.drink_now.slice(1) : null, window_ ? `drinkvenster ${window_}` : null, w.serving_temp ? `schenken op ${w.serving_temp}` : null, w.decant_minutes ? `decanteren ± ${w.decant_minutes} min` : null].filter(Boolean).join(' · ');

  const card = el('article', { class: 'card scan-card' },
    el('div', { class: 'scan-head' },
      el('div', { class: 'scan-type', text: TYPE_ICONS[w.type] || '🍷' }),
      el('div', {},
        el('h2', { text: wineName(w) }),
        el('div', { class: 'muted small', text: [typeLabel(w.type), w.appellation || w.region, w.country, w.grapes?.length ? w.grapes.join(', ') : null, w.alcohol ? `${w.alcohol}%` : null].filter(Boolean).join(' · ') }),
        confText ? el('span', { class: `badge ${conf < 0.5 ? 'warn' : ''}`, text: confText }) : null)),
    el('div', { class: 'scan-tiles' },
      tile('Advies', `${aIco} ${aText}`, null, aTone),
      tile('Kwaliteit', d.quality?.score != null ? `${String(d.quality.score).replace('.', ',')}/10` : '—', d.quality?.label || null),
      tile('Prijs', d.shelf_price != null ? money(d.shelf_price) : range || '—', d.value?.verdict && d.value.verdict !== 'onbekend' ? d.value.verdict : (d.shelf_price != null && range ? `normaal ${range}` : null), VALUE_TONE[d.value?.verdict] || '')),
    d.advice_why ? el('p', { class: 'scan-why', text: d.advice_why }) : null,
    d.answer ? el('div', { class: 'scan-answer' }, el('strong', { text: `“${d.question}”` }), el('p', { text: d.answer })) : null,
    section('Wat is het', d.summary ? el('p', { text: d.summary }) : null, d.producer_note ? el('p', { class: 'muted', text: d.producer_note }) : null),
    section('Wat mag je verwachten',
      d.expect ? el('p', { text: d.expect }) : null,
      d.aromas?.length ? el('div', { class: 'chips' }, d.aromas.map((a) => el('span', { class: 'badge', text: a }))) : null,
      style.length ? el('p', { class: 'muted small', text: style.join(' · ') }) : null),
    section('Kwaliteit en prijs',
      d.quality?.why ? el('p', { text: d.quality.why }) : null,
      d.value?.why ? el('p', { text: d.value.why }) : null,
      range ? el('p', { class: 'muted small', text: `Gangbare prijs (indicatie): ${range}${d.shelf_price != null ? ` · in de winkel: ${money(d.shelf_price)}${d.store ? ` (${d.store})` : ''}` : ''}` }) : null,
      d.vintage_note ? el('p', { class: 'muted', text: d.vintage_note }) : null),
    section('Drinken',
      drinkLine ? el('p', { text: drinkLine }) : null,
      w.food_pairings?.length ? el('div', { class: 'chips' }, w.food_pairings.slice(0, 8).map((f) => el('span', { class: 'badge', text: f }))) : null),
    cellarSection(d.cellar),
    d.watch_out ? el('p', { class: 'scan-watch', text: `⚠️ ${d.watch_out}` }) : null,
    el('div', { class: 'row scan-actions' }, actions(d, picker), el('button', { class: 'btn ghost sm', type: 'button', text: '📸 Nieuwe fles', onClick: onNew })),
    el('p', { class: 'muted small', text: 'AI-inschatting op basis van het etiket, geen proefnotitie. Prijzen zijn indicaties; controleer bij twijfel het etiket.' }));
  return card;
}

function cellarSection(c) {
  if (!c) return null;
  const lines = [];
  for (const w of c.same || []) {
    lines.push(el('li', {}, '🍷 Al in jullie kelder: ', el('a', { href: `#/wijn/${encodeURIComponent(w.id)}`, text: w.name }),
      ` (${w.bottles} ${w.bottles === 1 ? 'fles' : 'flessen'}${w.avg_price ? `, betaald gem. ${money(w.avg_price)}` : ''}${w.avg_rating ? `, jullie score ${w.avg_rating}` : ''})`));
  }
  for (const [ico, s] of [['🏠', c.producer], ['🗺️', c.region], ['🍇', c.grape]]) {
    if (!s) continue;
    const bits = [s.avg_rating ? `gemiddelde score ${s.avg_rating}/100 (${s.ratings} ${s.ratings === 1 ? 'notitie' : 'notities'})` : null, s.avg_price ? `gemiddeld betaald ${money(s.avg_price)}` : null].filter(Boolean);
    if (bits.length) lines.push(el('li', { text: `${ico} ${s.label}: ${bits.join(' · ')}` }));
  }
  if (c.similar?.length) {
    lines.push(el('li', {}, '↔️ Vergelijkbaar in de kelder: ', c.similar.map((w, i) => [i ? ', ' : '', el('a', { href: `#/wijn/${encodeURIComponent(w.id)}`, text: w.name })])));
  }
  return section('Jullie kelder', lines.length ? el('ul', { class: 'scan-cellar' }, lines) : el('p', { class: 'muted', text: 'Nog niets vergelijkbaars in jullie kelder of proefnotities.' }));
}

function actions(d, picker) {
  const w = d.wine || {};
  const wish = el('button', { class: 'btn secondary sm', type: 'button', text: '📝 Op de verlanglijst' });
  wish.addEventListener('click', async () => {
    wish.disabled = true;
    try {
      const note = ['Gezien in de winkel', d.store, d.shelf_price != null ? `voor ${money(d.shelf_price)}` : null].filter(Boolean).join(' ');
      await api.post('/api/wishlist', { name: w.name || w.producer, producer: w.producer || null, vintage: w.vintage || null, type: w.type || null, max_price: d.shelf_price ?? null, note });
      toast('Op de verlanglijst gezet', 'ok');
      wish.textContent = '✓ Op de verlanglijst';
    } catch (e) { toast(e.message, 'error'); wish.disabled = false; }
  });
  if (!picker) return [wish];
  // Gekocht: foto's en herkende gegevens naar de beoordelingswachtrij (daar controleer je en voeg je toe).
  const bought = el('button', { class: 'btn gold sm', type: 'button', text: '🛒 Gekocht → toevoegen' });
  bought.addEventListener('click', async () => {
    bought.disabled = true; bought.textContent = 'Opslaan…';
    try {
      const keys = await picker.keys();
      await api.post('/api/intake', {
        ...keys, wine: w, confidence: w.confidence ?? null, batch_label: 'In de winkel',
        bottle: { quantity: 1, price: d.shelf_price ?? null, size_ml: w.volume_ml || 750, purchase_date: new Date().toISOString().slice(0, 10), purchase_place: d.store || null, currency: 'EUR' },
      });
      toast('In de wachtrij gezet. Controleer en voeg toe.', 'ok');
      location.hash = '#/toevoegen?tab=bulk&bulkTab=queue';
    } catch (e) { toast(e.message, 'error'); bought.disabled = false; bought.textContent = '🛒 Gekocht → toevoegen'; }
  });
  return [bought, wish];
}
