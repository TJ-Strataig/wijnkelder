// Herkomstkaart: waar komen onze wijnen vandaan? Klik op een speld voor de wijnen en het wijnhuis.
import { el, clear, select, toast, typeLabel, TYPE_ICONS, wineTitle } from '../util.js';
import { api } from '../api.js';
import { MiniMap } from '../minimap.js';
import { producerPanel } from './producers.js';

const TYPE_COLORS = { rood: '#7a1f36', wit: '#c9a24a', rose: '#e07a95', mousserend: '#7a9a5a', port: '#4a1023', dessert: '#d9a441', versterkt: '#8b5a2b', oranje: '#e2893b', overig: '#777' };
const PRECISION_LABEL = { producer: 'wijnhuis', manual: 'handmatig geplaatst', appellation: 'appellatie', region: 'streek', country: 'land' };

let mapInstance = null;
let active = 0; // telt renders: een lopende zoekronde stopt zodra je de kaart verlaat

export function destroy() { active++; if (mapInstance) { mapInstance.destroy(); mapInstance = null; } }

// Wijnen die nog op te zoeken zijn (land of streek bekend, nog niet geprobeerd of herkomst gewijzigd).
export const pendingCount = (missing) => missing.filter((w) => !w.unfound && w.searchable !== false).length;

