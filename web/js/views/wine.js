// Detailpagina van een wijn: gegevens, drinkvenster, flessen, proefnotities, spijs-wijn en prijsindicatie.
import { el, clear, field, input, select, checkbox, modal, confirmDialog, toast, typeLabel, TYPE_ICONS, stars, drinkStatus, money, fmtDate, wineTitle, REMOVE_REASONS } from '../util.js';
import { api, photoUrl } from '../api.js';
import { invalidateWines } from '../data.js';
import { dishesForWine } from '../pairings.js';
import { producerPanel } from './producers.js';
import { WIJNNOTITIES_URL } from '../../config.js';
import { reviewDialog } from '../aiReview.js';
import { zoomable } from '../lightbox.js';
import { isGallery } from '../design.js';
import { windowSourceText, windowYears } from '../drinkWindow.js';

// Proefnotities maak je in Wijnnotities; deze link opent daar de wijn uit de kelder.
export function wijnnotitiesUrl(wineId) {
  return `${WIJNNOTITIES_URL}#/wijnkelder/${encodeURIComponent(wineId)}`;
}
export function wijnnotitiesLink(wineId, text = 'Proefnotitie in Wijnnotities ↗', cls = 'btn secondary sm') {
  return el('a', { class: cls, href: wijnnotitiesUrl(wineId), target: '_blank', rel: 'noopener', text });
}

const year = new Date().getFullYear();

