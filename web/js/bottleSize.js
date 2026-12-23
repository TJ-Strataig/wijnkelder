// Flesinhoud kiezen: gangbare maten, plus de huidige waarde als die er niet bij staat (bijv. van een etiket gelezen).
import { el, select } from './util.js';

const SIZES = [
  [750, '750 ml (standaard)'], [187, '187 ml (piccolo)'], [200, '200 ml'], [250, '250 ml'], [375, '375 ml (halve fles)'], [500, '500 ml'],
  [620, '620 ml'], [700, '700 ml'], [1000, '1 l'], [1500, '1,5 l (magnum)'], [3000, '3 l (dubbele magnum)'], [6000, '6 l'],
];

/** Zet de inhoud in een keuzelijst; een maat die niet in de lijst staat, komt erbij in plaats van een lege keuze. */
export function setSize(node, value) {
  const ml = Number(value) || 750;
  if (!SIZES.some(([v]) => v === ml) && Number(node.extraSize) !== ml) {
    node.append(el('option', { value: ml, text: `${ml} ml` }));
    node.extraSize = ml;
  }
  node.value = String(ml);
}

export function sizeSelect(value, attrs = {}) {
  const node = select(SIZES, attrs);
  setSize(node, value);
  return node;
}
