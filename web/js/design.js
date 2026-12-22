const KEY = 'wijnkelder.design';

// Volgorde = volgorde in Instellingen en van de wisselknop in de bovenbalk.
export const DESIGNS = [['modern', 'Modern'], ['gallery', 'Galerij'], ['classic', 'Klassiek']];
const normalize = (design) => (DESIGNS.some(([key]) => key === design) ? design : 'modern');

export function designLabel(design) {
  return DESIGNS.find(([key]) => key === normalize(design))[1];
}

export function getDesign() {
  try {
    return normalize(localStorage.getItem(KEY));
  } catch {
    return 'modern';
  }
}

export const isGallery = () => getDesign() === 'gallery';

// Galerij toont koppen en tabbladen zonder emoji ervoor; de andere ontwerpen houden ze.
export const heading = (text) => (isGallery() && typeof text === 'string' ? text.replace(/^\p{Extended_Pictographic}\uFE0F?\s+/u, '') : text);

export function applyDesign(design = getDesign()) {
  const mode = normalize(design);
  document.documentElement.dataset.design = mode;
  // Galerij bouwt voort op de opmaak van Modern en krijgt daarom beide klassen.
  document.body?.classList.toggle('design-modern', mode !== 'classic');
  document.body?.classList.toggle('design-gallery', mode === 'gallery');
  document.body?.classList.toggle('design-classic', mode === 'classic');
  return mode;
}

export function setDesign(design) {
  const mode = normalize(design);
  try { localStorage.setItem(KEY, mode); } catch { /* veilige fallback: huidige pagina blijft bruikbaar */ }
  applyDesign(mode);
  // app.js past het menu en de open pagina aan.
  if (typeof window !== 'undefined') window.dispatchEvent?.(new Event('wk:design'));
  return mode;
}

export function nextDesign(design = getDesign()) {
  const index = DESIGNS.findIndex(([key]) => key === normalize(design));
  return DESIGNS[(index + 1) % DESIGNS.length][0];
}

export function toggleDesign() {
  return setDesign(nextDesign());
}