export async function render(main, { params, navigate }) {
  const id = params[0];
  let data = await api.get(`/api/wines/${id}`);
  const root = el('div', { class: 'wine-detail-page' });
  main.append(root);
  let navBar = null; // balk "Fles openen" in het vaste menu (telefoon)

  async function reload() {
    data = await api.get(`/api/wines/${id}`);
    invalidateWines();
    draw();
  }

  function draw() {
    clear(root);
    navBar?.remove();
    navBar = null;
    const { wine: w, bottles, tastings } = data;
    const inCellar = bottles.filter((b) => b.status === 'in_cellar');
    const status = drinkStatus(w, year);

    root.append(el('div', { class: 'row between' },
      el('a', { href: '#/kelder', class: 'muted small', text: '← Terug naar de kelder' }),
      el('div', { class: 'row' },
        el('button', { class: 'btn ghost sm', type: 'button', text: w.favorite ? '★ Favoriet' : '☆ Favoriet', onClick: async () => { await api.post(`/api/wines/${w.id}/favorite`, { favorite: !w.favorite }); reload(); } }),
        el('button', { class: 'btn secondary sm', type: 'button', text: '🤖 AI-check', title: 'Laat de AI alle gegevens opnieuw controleren, met een model naar keuze', onClick: () => reviewDialog(w, { onApplied: reload }) }),
        el('a', { class: 'btn secondary sm', href: `#/wijn/${w.id}/bewerken`, text: '✎ Bewerken' }))));

    // Snel toegevoegd (bulk) → nog nakijken; "Gecontroleerd" haalt het label weg.
    if (w.needs_check) {
      const done = el('button', { class: 'btn gold sm', type: 'button', text: '✓ Gecontroleerd', onClick: async () => {
        done.disabled = true;
        try { await api.post(`/api/wines/${w.id}/check`, { checked: true }); toast('Gecontroleerd', 'ok'); await reload(); }
        catch (e) { toast(e.message, 'error'); done.disabled = false; }
      } });
      root.append(el('div', { class: 'card needs-check', role: 'status', style: { marginTop: '0.8rem' } },
        el('strong', { text: '🔍 Nog te controleren' }),
        el('p', { class: 'small', style: { margin: '0.3rem 0 0.6rem' }, text: 'Deze wijn is snel toegevoegd op basis van de AI-herkenning. Kijk wijnhuis, naam, jaargang, type en het aantal flessen na, vul eventueel de prijs per fles aan, en tik dan op Gecontroleerd.' }),
        el('div', { class: 'row' }, el('a', { class: 'btn secondary sm', href: `#/wijn/${w.id}/bewerken`, text: '✎ Gegevens aanpassen' }), done)));
    }

    // Hero
    const hero = el('div', { class: 'detail-hero', style: { marginTop: '0.8rem' } });
    const front = w.label_image_url
      ? zoomable(el('img', { class: 'label-img', src: photoUrl(w.label_image_url), alt: `Voorkant van ${w.name}`, title: 'Voorkant' }))
      : el('div', { class: `label-img no-photo tint-${w.type}`, style: { display: 'grid', placeItems: 'center', fontSize: '4rem' }, text: TYPE_ICONS[w.type] || '🍇' });
    // Voor- en achterkant naast elkaar (achterkant alleen als die er is).
    const img = w.back_image_url
      ? el('div', { class: 'wine-photos', 'data-zoom-group': '' }, front, zoomable(el('img', { class: 'label-img', src: photoUrl(w.back_image_url), alt: `Achterkant van ${w.name}`, title: 'Achterkant' })))
      : front;
    const info = el('div', { class: 'stack' });
    info.append(el('h1', { text: w.name + (w.vintage ? ` ${w.vintage}` : ' (non-vintage)') }));
    if (w.producer) info.append(el('div', { class: 'muted', style: { fontSize: '1.05rem' }, text: w.producer }));
    const badges = el('div', { class: 'badges' });
    badges.append(el('span', { class: `badge`, text: `${TYPE_ICONS[w.type]} ${typeLabel(w.type)}` }));
    if (status) badges.append(el('span', { class: `badge ${status.cls}`, text: status.label }));
    if (w.aging_wine) badges.append(el('span', { class: 'badge gold', text: 'Bewaarwijn' }));
    badges.append(el('span', { class: 'badge', text: `${inCellar.length} in de kelder` }));
    if (w.avg_rating) badges.append(el('span', { class: 'badge' }, el('span', { class: 'stars', text: stars(w.avg_rating) }), ` ${Math.round(w.avg_rating)}/100`));
    info.append(badges);

    const kv = el('dl', { class: 'kv' });
    const add = (k, v, cls) => { if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)) kv.append(el('dt', { class: cls, text: k }), el('dd', { class: cls, text: Array.isArray(v) ? v.join(', ') : String(v) })); };
    add('Herkomst', [w.appellation, w.region, w.country].filter(Boolean).join(', '));
    add('Druiven', w.grapes);
    add('Alcohol', w.alcohol ? `${w.alcohol}%` : null);
    add('Inhoud', w.volume_ml ? `${w.volume_ml} ml` : null);
    add('Stijl', [w.sweetness, w.body && `${w.body} van body`, w.tannin && `tannine ${w.tannin}`, w.acidity && `zuren ${w.acidity}`].filter(Boolean).join(' · '));
    add('Serveren', [w.serving_temp, w.decant_minutes ? `${w.decant_minutes} min decanteren` : null].filter(Boolean).join(' · '));
    add('Locatie', w.locations, 'kv-location');
    const priceInfo = [];
    const paid = inCellar.filter((b) => b.price !== null && !b.gifted).map((b) => b.price);
    if (paid.length) priceInfo.push(`betaald gem. ${money(paid.reduce((a, b) => a + b, 0) / paid.length)}`);
    if (w.estimated_price) priceInfo.push(`indicatie ${money(w.estimated_price)}${w.estimated_price_min && w.estimated_price_max ? ` (${money(w.estimated_price_min)} – ${money(w.estimated_price_max)})` : ''}`);
    add('Prijs', priceInfo.join(' · '));
    info.append(kv);

    // Drinkvenster
    if (w.drink_from || w.drink_until || w.peak_from || w.peak_until) {
      const from = Math.min(w.drink_from || w.peak_from || year, year) - 1;
      const until = Math.max(w.drink_until || w.peak_until || year, year) + 1;
      const n = Math.min(until - from + 1, 40);
      const tl = el('div', { class: 'timeline', style: { '--n': n } });
      for (let y = from; y < from + n; y++) {
        const cls = [];
        if ((w.drink_from ?? -Infinity) <= y && y <= (w.drink_until ?? Infinity) && (w.drink_from || w.drink_until)) cls.push('drink');
        if (w.peak_from && w.peak_until && w.peak_from <= y && y <= w.peak_until) cls.push('peak');
        if (y === year) cls.push('now');
        tl.append(el('span', { class: cls.join(' '), title: String(y) }));
      }
      info.append(el('div', {},
        el('div', { class: 'small muted', text: `Drinkvenster ${w.drink_from || '?'} – ${w.drink_until || '?'}${w.peak_from ? ` · hoogtepunt ${w.peak_from} – ${w.peak_until || '?'}` : ''}` }),
        tl,
        el('div', { class: 'row small muted' }, el('span', { text: `${from}` }), el('span', { class: 'grow' }), el('span', { text: `${from + n - 1}` })),
        windowSource(w)));
    }

    hero.append(img, info);
    root.append(hero);

    // Beschrijving & ontwikkeling
    if (w.description || w.development || w.notes || w.tasting_profile) {
      const c = el('div', { class: 'card', style: { marginTop: '1rem' } });
      if (w.description) c.append(el('p', { text: w.description }));
      if (w.tasting_profile?.aromas?.length) c.append(el('p', { class: 'small' }, el('strong', { text: 'Aroma\'s: ' }), w.tasting_profile.aromas.join(', ')));
      if (w.tasting_profile?.flavors?.length) c.append(el('p', { class: 'small' }, el('strong', { text: 'Smaak: ' }), w.tasting_profile.flavors.join(', ')));
      if (w.development) c.append(el('p', {}, el('strong', { text: 'Ontwikkeling: ' }), w.development));
      if (w.notes) c.append(el('p', { class: 'note', text: w.notes }));
      root.append(c);
    }

    // Wijnhuis & herkomst
    if (w.producer) {
      const pc = producerPanel(w.producer, { compact: true });
      root.append(pc);
    }
    if (w.latitude !== null && w.latitude !== undefined) {
      root.append(el('p', { class: 'small' }, el('a', { href: '#/herkomst', text: '🗺️ Bekijk de herkomst op de kaart' }), el('span', { class: 'muted', text: w.geo_label ? ` · ${w.geo_label}` : '' })));
    }

    // Prijsindicatie (vooral voor gekregen flessen)
    const priceCard = el('div', { class: 'card' });
    priceCard.append(el('h2', { style: { marginTop: 0 }, text: 'Prijsindicatie' }));
    if (w.estimated_price) {
      priceCard.append(el('p', {}, el('span', { class: 'score', text: money(w.estimated_price) }), w.estimated_price_min ? ` (${money(w.estimated_price_min)} – ${money(w.estimated_price_max)})` : ''));
      const src = w.estimated_price_source;
      if (src) {
        priceCard.append(el('p', { class: 'small muted', text: `${src.method === 'web+ai' ? 'Op basis van webresultaten en AI' : 'AI-schatting'}${src.confidence !== null && src.confidence !== undefined ? ` · zekerheid ${Math.round(src.confidence * 100)}%` : ''} · ${fmtDate(w.estimated_price_at)}` }));
        if (src.reasoning) priceCard.append(el('p', { class: 'small', text: src.reasoning }));
        const links = (src.sources || []).filter((s) => { try { return new URL(s.url).protocol === 'https:'; } catch { return false; } });
        if (links.length) priceCard.append(el('ul', { class: 'small' }, links.map((s) => el('li', {}, el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: s.title || s.url })))));
      }
    } else {
      priceCard.append(el('p', { class: 'muted small', text: inCellar.some((b) => b.gifted) ? 'Deze wijn is (deels) gekregen. Haal een prijsindicatie op om de waarde van de kelder compleet te maken.' : 'Nog geen prijsindicatie opgehaald.' }));
    }
    const priceBtn = el('button', { class: 'btn secondary sm', type: 'button', text: w.estimated_price ? 'Prijsindicatie vernieuwen' : 'Prijsindicatie ophalen' });
    priceBtn.addEventListener('click', async () => {
      priceBtn.disabled = true; priceBtn.textContent = 'Bezig…';
      try { await api.post('/api/ai/price', { wine_id: w.id }); toast('Prijsindicatie bijgewerkt', 'ok'); await reload(); }
      catch (e) { toast(e.message, 'error'); priceBtn.disabled = false; priceBtn.textContent = 'Prijsindicatie ophalen'; }
    });
    priceCard.append(priceBtn);
    root.append(priceCard);

    // Spijs-wijn
    const pairCard = el('div', { class: 'card' });
    pairCard.append(el('h2', { style: { marginTop: 0 }, text: 'Lekker bij' }));
    const rules = dishesForWine(w);
    const pills = el('div', { class: 'pill-list' });
    for (const p of (w.food_pairings || [])) pills.append(el('span', { class: 'badge gold', text: p }));
    for (const r of rules) if (!(w.food_pairings || []).includes(r.dish.name)) pills.append(el('span', { class: 'badge', text: r.dish.name, title: `Score ${r.score}` }));
    pairCard.append(pills.childElementCount ? pills : el('p', { class: 'muted small', text: 'Nog geen gerechten bekend.' }));
    const dishBtn = el('button', { class: 'btn secondary sm', type: 'button', style: { marginTop: '0.7rem' }, text: '🍽️ Vraag de AI-sommelier om gerechten' });
    dishBtn.addEventListener('click', async () => {
      dishBtn.disabled = true;
      try {
        const res = await api.post('/api/ai/dishes', { wine_id: w.id });
        modal({
          title: 'Gerechten bij deze wijn',
          body: el('div', {}, el('ul', {}, res.dishes.map((d) => el('li', {}, el('strong', { text: d.name }), d.why ? ` — ${d.why}` : ''))),
            res.avoid?.length ? el('p', { class: 'small muted', text: `Liever niet: ${res.avoid.join(', ')}` }) : null),
          actions: [{ label: 'Sluiten' }],
          onClose: reload,
        });
      } catch (e) { toast(e.message, 'error'); } finally { dishBtn.disabled = false; }
    });
    pairCard.append(dishBtn);
    root.append(pairCard);

    // Flessen
    const bCard = el('div', { class: 'card' });
    bCard.append(el('div', { class: 'row between' }, el('h2', { style: { margin: 0 }, text: `Flessen (${inCellar.length} in de kelder)` }),
      el('button', { class: 'btn gold sm', type: 'button', text: '＋ Flessen toevoegen', onClick: () => addBottlesDialog(w, reload) })));
    if (bottles.length) {
      const tbl = el('table', { class: 'table bottles-table' });
      tbl.append(el('thead', {}, el('tr', {}, ['Status', 'Locatie', 'Prijs', 'Gekocht', 'Toegevoegd door', ''].map((h) => el('th', { text: h })))));
      const tb = el('tbody');
      for (const b of bottles) {
        const st = b.status === 'in_cellar' ? el('span', { class: 'badge ok', text: 'In kelder' }) : el('span', { class: 'badge', text: `${REMOVE_REASONS[b.status] || b.status} · ${fmtDate(b.removed_at)}` });
        const actions = el('div', { class: 'row' });
        if (b.status === 'in_cellar') {
          actions.append(
            el('button', { class: 'btn sm', type: 'button', text: '🍷 Openen', onClick: () => removeBottleDialog(w, b, reload) }),
            el('button', { class: 'btn ghost sm', type: 'button', text: '✎', title: 'Fles bewerken', onClick: () => editBottleDialog(w, b, reload) }));
        } else {
          actions.append(el('button', { class: 'btn ghost sm', type: 'button', text: 'Terugzetten', onClick: async () => { await api.post(`/api/wines/${w.id}/bottles/${b.id}/restore`); toast('Fles teruggezet in de kelder'); reload(); } }));
        }
        tb.append(el('tr', {},
          el('td', {}, st, b.removed_note ? el('div', { class: 'small muted', text: b.removed_note }) : null),
          el('td', { class: `bottle-location${b.location ? '' : ' is-empty'}`, text: b.location || '—' }),
          el('td', {}, b.gifted ? `🎁 gekregen${b.gifted_from ? ` van ${b.gifted_from}` : ''}` : money(b.price, b.currency), b.size_ml && b.size_ml !== 750 ? el('div', { class: 'small muted', text: `${b.size_ml} ml` }) : null),
          el('td', { class: b.purchase_date || b.purchase_place ? '' : 'is-empty', text: [fmtDate(b.purchase_date), b.purchase_place].filter((x) => x && x !== '—').join(' · ') || '—' }),
          el('td', { text: b.added_by_name || '—' }),
          el('td', {}, actions)));
      }
      tbl.append(tb);
      bCard.append(el('div', { class: 'table-wrap' }, tbl));
    } else {
      bCard.append(el('p', { class: 'muted small', text: 'Nog geen flessen geregistreerd.' }));
    }
    root.append(bCard);

    // Proefnotities
    const tCard = el('div', { class: 'card' });
    tCard.append(el('div', { class: 'row between' }, el('h2', { style: { margin: 0 }, text: 'Proefnotities' }),
      wijnnotitiesLink(w.id, 'Proefnotitie maken in Wijnnotities ↗')));
    tCard.append(el('p', { class: 'muted small', text: tastings.length
      ? 'Proefnotities maak je in Wijnnotities; notities bij deze wijn komen vanzelf hier binnen.'
      : 'Nog geen proefnotities. Maak er een in Wijnnotities; die komt vanzelf hier binnen.' }));
    for (const t of tastings) tCard.append(tastingNote(t, reload));
    root.append(tCard);

    // Verwijderen
    root.append(el('div', { class: 'row', style: { marginTop: '1rem', justifyContent: 'flex-end' } },
      el('button', { class: 'btn ghost sm', type: 'button', text: 'Wijn volledig verwijderen', onClick: async () => {
        if (!(await confirmDialog('Wijn verwijderen', `"${wineTitle(w)}" en alle flessen verwijderen? Dit kan alleen als er geen historie is.`, { okLabel: 'Verwijderen', danger: true }))) return;
        try { await api.del(`/api/wines/${w.id}`); invalidateWines(); toast('Wijn verwijderd'); navigate('/kelder'); } catch (e) { toast(e.message, 'error'); }
      } })));

    // Galerij: vaste balk om direct een fles te openen, zonder eerst naar de flessentabel te scrollen.
    if (isGallery() && inCellar.length) {
      const openBar = (cls) => el('div', { class: `open-bar ${cls}` },
        el('div', {}, el('strong', { text: String(inCellar.length) }), ` ${inCellar.length === 1 ? 'fles' : 'flessen'} op voorraad`),
        el('button', { class: 'btn', type: 'button', text: 'Fles openen', onClick: () => removeBottleDialog(w, inCellar[0], reload, inCellar) }));
      root.append(openBar('in-page')); // desktop, zonder onderbalk
      // Telefoon: in het vaste menu zelf. Een balk in de scrollende pagina trilt op de iPhone bij het scrollen.
      const wrap = document.getElementById('bottomnav-wrap');
      if (wrap && root.isConnected) wrap.prepend(navBar = openBar('in-nav'));
    }
  }

  // Bron en zekerheid van het venster, met de knop "Klopt". Zonder databasemigratie 0017 is er niets te tonen.
  function windowSource(w) {
    const text = windowSourceText(w);
    if (!text) return null;
    const confirmed = !!w.window_confirmed_at;
    const btn = el('button', { class: `btn ${confirmed ? 'ghost' : 'secondary'} sm`, type: 'button', text: confirmed ? 'Bevestiging intrekken' : '✓ Klopt',
      title: confirmed ? 'De AI-check mag het venster daarna weer vooraf aanvinken' : 'Bevestig dit drinkvenster; de AI vervangt het dan niet zonder jouw keuze',
      onClick: async () => {
        btn.disabled = true;
        try { await api.post(`/api/wines/${w.id}/window`, { confirmed: !confirmed, years: windowYears(w) }); toast(confirmed ? 'Bevestiging ingetrokken' : 'Drinkvenster bevestigd', 'ok'); await reload(); }
        catch (e) { toast(e.message, 'error'); btn.disabled = false; }
      } });
    return el('div', { class: 'row between', style: { marginTop: '0.4rem' } }, el('span', { class: 'small', text }), btn);
  }

  draw();
  return { destroy() { navBar?.remove(); } };
}

