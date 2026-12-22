// Tekent een fles met etiket (SVG) voor de verzonnen wijnen van de demo. Geen opslag, geen echte etiketten.
import { DEMO_WINES, DEMO_QUEUE_LABEL, demoPhotoIndex } from './demoData.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Per type: achtergrond (boven, onder), glas (rand, midden) en capsule.
const LOOK = {
  rood: ['#6d2733', '#2c0d14', '#0e1510', '#2c3b2c', '#5a1420'],
  wit: ['#dfe3cf', '#9aa583', '#6f7b3c', '#c3c97c', '#c9a24a'],
  rose: ['#f6dcd4', '#d79a90', '#d98b80', '#f8c9bd', '#e7d6d0'],
  mousserend: ['#e9dfc4', '#a98f55', '#14301f', '#3a6246', '#c9a24a'],
  port: ['#4a2a3a', '#170a12', '#0b0a0c', '#2b2229', '#1d1418'],
  dessert: ['#f3dfae', '#b98532', '#b9781d', '#f0c251', '#8a5a14'],
  versterkt: ['#e8dcc0', '#a48d62', '#2b2a16', '#5d5a30', '#26211a'],
  oranje: ['#f2d3a8', '#b56a2b', '#a9561a', '#eba04f', '#5b3216'],
};
const RED_WALLS = [['#6d2733', '#2c0d14'], ['#a48a72', '#4f3a2c'], ['#5d6a68', '#222b2b']]; // rood komt het meest voor: wat afwisseling
const PAPER = [['#fbf5e6', '#3a1a20', '#a8823a'], ['#f4efe6', '#1f2a37', '#7a2230'], ['#1f1a1c', '#f3e6cf', '#c9a24a']];
// Hoge schouders (Bordeaux) en aflopende schouders (Bourgogne, Champagne, Mosel).
const SQUARE = 'M268 120h64v130c0 40 58 44 58 104v356q0 30-30 30H240q-30 0-30-30V354c0-60 58-64 58-104z';
const SLOPED = 'M270 120h60v110c4 70 72 110 72 190v290q0 30-30 30H228q-30 0-30-30V420c0-80 68-120 72-190z';

// Regels van hooguit `max` tekens, op woordgrenzen.
function wrap(text, max) {
  const lines = [''];
  for (const word of String(text).split(' ')) {
    if (lines.at(-1) && `${lines.at(-1)} ${word}`.length > max) lines.push(word);
    else lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim();
  }
  return lines;
}

/** SVG bij een fotosleutel van de demo, of null als de sleutel geen demofoto is. */
export function demoLabelSvg(key, year = new Date().getFullYear()) {
  const index = demoPhotoIndex(key);
  if (index === null) return null;
  const w = index === DEMO_WINES.length ? DEMO_QUEUE_LABEL : DEMO_WINES[index];
  if (!w) return null;
  const [wallTop, wallBottom, edge, middle, capsule] = LOOK[w.type] || LOOK.rood;
  const [top, bottom] = w.type === 'rood' ? RED_WALLS[(index >> 1) % RED_WALLS.length] : [wallTop, wallBottom];
  const [paper, ink, accent] = PAPER[index % PAPER.length];
  const square = ['Bordeaux', 'Rioja', 'Piemonte', 'Toscane', 'Mendoza', 'Colchagua', 'Barossa Valley', 'Douro'].includes(w.region) || w.type === 'port' || w.type === 'versterkt';
  let y = 470;
  const text = (value, size, color, gap, extra = '') => { y += gap; return `<text x="300" y="${y}" font-size="${size}" fill="${color}" ${extra}>${esc(value)}</text>`; };
  const name = wrap(w.name, 13);
  const rows = [
    ...wrap(w.producer, 19).map((l) => text(l, 17, ink, 21, 'letter-spacing="0.5"')),
    ...name.map((l, i) => text(l, name.length > 2 ? 23 : 27, ink, i ? 27 : 40, 'font-weight="700"')),
  ];
  const line = y + 16;
  y = line + 4;
  rows.push(...wrap(w.appellation || '', 22).map((l) => text(l, 14, accent, 19, 'font-style="italic"')), text(w.age === null ? 'N.V.' : year - w.age, 21, ink, 27));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800">
<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
<linearGradient id="g"><stop offset="0" stop-color="${edge}"/><stop offset=".32" stop-color="${middle}"/><stop offset=".6" stop-color="${edge}"/><stop offset="1" stop-color="${edge}"/></linearGradient></defs>
<rect width="600" height="800" fill="url(#b)"/><ellipse cx="300" cy="742" rx="150" ry="16" fill="#000" opacity=".28"/>
<path d="${square ? SQUARE : SLOPED}" fill="url(#g)"/><rect x="264" y="70" width="72" height="${w.type === 'mousserend' ? 170 : 120}" rx="8" fill="${capsule}"/><rect x="264" y="${w.type === 'mousserend' ? 228 : 178}" width="72" height="5" fill="#000" opacity=".25"/>
<rect x="${square ? 210 : 198}" y="452" width="${square ? 180 : 204}" height="${y - 452 + 24}" fill="${paper}"/><rect x="${square ? 217 : 205}" y="459" width="${square ? 166 : 190}" height="${y - 452 + 10}" fill="none" stroke="${accent}" stroke-width="1.5"/>
<path d="M270 ${line}h60" stroke="${accent}" stroke-width="2"/>
<g font-family="Georgia, 'Times New Roman', serif" text-anchor="middle">${rows.join('')}</g></svg>`;
}
