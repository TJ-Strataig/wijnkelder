// Flesfoto als klein beeld bij een regel (ontwerp Galerij); zonder foto een fles in de kleur van de wijn.
import { el } from './util.js';
import { photoUrl } from './api.js';
import { zoomable } from './lightbox.js';

export function bottleThumb(w, { zoom = false } = {}) {
  const type = w?.type || 'overig';
  if (!w?.label_image_url) return el('div', { class: `bottle-thumb no-photo tint-${type}`, 'aria-hidden': 'true' });
  const img = el('img', { src: photoUrl(w.label_image_url), alt: zoom ? `Etiket van ${w.name}` : '', loading: 'lazy' });
  return el('div', { class: 'bottle-thumb' }, zoom ? zoomable(img) : img);
}