export function tastingNote(t, reload) {
  if (isGallery()) return galleryNote(t, reload);
  const n = el('div', { class: 'note' });
  const fromNotes = t.source === 'wijnnotities';
  n.append(el('div', { class: 'row between' },
    el('div', {}, el('strong', { text: t.user_name }), el('span', { class: 'muted small', text: ` · ${fmtDate(t.tasted_at)}${t.occasion ? ` · ${t.occasion}` : ''}` }),
      fromNotes ? el('span', { class: 'badge note-source', text: 'Wijnnotities' }) : null),
    t.rating ? el('span', {}, el('span', { class: 'stars', text: stars(t.rating) }), el('span', { class: 'small muted', text: ` ${t.rating}/100` })) : null));
  const parts = [['Kleur', t.appearance], ['Neus', t.nose], ['Smaak', t.palate], ['Afdronk', t.finish], ['Gegeten met', t.paired_with], ['Samen met', t.details?.together?.join(', ')]].filter(([, v]) => v);
  for (const [k, v] of parts) n.append(el('div', { class: 'small' }, el('strong', { text: `${k}: ` }), v));
  if (t.notes) n.append(el('p', { class: 'note-text', style: { margin: '0.3rem 0 0' }, text: t.notes }));
  if (t.would_buy_again !== null && t.would_buy_again !== undefined) n.append(el('div', { class: 'small muted', text: t.would_buy_again ? '👍 Opnieuw kopen' : '👎 Niet opnieuw kopen' }));
  if (fromNotes) {
    if (reload) n.append(el('div', { class: 'small', style: { marginTop: '0.4rem' } }, wijnnotitiesLink(t.wine_id, 'Wijzigen in Wijnnotities ↗', '')));
  } else if (reload) n.append(deleteNoteButton(t, reload));
  return n;
}

