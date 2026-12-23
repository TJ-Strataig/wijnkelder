// Foto's vergroten: tik op een foto (met zoomable() gemarkeerd) en hij opent schermvullend. Foto's in dezelfde
// container met data-zoom-group (bijv. voor- en achterkant) kun je doorbladeren met de pijlen, vegen of ←/→.
// Tik op de foto om verder in te zoomen (en terug); sluiten met ×, Esc, een tik naast de foto of de terugknop.
import { el } from './util.js';

let current = null;
const linked = new WeakSet();

/** `full` = adres van de volledige foto als de afbeelding zelf een kleine versie is. */
export function zoomable(img, full = null) {
  if (!img || linked.has(img)) return img;
  linked.add(img);
  if (full) img.dataset.full = full;
  img.classList.add('zoomable');
  img.setAttribute('role', 'button');
  img.setAttribute('tabindex', '0');
  img.setAttribute('aria-label', `${img.alt || 'Foto'} vergroten`);
  const open = (e) => {
    e.preventDefault(); e.stopPropagation(); // niet ook de klik van de omringende kaart/knop uitvoeren
    const group = img.closest?.('[data-zoom-group]');
    const imgs = group ? [...group.querySelectorAll('img.zoomable')] : [img];
    openLightbox(imgs.map((i) => ({ src: i.dataset?.full || i.currentSrc || i.src, alt: i.alt || '' })), Math.max(0, imgs.indexOf(img)), img);
  };
  img.addEventListener('click', open);
  img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
  return img;
}

export function openLightbox(photos, index = 0, returnFocus = document.activeElement) {
  if (!photos.length) return;
  closeLightbox();
  let i = index;
  const pic = el('img', { class: 'lb-img', alt: '' });
  const stage = el('div', { class: 'lb-stage' }, pic);
  const caption = el('div', { class: 'lb-caption', 'aria-live': 'polite' });
  const close = el('button', { class: 'lb-btn lb-close', type: 'button', 'aria-label': 'Sluiten', text: '×' });
  const prev = el('button', { class: 'lb-btn lb-prev', type: 'button', 'aria-label': 'Vorige foto', text: '‹' });
  const next = el('button', { class: 'lb-btn lb-next', type: 'button', 'aria-label': 'Volgende foto', text: '›' });
  const multi = photos.length > 1;
  const box = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto vergroot' },
    stage, close, multi ? prev : null, multi ? next : null, caption);

  const show = (n) => {
    i = (n + photos.length) % photos.length;
    pic.classList.remove('zoomed');
    pic.style.width = '';
    pic.src = photos[i].src;
    pic.alt = photos[i].alt;
    caption.textContent = [photos[i].alt, multi ? `${i + 1}/${photos.length}` : null].filter(Boolean).join(' · ');
  };
  const toggleZoom = (e) => {
    e.stopPropagation();
    const r = pic.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    if (pic.classList.contains('zoomed')) { pic.classList.remove('zoomed'); pic.style.width = ''; return; }
    // 2,5× de getoonde grootte (minstens 1,5×; niet verder dan de echte resolutie als die groter is dan 1,5×).
    const target = Math.max(r.width * 1.5, Math.min(r.width * 2.5, pic.naturalWidth || r.width * 2.5));
    pic.classList.add('zoomed');
    pic.style.width = `${Math.round(target)}px`;
    // Zoom in op de plek waar getikt werd.
    stage.scrollLeft = pic.offsetWidth * fx - stage.clientWidth / 2;
    stage.scrollTop = pic.offsetHeight * fy - stage.clientHeight / 2;
  };
  pic.addEventListener('click', toggleZoom);
  stage.addEventListener('click', (e) => { if (e.target === stage) closeLightbox(); });
  close.addEventListener('click', closeLightbox);
  prev.addEventListener('click', (e) => { e.stopPropagation(); show(i - 1); });
  next.addEventListener('click', (e) => { e.stopPropagation(); show(i + 1); });
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
    else if (multi && e.key === 'ArrowLeft') show(i - 1);
    else if (multi && e.key === 'ArrowRight') show(i + 1);
    else if (e.key === 'Tab') { // focus binnen het venster houden
      const f = [close, ...(multi ? [prev, next] : [])];
      const at = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(at + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  };
  let startX = null;
  stage.addEventListener('touchstart', (e) => { startX = e.touches.length === 1 && !pic.classList.contains('zoomed') ? e.touches[0].clientX : null; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (startX === null || !multi) return;
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 50) show(i + (dx < 0 ? 1 : -1));
    startX = null;
  });
  const onHash = () => closeLightbox();

  document.addEventListener('keydown', onKey, true);
  window.addEventListener('hashchange', onHash);
  document.body.classList.add('lb-open');
  document.body.append(box);
  show(i);
  close.focus();
  current = { box, cleanup: () => { document.removeEventListener('keydown', onKey, true); window.removeEventListener('hashchange', onHash); }, returnFocus };
}

export function closeLightbox() {
  if (!current) return;
  const { box, cleanup, returnFocus } = current;
  current = null;
  cleanup();
  box.remove();
  document.body.classList.remove('lb-open');
  if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') returnFocus.focus();
}
