// Vaste testkelder voor de AI-testset: verzonnen wijnhuizen, bekende eigenschappen. Jaren zijn relatief aan het lopende
// jaar, zodat de drinkstatus elk jaar gelijk blijft.
import { currentYear } from '../src/drinkStatus.js';

export const Y = currentYear();
const NOW = { drink_from: Y - 2, peak_from: Y - 1, peak_until: Y + 2, drink_until: Y + 5 };
const YOUNG = { drink_from: Y + 4, peak_from: Y + 7, peak_until: Y + 14, drink_until: Y + 18 };
const PAST = { drink_from: Y - 10, peak_from: Y - 8, peak_until: Y - 5, drink_until: Y - 3 };
const wine = (producer, name, type, country, region, grapes, [body, sweetness, tannin, acidity, alcohol], price, extra = {}) => ({
  producer, name, type, country, region, grapes, body, sweetness, tannin, acidity, alcohol, price, vintage: Y - 5, quantity: 1, ...NOW, ...extra,
});

export const WINES = [
  wine('Cascina Verdi', 'Barolo', 'rood', 'Italië', 'Piemonte', ['Nebbiolo'], ['vol', 'droog', 'hoog', 'hoog', 14.5], 45, { quantity: 2, location: 'Rek A, plank 3', vintage: Y - 10 }),
  wine('Cascina Nuova', 'Barolo', 'rood', 'Italië', 'Piemonte', ['Nebbiolo'], ['vol', 'droog', 'hoog', 'hoog', 14.5], 48, { ...YOUNG, vintage: Y - 3 }),
  wine('Château Pinède', 'Haut-Médoc', 'rood', 'Frankrijk', 'Bordeaux', ['Cabernet Sauvignon', 'Merlot'], ['vol', 'droog', 'hoog', 'medium', 13.5], 38),
  wine('Poggio Rosso', 'Chianti Classico', 'rood', 'Italië', 'Toscane', ['Sangiovese'], ['medium', 'droog', 'medium', 'hoog', 13.5], 19),
  wine('Domaine Colline', 'Fleurie', 'rood', 'Frankrijk', 'Beaujolais', ['Gamay'], ['licht', 'droog', 'laag', 'hoog', 12.5], 16),
  wine('Bodegas Sol', 'Rioja Crianza', 'rood', 'Spanje', 'Rioja', ['Tempranillo'], ['medium', 'droog', 'medium', 'medium', 13.5], 15, { rating: 94 }),
  wine('Bodegas Luna', 'Rioja Crianza', 'rood', 'Spanje', 'Rioja', ['Tempranillo'], ['medium', 'droog', 'medium', 'medium', 13.5], 15, { rating: 56 }),
  wine('Vecchio Colle', 'Cabernet Riserva', 'rood', 'Italië', 'Toscane', ['Cabernet Sauvignon'], ['vol', 'droog', 'hoog', 'medium', 13.5], 30, { ...PAST, vintage: Y - 14 }),
  wine('Domaine Marin', 'Muscadet Sèvre et Maine', 'wit', 'Frankrijk', 'Loire', ['Melon de Bourgogne'], ['licht', 'droog', 'n.v.t.', 'hoog', 12], 10),
  wine('Domaine Craie', 'Chablis', 'wit', 'Frankrijk', 'Bourgogne', ['Chardonnay'], ['medium', 'droog', 'n.v.t.', 'hoog', 12.5], 22),
  wine('Val Clair', 'Sancerre', 'wit', 'Frankrijk', 'Loire', ['Sauvignon Blanc'], ['licht', 'droog', 'n.v.t.', 'hoog', 12.5], 21),
  wine('Weingut Stein', 'Riesling Kabinett', 'wit', 'Duitsland', 'Mosel', ['Riesling'], ['licht', 'halfzoet', 'n.v.t.', 'hoog', 9], 14),
  wine('Weingut Berg', 'Riesling Trocken', 'wit', 'Duitsland', 'Rheingau', ['Riesling'], ['medium', 'droog', 'n.v.t.', 'hoog', 12], 17, { quantity: 3 }),
  wine('Golden Oak', 'Napa Chardonnay', 'wit', 'Verenigde Staten', 'Californië', ['Chardonnay'], ['vol', 'droog', 'n.v.t.', 'laag', 14.5], 28),
  wine('Mas Soleil', 'Côtes de Provence', 'rose', 'Frankrijk', 'Provence', ['Grenache', 'Cinsault'], ['licht', 'droog', 'laag', 'medium', 12.5], 13),
  wine('Maison Étoile', 'Champagne Brut', 'mousserend', 'Frankrijk', 'Champagne', ['Chardonnay', 'Pinot Noir'], ['medium', 'droog', 'n.v.t.', 'hoog', 12], 42),
  wine('Mas Blanc', 'Cava Brut', 'mousserend', 'Spanje', 'Penedès', ['Macabeo', 'Xarel·lo'], ['licht', 'droog', 'n.v.t.', 'hoog', 11.5], 11),
  wine('Château Doré', 'Sauternes', 'dessert', 'Frankrijk', 'Bordeaux', ['Sémillon'], ['vol', 'zoet', 'n.v.t.', 'hoog', 13.5], 35),
  wine('Quinta Velha', 'Late Bottled Vintage Port', 'port', 'Portugal', 'Douro', ['Touriga Nacional'], ['vol', 'zoet', 'hoog', 'medium', 20], 24),
  // Veel eenvoudige rode wijnen: vragen over de hele kelder hebben zo meer dan veertig treffers.
  ...Array.from({ length: 44 }, (_, i) => wine(`Adega ${i + 1}`, 'Tinto', 'rood', 'Portugal', 'Lisboa', ['Castelão'], ['medium', 'droog', 'medium', 'medium', 13], 8)),
];

/** Vult een lege testdatabase; geeft de wijnen met hun id terug. */
export function seedCellar(env, user) {
  const wines = [];
  const bottles = [];
  for (const { price, location, rating, quantity, ...w } of WINES) {
    const id = crypto.randomUUID();
    wines.push({ ...w, id, price, rating, quantity, location });
    const cols = { id, ...w, grapes: JSON.stringify(w.grapes), created_by: user.id };
    env.DB.raw.prepare(`INSERT INTO wines (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`).run(...Object.values(cols));
    for (let i = 0; i < quantity; i++) bottles.push([crypto.randomUUID(), id, price, location ?? null, user.id]);
    if (rating) env.DB.raw.prepare("INSERT INTO tasting_notes (id, wine_id, user_id, tasted_at, rating) VALUES (?, ?, ?, ?, ?)").run(crypto.randomUUID(), id, user.id, `${Y - 1}-06-01`, rating);
  }
  for (const b of bottles) env.DB.raw.prepare("INSERT INTO bottles (id, wine_id, price, location, added_by, status) VALUES (?, ?, ?, ?, ?, 'in_cellar')").run(...b);
  return wines;
}