// Galerij: score groot, de notitie als lopende tekst en de waarnemingen eronder. Zelfde gegevens en acties.
function galleryNote(t, reload) {
  const fromNotes = t.source === 'wijnnotities';
  const facts = [['Kleur', t.appearance], ['Neus', t.nose], ['Smaak', t.palate], ['Afdronk', t.finish], ['Gegeten met', t.paired_with], ['Samen met', t.details?.together?.join(', ')]].filter(([, v]) => v);
  const buy = t.would_buy_again === null || t.would_buy_again === undefined ? null : t.would_buy_again ? 'Opnieuw kopen' : 'Niet opnieuw kopen';
  return el('div', { class: 'note g-note' },
    el('div', { class: 'g-note-head' },
      el('div', {}, el('strong', { text: t.user_name }), el('span', { class: 'muted small', text: `${fmtDate(t.tasted_at)}${t.occasion ? `, ${t.occasion}` : ''}` })),
      t.rating ? el('span', { class: 'history-score', title: `${t.rating}/100`, text: String(Math.round(t.rating)) }) : null),
    t.notes ? el('p', { class: 'note-text', text: t.notes }) : null,
    facts.length ? el('dl', { class: 'g-facts' }, facts.map(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })])) : null,
    el('div', { class: 'small muted', text: [buy, fromNotes ? 'Wijnnotities' : 'Gemaakt in de wijnkelder'].filter(Boolean).join(' · ') }),
    reload && fromNotes ? el('div', { class: 'small' }, wijnnotitiesLink(t.wine_id, 'Wijzigen in Wijnnotities ↗', '')) : null,
    reload && !fromNotes ? deleteNoteButton(t, reload) : null);
}

