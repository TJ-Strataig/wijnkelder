// Plek van een fles kiezen uit de locaties die onder Rekken & vakken zijn opgebouwd.
import { el, input } from './util.js';
import { api } from './api.js';

const byName = (a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true, sensitivity: 'base' });

/**
 * Alle plekken waar een fles kan liggen, op volgorde. Een vak wordt bewaard als slot_id. Een locatie zonder rekken of een
 * rek zonder vakken heeft geen vak om naar te verwijzen; die plek wordt met zijn naam bewaard.
 */
export function placeOptions({ locations, racks, slots }) {
  const out = [];
  for (const l of [...locations].sort(byName)) {
    const ownRacks = racks.filter((r) => r.location_id === l.id).sort(byName);
    if (!ownRacks.length) out.push({ slot_id: null, location: l.name, label: l.name });
    for (const r of ownRacks) {
      const path = `${l.name} › ${r.name}`;
      const ownSlots = slots.filter((s) => s.rack_id === r.id).sort(byName);
      // De database bewaart maximaal 120 tekens; zonder inkorten zou de keuze bij het opslaan worden geweigerd.
      if (!ownSlots.length) out.push({ slot_id: null, location: path.slice(0, 120), label: path });
      for (const s of ownSlots) out.push({ slot_id: s.id, location: null, label: `${path} › ${s.name}` });
    }
  }
  return out;
}

// Kort bewaard, zodat een scherm met veel flessen de lijst één keer ophaalt.
let cached = null;
export function invalidatePlaces() { cached = null; }
function loadPlaces() {
  if (!cached || Date.now() - cached.at > 10_000) {
    const entry = { at: Date.now(), request: api.get('/api/locations') };
    entry.request.catch(() => { if (cached === entry) cached = null; });
    cached = entry;
  }
  return cached.request;
}

const same = (a, b) => (a.slot_id || b.slot_id ? a.slot_id === b.slot_id : (a.location || null) === (b.location || null));

/**
 * Keuzelijst voor de plek van een fles. De huidige plek blijft altijd gekozen, ook als het een oude vrije tekst is.
 * Zolang er nog niets is opgebouwd, blijft het een tekstveld. values() geeft { slot_id, location }.
 */
export function placePicker(current = {}, { label = 'Locatie in de kelder' } = {}) {
  const now = { slot_id: current.slot_id || null, location: current.slot_id ? null : current.location || null };
  const none = { slot_id: null, location: null, label: 'Geen locatie' };
  let options = [], text = null;
  const list = el('select', { 'aria-label': label });
  const holder = el('div', {}, list);
  const hint = el('small', { class: 'muted', hidden: true });

  function show(places) {
    options = [none, ...places];
    let index = options.findIndex((o) => same(o, now));
    if (index < 0) { options.push({ ...now, label: current.place || now.location || 'Huidige locatie' }); index = options.length - 1; }
    list.append(...options.map((o, i) => el('option', { value: i, text: o.label })));
    list.value = String(index);
  }

  const ready = loadPlaces().then((data) => {
    const places = placeOptions(data);
    if (places.length || now.slot_id) return show(places);
    text = input({ placeholder: 'Bijv. Rek A, plank 2', value: now.location || '', maxlength: 120, list: 'locaties', 'aria-label': label });
    list.remove(); holder.append(text);
    hint.textContent = 'Bouw je locaties op onder Meer → Rekken & vakken; daarna kies je hier uit een lijst.';
    hint.hidden = false;
  }).catch(() => {
    show([]);
    hint.textContent = 'De locaties konden niet worden geladen; de huidige locatie blijft staan.';
    hint.hidden = false;
  });

  return {
    ready,
    node: el('label', { class: 'field' }, el('span', { text: label }), holder, hint),
    values() {
      if (text) return { slot_id: null, location: text.value.trim() || null };
      const chosen = options[Number(list.value)];
      return chosen && options.length ? { slot_id: chosen.slot_id, location: chosen.location } : now;
    },
  };
}
