// Meldt een nieuwe versie. iOS houdt een app op het beginscherm lang open; zonder deze controle blijft de oude versie draaien.
import { el } from './util.js';

const HOUR = 60 * 60 * 1000;

function showBar() {
  if (document.getElementById('update-bar')) return;
  document.body.append(el('div', { class: 'update-bar', id: 'update-bar', role: 'status' }, el('span', { text: 'Er is een nieuwe versie.' }),
    el('button', { class: 'btn sm', type: 'button', text: 'Vernieuwen', onClick: () => window.location.reload() })));
}

export async function watchForUpdates(sw, { onUpdate = showBar } = {}) {
  // Zonder eerdere service worker is dit de eerste installatie en geen nieuwe versie.
  let known = !!sw.controller;
  sw.addEventListener('controllerchange', () => { if (known) onUpdate(); known = true; });
  try {
    const reg = await sw.register('sw.js', { updateViaCache: 'none' });
    const check = () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); }; // offline: later opnieuw
    document.addEventListener('visibilitychange', check);
    setInterval(check, HOUR);
  } catch { /* zonder service worker werkt de app gewoon, alleen zonder deze melding */ }
}