function deleteNoteButton(t, reload) {
  return el('button', { class: 'btn ghost sm', type: 'button', style: { marginTop: '0.4rem' }, text: 'Verwijderen', onClick: async () => {
    if (!(await confirmDialog('Proefnotitie verwijderen', 'Weet je het zeker?', { okLabel: 'Verwijderen', danger: true }))) return;
    try { await api.del(`/api/wines/${t.wine_id}/tastings/${t.id}`); reload(); } catch (e) { toast(e.message, 'error'); }
  } });
}

// ---- dialogen ---------------------------------------------------------------

export function bottleForm(defaults = {}) {
  const qty = el('input', { type: 'number', min: 1, max: 500, value: defaults.quantity ?? 1 });
  const price = el('input', { type: 'number', min: 0, step: '0.01', placeholder: '0,00', value: defaults.price ?? '' });
  const gifted = checkbox('Gekregen fles (cadeau)', { checked: !!defaults.gifted });
  const giftedFrom = input({ placeholder: 'Van wie?', value: defaults.gifted_from || '', maxlength: 120 });
  const date = el('input', { type: 'date', value: defaults.purchase_date || new Date().toISOString().slice(0, 10) });
  const place = input({ placeholder: 'Winkel / wijnhandel', value: defaults.purchase_place || '', maxlength: 150 });
  const location = input({ placeholder: 'Bijv. Rek A, plank 2', value: defaults.location || '', maxlength: 120, list: 'locaties' });
  const size = select([[750, '750 ml (standaard)'], [375, '375 ml (halve fles)'], [500, '500 ml'], [1500, '1,5 l (magnum)'], [3000, '3 l (dubbele magnum)'], [187, '187 ml (piccolo)']], { value: defaults.size_ml ?? 750 });
  const giftWrap = field('Gekregen van', giftedFrom);
  giftWrap.hidden = !gifted.input.checked;
  const priceField = field(gifted.input.checked ? 'Prijs (optioneel, voor waarde kelder)' : 'Prijs per fles (€)', price);
  gifted.input.addEventListener('change', () => { giftWrap.hidden = !gifted.input.checked; priceField.firstChild.textContent = gifted.input.checked ? 'Prijs (optioneel)' : 'Prijs per fles (€)'; });
  const node = el('div', { class: 'form-grid' },
    defaults.hideQty ? null : field('Aantal flessen', qty), field('Inhoud', size), priceField,
    el('div', { class: 'field' }, gifted.wrap), giftWrap,
    field('Aankoop-/ontvangstdatum', date), field('Gekocht bij', place), field('Locatie in de kelder', location));
  return {
    node,
    values: () => ({
      quantity: Number(qty.value) || 1, size_ml: Number(size.value), price: price.value === '' ? null : Number(price.value), gifted: gifted.input.checked,
      gifted_from: giftedFrom.value.trim() || null, purchase_date: date.value || null, purchase_place: place.value.trim() || null, location: location.value.trim() || null,
    }),
  };
}

