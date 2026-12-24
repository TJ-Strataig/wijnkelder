// Flesfoto als klein beeld bij een regel; zonder foto een fles in de kleur van de wijn.
import { el, shrinkImage } from './util.js';
import { api, photoUrl, session } from './api.js';
import { zoomable } from './lightbox.js';

// Lijsten vragen de kleine versie van een foto. Bestaat die nog niet, dan stuurt de server het origineel; deze browser
// maakt de kleine versie dan één keer aan (op de achtergrond, één tegelijk), voor alle apparaten.
const THUMB_SIDE = 640;
const tried = new Set();
let queue = Promise.resolve();

async function makeThumb(path) {
  const res = await fetch(photoUrl(path));
  if (!res.ok) return;
  const { blob } = await shrinkImage(await res.blob(), THUMB_SIDE, 0.8);
  await api.uploadThumb(decodeURIComponent(path.match(/^\/api\/photos\/([^?]+)/)[1]), blob);
}

/** <img> met de kleine versie van een opgeslagen foto (ondertekend pad van de server). */
export function thumbImg(path, { alt = '', loading = 'lazy' } = {}) {
  const img = el('img', { src: photoUrl(`${path}&size=thumb`), alt, loading, decoding: 'async' });
  img.addEventListener('load', () => {
    const key = path.split('?')[0];
    if (session.demo || tried.has(key) || Math.max(img.naturalWidth, img.naturalHeight) <= THUMB_SIDE) return;
    tried.add(key);
    queue = queue.then(() => makeThumb(path)).catch(() => {}); // lukt het niet, dan blijft het origineel in gebruik
  });
  return img;
}

export function bottleThumb(w, { zoom = false } = {}) {
  const type = w?.type || 'overig';
  if (!w?.label_image_url) return el('div', { class: `bottle-thumb no-photo tint-${type}`, 'aria-hidden': 'true' });
  const img = thumbImg(w.label_image_url, { alt: zoom ? `Etiket van ${w.name}` : '' });
  return el('div', { class: 'bottle-thumb' }, zoom ? zoomable(img, photoUrl(w.label_image_url)) : img);
}