export async function render(main) {
  const run = ++active;
  main.append(el('h1', { text: 'Herkomst van onze wijnen' }));
  const intro = el('p', { class: 'muted small', text: 'Topografische kaart met alle wijnen in de kelder. Tik op een speld voor de wijnen en het wijnhuis; gouden bollen zijn groepen — tik om in te zoomen.' });
  main.append(intro);

  const status = el('div', { class: 'row between', style: { marginBottom: '0.6rem' } });
  const mapEl = el('div', { class: 'minimap' });
  const detail = el('div', { style: { marginTop: '1rem' } });
  const legend = el('div', { class: 'legend', style: { margin: '0.6rem 0' } });
  const missBox = el('div');
  main.append(status, mapEl, legend, detail, missBox);

  const sourceSel = select([['topo', 'Topografisch'], ['street', 'Stratenkaart']], { 'aria-label': 'Kaartstijl', style: { width: 'auto' } });
  const layerSel = select([['cellar', 'In de kelder'], ['consumed', 'Gedronken'], ['both', 'Beide']], { 'aria-label': 'Laag', style: { width: 'auto' } });
  const geoBtn = el('button', { class: 'btn secondary sm', type: 'button', text: 'Locaties bepalen' });
  const info = el('span', { class: 'small muted' });
  status.append(info, el('div', { class: 'row' }, layerSel, sourceSel, geoBtn));
  layerSel.addEventListener('change', () => load(true));

  const map = new MiniMap(mapEl, { center: [46, 6], zoom: 4, onMarkerClick: (items, at) => showLocation(items) });
  mapInstance = map;
  sourceSel.addEventListener('change', () => map.setSource(sourceSel.value));

  for (const [t, c] of Object.entries(TYPE_COLORS)) legend.append(el('span', {}, el('span', { class: 'dot', style: { background: c } }), typeLabel(t)));
  legend.append(el('span', {}, el('span', { class: 'dot', style: { background: '#8a8a8a' } }), 'gedronken (laag "Gedronken")'));

  let data = { located: [], missing: [] };
  async function load(fit = true) {
    data = await api.get('/api/map');
    const layer = layerSel.value;
    let markers = layer === 'consumed' ? [] : data.located.map((w) => ({ lat: w.lat, lon: w.lon, label: wineTitle(w), count: w.bottles, color: TYPE_COLORS[w.type] || TYPE_COLORS.overig, data: w }));
    if (layer !== 'cellar') {
      const c = await api.get('/api/map/consumed');
      const inCellar = new Set(data.located.map((w) => w.id));
      for (const w of c.consumed) if (layer === 'consumed' || !inCellar.has(w.id)) markers.push({ lat: w.lat, lon: w.lon, label: wineTitle(w), count: w.bottles, color: '#8a8a8a', data: { ...w, consumed: true, bottles: w.bottles } });
      const visited = c.countries.filter((x) => x.consumed > 0).map((x) => x.country);
      info.textContent = `${markers.length} locaties · ${visited.length} landen geproefd: ${visited.slice(0, 8).join(', ')}${visited.length > 8 ? '…' : ''}`;
    }
    map.setMarkers(markers);
    if (fit && markers.length) map.fitMarkers();
    const bottles = data.located.reduce((s, w) => s + w.bottles, 0);
    if (layer === 'cellar') info.textContent = `${data.located.length} wijnen (${bottles} flessen) op de kaart` + (data.missing.length ? ` · ${data.missing.length} zonder locatie` : '');
    const pending = pendingCount(data.missing);
    geoBtn.hidden = !pending || locating;
    geoBtn.textContent = `Locaties bepalen (${pending})`;
    drawMissing();
    if (!data.located.length && !data.missing.length) {
      clear(detail); detail.append(el('div', { class: 'empty' }, el('div', { class: 'big', text: '🗺️' }), el('p', { text: 'Nog geen wijnen in de kelder.' })));
    } else if (!data.located.length) {
      clear(detail); detail.append(el('p', { class: 'muted', text: 'De herkomst van je wijnen wordt opgezocht (land, streek, appellatie en waar mogelijk het wijnhuis zelf).' }));
    }
  }

  // Ontbrekende locaties opzoeken via OpenStreetMap, een paar wijnen per verzoek (de server houdt 1 verzoek per seconde aan).
  // Gaat vanzelf bij het openen van de kaart; stopt als de kaartdienst weigert of je de kaart verlaat.
  let locating = false;
  async function locate() {
    if (locating) return;
    locating = true; geoBtn.hidden = true;
    let found = 0, notFound = 0, stopped = null;
    try {
      for (let round = 0; round < 60 && run === active; round++) {
        const r = await api.post('/api/map/geocode', {});
        found += r.results.filter((x) => x.ok).length;
        notFound += r.results.filter((x) => !x.ok).length;
        if (run !== active) return;
        if (r.unavailable) { stopped = r.message; break; }
        await load(false);
        if (layerSel.value === 'cellar') info.textContent = `${data.located.length} wijnen op de kaart · locaties opzoeken… nog ${r.remaining}`;
        if (!r.remaining || !r.results.length) break;
      }
    } catch (e) {
      stopped = e.message;
    } finally {
      locating = false;
    }
    if (run !== active) return;
    await load(found > 0).catch(() => {});
    if (stopped) toast(`Locaties opzoeken gestopt: ${stopped}`, 'error');
    else if (found || notFound) toast(`${found} locatie${found === 1 ? '' : 's'} gevonden${notFound ? ` · ${notFound} niet gevonden` : ''}`, notFound && !found ? 'error' : 'ok');
  }
  geoBtn.addEventListener('click', () => locate());

  // Wijnen zonder locatie, met de reden.
  function drawMissing() {
    clear(missBox);
    if (!data.missing.length) return;
    const unfound = data.missing.filter((w) => w.unfound).length;
    const miss = el('details', { class: 'card', style: { marginTop: '1rem' } },
      el('summary', { text: `${data.missing.length} wijn${data.missing.length === 1 ? '' : 'en'} zonder locatie${unfound ? ` (${unfound} niet gevonden)` : ''}` }));
    if (unfound) miss.append(el('p', { class: 'small muted', text: 'Niet gevonden: controleer land, streek en appellatie op de wijnpagina. Na een wijziging zoekt de kaart de locatie opnieuw op.' }));
    for (const w of data.missing) {
      const where = [w.region, w.country].filter(Boolean).join(', ');
      const why = w.unfound ? `niet gevonden${where ? ` (${where})` : ''}` : !w.searchable ? 'geen land/streek ingevuld' : `${where} · nog op te zoeken`;
      miss.append(el('div', { class: 'row between', style: { padding: '0.3rem 0' } }, el('a', { href: `#/wijn/${w.id}`, text: wineTitle(w) }), el('span', { class: 'small muted', text: why })));
    }
    missBox.append(miss);
  }

  function showLocation(items) {
    const first = items[0].data;
    const wines = items.map((i) => i.data);
    const producers = [...new Set(wines.map((w) => w.producer).filter(Boolean))];
    const title = producers.length === 1 ? producers[0] : (first.appellation || first.region || first.country || 'Locatie');
    // Popup op de kaart
    const pop = el('div', {});
    pop.append(el('h3', { text: title }));
    pop.append(el('div', { class: 'small muted', text: [first.appellation, first.region, first.country].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ') + (first.precision ? ` · nauwkeurigheid: ${PRECISION_LABEL[first.precision] || first.precision}` : '') }));
    pop.append(el('ul', {}, wines.map((w) => el('li', {}, el('a', { href: `#/wijn/${w.id}`, text: `${TYPE_ICONS[w.type] || ''} ${w.name}${w.vintage ? ' ' + w.vintage : ''}` }), el('span', { class: 'muted small', text: ` · ${w.bottles}×` })))));
    if (producers.length === 1) {
      const b = el('button', { class: 'btn sm', type: 'button', style: { marginTop: '0.5rem' }, text: 'Over dit wijnhuis ↓' });
      b.addEventListener('click', () => { detail.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      pop.append(b);
    }
    map.showPopup(items[0].lat, items[0].lon, pop);
    // Detailpaneel onder de kaart
    clear(detail);
    detail.append(el('h2', { text: title }));
    const grid = el('div', { class: 'grid' });
    for (const w of wines) {
      grid.append(el('a', { class: 'card', href: `#/wijn/${w.id}`, style: { textDecoration: 'none', color: 'inherit' } },
        el('strong', { text: `${TYPE_ICONS[w.type] || ''} ${w.name}${w.vintage ? ' ' + w.vintage : ''}` }),
        el('div', { class: 'small muted', text: [w.producer, w.appellation || w.region, `${w.bottles} fles${w.bottles === 1 ? '' : 'sen'}${w.consumed ? ' gedronken' : ''}`, w.avg_rating ? `score ${Math.round(w.avg_rating)}` : null].filter(Boolean).join(' · ') })));
    }
    detail.append(grid);
    for (const p of producers) detail.append(producerPanel(p, { compact: false, onUpdated: () => load(false) }));
  }

  try {
    await load(true);
    if (pendingCount(data.missing)) locate();
  } catch (e) { toast(e.message, 'error'); }
  return { destroy };
}