function addBottlesDialog(w, reload) {
  const form = bottleForm({ location: (w.locations || '').split(',')[0] || '' });
  const dest = destinationForm({ compact: true });
  modal({
    title: `Flessen toevoegen — ${w.name}`,
    body: el('div', {}, dest.node, el('hr', { style: { border: 0, borderTop: '1px solid var(--line)', margin: '0.8rem 0' } }), form.node),
    actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Toevoegen', class: 'gold', onClick: async () => { await api.post(`/api/wines/${w.id}/bottles`, { ...form.values(), consumed: dest.values() || undefined }); toast(dest.isHistory() ? 'Toegevoegd aan de historie' : 'Flessen toegevoegd', 'ok'); reload(); } }],
  });
}

function editBottleDialog(w, b, reload) {
  const form = bottleForm({ ...b, hideQty: true });
  modal({
    title: 'Fles bewerken',
    body: form.node,
    actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Opslaan', onClick: async () => { await api.put(`/api/wines/${w.id}/bottles/${b.id}`, form.values()); toast('Fles bijgewerkt', 'ok'); reload(); } }],
  });
}

// "Laatste fles" van een favoriet: op de verlanglijst zetten?
function lastBottleDialog(lb) {
  modal({
    title: 'Dat was de laatste fles',
    body: el('div', {}, el('p', {}, el('strong', { text: wineTitle(lb) }), ` is op. ${lb.favorite ? 'Een favoriet' : `Jullie gaven gemiddeld ${Math.round(lb.avg_rating)} punten`}${lb.on_wishlist ? ' — staat al op de verlanglijst.' : '. Op de verlanglijst zetten zodat je hem niet vergeet bij te kopen?'}`)),
    actions: [{ label: 'Nee, bedankt', class: 'ghost' }, lb.on_wishlist ? null : { label: '📝 Op de verlanglijst', class: 'gold', onClick: async () => { await api.post('/api/wishlist', { name: lb.name, producer: lb.producer, vintage: null, note: `Laatste fles gedronken; score ${lb.avg_rating ? Math.round(lb.avg_rating) : '-'}` }); toast('Toegevoegd aan de verlanglijst', 'ok'); } }].filter(Boolean),
  });
}

