// Etiketfoto's: voorkant en (optioneel) achterkant van één fles.
// Hetzelfde blok wordt gebruikt bij Eén wijn, Bij vrienden, Bulk en de Sommelier-chat, zodat de AI overal beide
// kanten kan lezen (druiven, alcohol, inhoud en bottelaar staan vaak alleen op het achteretiket).
import { el, clear, toast, shrinkImage } from './util.js';
import { api, photoUrl } from './api.js';
import { zoomable } from './lightbox.js';

/** Herkenning met voorkant en optioneel achterkant (data-URL's). */
export function recognizeLabel(image, backImage, extra = {}) {
  return api.post('/api/ai/recognize', { image, ...(backImage ? { back_image: backImage } : {}), ...extra });
}

/** Opgeslagen (ondertekende) foto ophalen en verkleinen voor de herkenning. */
export async function loadStoredPhoto(url) {
  const res = await fetch(photoUrl(url));
  if (!res.ok) throw new Error(`Foto ophalen mislukt (${res.status}).`);
  return shrinkImage(await res.blob());
}

/**
 * Twee fotovakjes. Een kant is null, { url, key } (al opgeslagen) of { blob, dataUrl, key? } (nieuw gekozen).
 * onChange(side) wordt aangeroepen na kiezen of verwijderen.
 */
export function labelPhotoPicker({ front = null, back = null, onChange = () => {}, frontLabel = 'Voorkant', backLabel = 'Achterkant' } = {}) {
  const state = { front, back };
  const node = el('div', { class: 'label-photos' });

  function slot(side, label, optional) {
    const input = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const box = el('div', { class: 'label-photo', role: 'button', tabindex: 0, title: `${label}: foto maken of kiezen`, dataset: { side } });
    const actions = el('div', { class: 'label-photo-actions' });
    const wrap = el('div', { class: 'label-photo-slot' }, box, actions, input);
    const pick = () => input.click();
    box.addEventListener('click', pick);
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('active'); });
    box.addEventListener('dragleave', () => box.classList.remove('active'));
    box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('active'); const f = [...(e.dataTransfer?.files || [])].find((x) => x.type.startsWith('image/')); if (f) choose(f); });
    input.addEventListener('change', () => { const f = input.files?.[0]; input.value = ''; if (f) choose(f); });

    async function choose(file) {
      try {
        box.classList.add('busy');
        const photo = await shrinkImage(file);
        state[side] = { blob: photo.blob, dataUrl: photo.dataUrl };
        draw();
        onChange(side);
      } catch (e) { toast(e.message, 'error'); } finally { box.classList.remove('busy'); }
    }
    function draw() {
      clear(box); clear(actions);
      const cur = state[side];
      const src = cur?.dataUrl || (cur?.url ? photoUrl(cur.url) : null);
      if (src) {
        box.classList.add('filled');
        box.append(zoomable(el('img', { src, alt: label })), el('span', { class: 'label-photo-tag', text: label })); // tik = vergroten; "Vervangen" kiest een nieuwe
        actions.append(el('button', { class: 'btn ghost sm', type: 'button', text: 'Vervangen', onClick: pick }));
        if (optional) actions.append(el('button', { class: 'btn ghost sm', type: 'button', text: 'Verwijderen', onClick: () => { state[side] = null; draw(); onChange(side); } }));
      } else {
        box.classList.remove('filled');
        box.append(el('div', { class: 'label-photo-ico', text: '📷' }), el('strong', { text: label }),
          el('div', { class: 'muted small', text: optional ? 'optioneel · helpt de AI' : 'tik om een foto te maken of te kiezen' }));
      }
    }
    draw();
    return { wrap, draw };
  }

  const slots = { front: slot('front', frontLabel, false), back: slot('back', backLabel, true) };
  node.append(slots.front.wrap, slots.back.wrap);

  async function sideDataUrl(side) {
    const cur = state[side];
    if (!cur) return null;
    if (!cur.dataUrl && cur.url) Object.assign(cur, await loadStoredPhoto(cur.url));
    return cur.dataUrl;
  }
  async function sideKey(side) {
    const cur = state[side];
    if (!cur) return null;
    if (!cur.key) cur.key = (await api.upload(cur.blob)).key;
    return cur.key;
  }

  return {
    node,
    has: (side) => !!state[side],
    isNew: (side) => !!state[side]?.blob,
    /** Voor de herkenning: { image, backImage } als data-URL; opgeslagen foto's worden zo nodig opgehaald. */
    async dataUrls() { return { image: await sideDataUrl('front'), backImage: await sideDataUrl('back') }; },
    /** Uploadt nieuwe foto's (één keer) en geeft de sleutels; null = geen foto (of verwijderd). */
    async keys() {
      if (state.back && !state.front) throw new Error('Maak eerst een foto van de voorkant; de achterkant hoort daarbij.');
      return { label_image_key: await sideKey('front'), back_image_key: await sideKey('back') };
    },
    /** De gekozen foto's zelf ({ blob, dataUrl } of { url, key }), bijv. om ze aan een fles in de bulklijst te geven. */
    current: () => ({ front: state.front, back: state.back }),
    reset() { state.front = null; state.back = null; slots.front.draw(); slots.back.draw(); },
  };
}