// Cadeau geopend: gever bedanken?
function giftThanksDialog(b) {
  modal({
    title: '🎁 Cadeau geopend',
    body: el('p', { text: `Deze fles kreeg je van ${b.gifted_from}${b.gift_occasion ? ` (${b.gift_occasion})` : ''}. Leuk om een berichtje of foto te sturen! Markeer als bedankt zodra dat gedaan is.` }),
    actions: [{ label: 'Later', class: 'ghost' }, { label: 'Bedankt ✓', class: 'gold', onClick: async () => { await api.patch(`/api/gifts/${b.id}`, { gift_thanked: true }); toast('Gemarkeerd als bedankt', 'ok'); } }],
  });
}

// Melding bij een dubbele wijn. Geeft terug: 'merge' (flessen bijboeken), 'separate' (bewust apart) of null (annuleren).
export function duplicateDialog(dup, { allowSeparate = true, quantity = 1 } = {}) {
  return new Promise((resolve) => {
    let choice = null;
    modal({
      title: 'Deze wijn staat al in de collectie',
      body: el('div', {},
        el('p', {}, 'Je voert een fles in die al bekend is: ', el('strong', { text: [dup.producer, dup.name, dup.vintage].filter(Boolean).join(' ') }),
          el('span', { class: 'muted', text: ` (${typeLabel(dup.type)}${dup.grapes?.length ? ', ' + dup.grapes.join('/') : ''}${dup.volume_ml && dup.volume_ml !== 750 ? ', ' + dup.volume_ml + ' ml' : ''})` })),
        el('p', { class: 'small' }, `Nu ${dup.bottles_in_cellar} in de kelder, ${dup.bottles_total} in totaal. `, el('a', { href: `#/wijn/${dup.id}`, target: '_blank', text: 'Bekijk de bestaande wijn' })),
        el('p', { class: 'small muted', text: `Waarschijnlijk is dit dezelfde fles. Kies "Flessen bijboeken" om ${quantity} fles${quantity === 1 ? '' : 'sen'} toe te voegen aan het bestaande record — zo blijft de collectie overzichtelijk. Alleen als het echt een andere wijn is (bijv. een andere cuvée met dezelfde naam) kies je "Toch apart toevoegen".` })),
      onClose: () => resolve(choice),
      actions: [
        { label: 'Annuleren', class: 'ghost' },
        allowSeparate ? { label: 'Toch apart toevoegen', class: 'ghost', onClick: () => { choice = 'separate'; } } : null,
        { label: `Flessen bijboeken (${quantity})`, class: 'gold', onClick: () => { choice = 'merge'; } },
      ].filter(Boolean),
    });
  });
}

// Bestemming van nieuwe flessen: in de kelder, of direct naar de historie (restaurant, meteen gedronken, weggegeven).
export function destinationForm() {
  const dest = select([['cellar', '🍷 In de kelder leggen'], ['consumed', '🥂 Al gedronken → direct naar de historie'], ['gifted_away', '🎁 Meteen weggegeven → historie']], { value: 'cellar' });
  const date = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const place = input({ placeholder: 'Bijv. Restaurant De Librije, thuis, bij vrienden', maxlength: 150 });
  const occasion = input({ placeholder: 'Bijv. verjaardag Angela, diner met ouders', maxlength: 200 });
  const note = input({ placeholder: 'Opmerking', maxlength: 1000 });
  const details = el('div', { class: 'form-grid', hidden: true }, field('Wanneer', date), field('Waar gedronken / aan wie gegeven', place), field('Gelegenheid', occasion), el('div', { class: 'full' }, field('Opmerking', note)));
  const tastingHint = el('p', { class: 'small muted', hidden: true, text: 'Een proefnotitie maak je daarna in Wijnnotities.' });
  const toggle = () => {
    const hist = dest.value !== 'cellar';
    details.hidden = !hist;
    tastingHint.hidden = !(hist && dest.value === 'consumed');
    place.placeholder = dest.value === 'gifted_away' ? 'Aan wie gegeven?' : 'Bijv. Restaurant De Librije, thuis, bij vrienden';
  };
  dest.addEventListener('change', toggle); toggle();
  const node = el('div', {}, field('Waar gaat deze fles heen?', dest), details, tastingHint);
  return {
    node,
    isHistory: () => dest.value !== 'cellar',
    values: () => dest.value === 'cellar' ? null : {
      reason: dest.value, date: date.value || null, place: place.value.trim() || null, occasion: occasion.value.trim() || null, note: note.value.trim() || null,
    },
  };
}

// Korte omschrijving om flessen van dezelfde wijn uit elkaar te houden.
export function bottleLabel(b) {
  return [
    b.size_ml && b.size_ml !== 750 ? `${b.size_ml} ml` : null,
    b.gifted ? `gekregen${b.gifted_from ? ` van ${b.gifted_from}` : ''}` : (b.price === null || b.price === undefined ? null : money(b.price, b.currency)),
    b.purchase_date ? fmtDate(b.purchase_date) : null, b.purchase_place, b.location,
  ].filter(Boolean).join(' · ') || 'Zonder gegevens';
}

// choices: meerdere flessen om uit te kiezen (Galerij). De keuze verschijnt alleen als de flessen echt verschillen.
function removeBottleDialog(w, bottle, reload, choices = [bottle]) {
  const distinct = [...new Map(choices.map((c) => [bottleLabel(c), c])).entries()];
  const which = distinct.length > 1 ? select(distinct.map(([label, c]) => [c.id, label])) : null;
  const reason = select(Object.entries(REMOVE_REASONS), { value: 'consumed' });
  const date = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const note = input({ placeholder: 'Bijv. weggegeven aan Peter, kurk, etc.', maxlength: 1000 });
  const tastingHint = el('p', { class: 'small muted' }, 'Een proefnotitie maak je in ', wijnnotitiesLink(w.id, 'Wijnnotities ↗', ''), '.');
  const toggle = () => { tastingHint.hidden = reason.value !== 'consumed'; };
  reason.addEventListener('change', toggle); toggle();
  modal({
    title: `Fles uit de kelder — ${w.name}`,
    body: el('div', {}, which ? field('Welke fles?', which) : null, el('div', { class: 'form-grid' }, field('Wat is er met de fles gebeurd?', reason), field('Datum', date), el('div', { class: 'full' }, field('Opmerking', note))), tastingHint),
    actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Bevestigen', class: 'gold', onClick: async () => {
      const b = which ? choices.find((c) => String(c.id) === which.value) : bottle;
      const payload = { reason: reason.value, date: date.value, note: note.value };
      const res = await api.post(`/api/wines/${w.id}/bottles/${b.id}/remove`, payload);
      toast(reason.value === 'consumed' ? 'Proost! Fles naar de historie verplaatst.' : 'Fles naar de historie verplaatst', 'ok');
      reload();
      if (res.last_bottle) setTimeout(() => lastBottleDialog(res.last_bottle), 300);
      else if (b.gifted && b.gifted_from && reason.value === 'consumed') setTimeout(() => giftThanksDialog(b), 300);
    } }],
  });
}
