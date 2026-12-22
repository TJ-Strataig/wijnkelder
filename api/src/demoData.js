// De verzonnen wijnkelder van de demo (zie demo.js). Wijnhuizen, wijnen en personen bestaan niet; streken en druiven wel.
// Jaartallen en datums rekenen vanaf het moment van openen, zodat de demo altijd wijnen in elk drinkvenster laat zien.

export const DEMO_USER = { id: 'demo-bezoeker', name: 'Demo' };
const SOPHIE = 'demo-sophie', DAAN = 'demo-daan';

// Foto's van de demo staan niet in de opslag: bij deze sleutels tekent demoLabel.js een fles met etiket.
const PHOTO_PREFIX = 'labels/00000000-0000-4000-8000-';
export const demoPhotoKey = (index) => `${PHOTO_PREFIX}${String(index).padStart(12, '0')}.jpg`;
export function demoPhotoIndex(key) {
  const m = new RegExp(`^${PHOTO_PREFIX}(\\d{12})\\.jpg$`).exec(key);
  return m ? Number(m[1]) : null;
}

// age = leeftijd in jaren (null = zonder jaargang); drink en peak = jaren ten opzichte van nu; at = [breedte, lengte].
// drunk: [dagen geleden, door wie, score, notitie, gerecht, [geuren], extra]
export const DEMO_WINES = [
  { key: 'bel-exemple', name: 'Grand Vin', producer: 'Château Bel Exemple', country: 'Frankrijk', region: 'Bordeaux', appellation: 'Saint-Estèphe', type: 'rood', age: 10, grapes: ['Cabernet Sauvignon', 'Merlot'], alcohol: 13.5, body: 'vol', tannin: 'hoog', acidity: 'medium', drink: [-2, 10], peak: [0, 6], temp: '17-18 °C', decant: 60, food: ['Lamsrack', 'Entrecote', 'Oude kaas'], price: 42, bottles: 6, slot: 'A1', shop: 'Wijnhandel De Proef', favorite: 1, aging: 1, at: [45.264, -0.774], text: 'Klassieke, stevige Bordeaux met cassis, cederhout en een lange, droge afdronk.', drunk: [[48, SOPHIE, 93, 'Prachtig in balans. Na een uur in de karaf kwam het fruit los.', 'Lamsrack met rozemarijn', ['cassis', 'cederhout', 'tabak'], { again: 1 }], [48, DAAN, 91, 'Stevig, maar de tannine is mooi rond.', 'Lamsrack met rozemarijn', ['cassis', 'grafiet'], { again: 1, same: 1 }]] },
  { key: 'modele-rood', name: 'Les Vieilles Vignes', producer: 'Domaine du Modèle', country: 'Frankrijk', region: 'Bourgogne', appellation: 'Gevrey-Chambertin', type: 'rood', age: 6, grapes: ['Pinot Noir'], alcohol: 13, body: 'medium', tannin: 'medium', acidity: 'hoog', drink: [-1, 5], peak: [0, 3], temp: '15-16 °C', decant: 20, food: ['Eendenborst', 'Paddenstoelenrisotto'], price: 58, bottles: 3, slot: 'A2', shop: 'Gekocht op vakantie', favorite: 1, at: [47.226, 4.968], text: 'Verfijnde pinot met rode kers, bosgrond en zijdezachte tannine.', drunk: [[120, SOPHIE, 94, 'Elegant en geurig. Mijn favoriet van dit jaar.', 'Eendenborst', ['kers', 'bosgrond', 'viooltjes'], { again: 1 }], [120, DAAN, 86, 'Mooi, maar voor mij mag het wat voller.', 'Eendenborst', ['kers'], { again: 0, same: 1 }]] },
  { key: 'modele-wit', name: 'Clos de la Maquette', producer: 'Domaine du Modèle', country: 'Frankrijk', region: 'Bourgogne', appellation: 'Meursault', type: 'wit', age: 4, grapes: ['Chardonnay'], alcohol: 13, body: 'vol', tannin: 'n.v.t.', acidity: 'medium', drink: [-2, 4], peak: [-1, 2], temp: '11-13 °C', food: ['Kreeft', 'Tarbot', 'Kip in roomsaus'], price: 49, bottles: 2, slot: 'B1', shop: 'Gekocht op vakantie', at: [46.978, 4.77], text: 'Rijke chardonnay met hazelnoot, citrus en een romige structuur.', drunk: [[75, DAAN, 90, 'Romig zonder zwaar te worden.', 'Tarbot met beurre blanc', ['hazelnoot', 'citroen', 'boter'], { again: 1 }]] },
  { key: 'prototype-brut', name: 'Brut Réserve', producer: 'Maison Prototype', country: 'Frankrijk', region: 'Champagne', appellation: 'Champagne', type: 'mousserend', age: null, grapes: ['Chardonnay', 'Pinot Noir', 'Pinot Meunier'], alcohol: 12, body: 'medium', tannin: 'n.v.t.', acidity: 'hoog', drink: [-1, 3], peak: [-1, 2], temp: '8-10 °C', food: ['Oesters', 'Borrelhapjes'], price: 36, bottles: 4, slot: 'C1', shop: 'Wijnhandel De Proef', at: [49.043, 3.957], text: 'Frisse champagne met groene appel, brioche en een fijne mousse.', drunk: [[200, SOPHIE, 89, 'Feestelijk en strak.', 'Oesters', ['appel', 'brioche'], { again: 1, occasion: 'Verjaardag' }]] },
  { key: 'musterberg', name: 'Riesling Kabinett', producer: 'Weingut Musterberg', country: 'Duitsland', region: 'Mosel', appellation: 'Mosel', type: 'wit', age: 5, grapes: ['Riesling'], alcohol: 8.5, sweetness: 'halfzoet', body: 'licht', tannin: 'n.v.t.', acidity: 'hoog', drink: [-3, 8], peak: [0, 5], temp: '8-10 °C', food: ['Thaise curry', 'Sushi'], price: 14, bottles: 5, slot: 'B1', shop: 'Wijnhandel De Proef', at: [49.916, 7.069], text: 'Licht en speels: perzik, limoen en leisteen, met een vleugje zoet.', drunk: [[30, SOPHIE, 90, 'Precies goed bij pittig eten.', 'Groene curry', ['perzik', 'limoen'], { again: 1 }]] },
  { key: 'esempio-barolo', name: 'Riserva della Prova', producer: 'Cantina Esempio', country: 'Italië', region: 'Piemonte', appellation: 'Barolo', type: 'rood', age: 8, grapes: ['Nebbiolo'], alcohol: 14.5, body: 'vol', tannin: 'hoog', acidity: 'hoog', drink: [1, 15], peak: [4, 10], temp: '17-18 °C', decant: 120, food: ['Ossobuco', 'Truffelpasta'], price: 55, bottles: 3, slot: 'A2', shop: 'Online besteld', aging: 1, at: [44.611, 7.942], text: 'Krachtige barolo met rozen, teer en kers. Heeft nog een paar jaar rust nodig.' },
  { key: 'campione', name: 'Chianti Classico', producer: 'Tenuta Campione', country: 'Italië', region: 'Toscane', appellation: 'Chianti Classico', type: 'rood', age: 4, grapes: ['Sangiovese'], alcohol: 13.5, body: 'medium', tannin: 'medium', acidity: 'hoog', drink: [-1, 3], peak: [0, 2], temp: '16-17 °C', food: ['Pasta met tomatensaus', 'Pizza', 'Bistecca'], price: 17, bottles: 6, slot: 'A1', shop: 'Online besteld', at: [43.468, 11.43], text: 'Sappige sangiovese met zure kers, tomatenblad en kruiden.', drunk: [[14, DAAN, 87, 'Topwijn voor een doordeweekse pasta.', 'Lasagne', ['kers', 'kruiden'], { again: 1 }]] },
  { key: 'ejemplo', name: 'Reserva', producer: 'Bodegas Ejemplo', country: 'Spanje', region: 'Rioja', appellation: 'Rioja', type: 'rood', age: 9, grapes: ['Tempranillo', 'Garnacha'], alcohol: 14, body: 'vol', tannin: 'medium', acidity: 'medium', drink: [-4, 1], peak: [-3, 0], temp: '16-18 °C', decant: 30, food: ['Lamskoteletten', 'Manchego', 'Stoofvlees'], price: 22, bottles: 4, slot: 'A3', shop: 'Wijnhandel De Proef', favorite: 1, at: [42.57, -2.55], text: 'Rijpe rioja met pruim, vanille en leer. Nu op dronk, niet te lang meer bewaren.', drunk: [[62, DAAN, 92, 'Zacht, rijp en heel compleet.', 'Stoofvlees', ['pruim', 'vanille', 'leer'], { again: 1 }], [62, SOPHIE, 89, 'Lekker hout, goed gedoseerd.', 'Stoofvlees', ['pruim', 'vanille'], { again: 1, same: 1 }], [260, DAAN, 90, 'Gul en warm.', 'Barbecue', ['pruim', 'leer'], { again: 1 }]] },
  { key: 'mostra', name: 'Albariño', producer: 'Adega Mostra', country: 'Spanje', region: 'Rías Baixas', appellation: 'Rías Baixas', type: 'wit', age: 2, grapes: ['Albariño'], alcohol: 12.5, body: 'licht', tannin: 'n.v.t.', acidity: 'hoog', drink: [-1, 1], peak: [-1, 0], temp: '8-10 °C', food: ['Mosselen', 'Gegrilde vis', 'Oesters'], price: 13, bottles: 3, slot: 'B2', shop: 'Supermarkt', at: [42.51, -8.81], text: 'Zilt en fris, met abrikoos en grapefruit.', drunk: [[95, SOPHIE, 88, 'Zee in een glas.', 'Mosselen', ['grapefruit', 'abrikoos', 'zilt'], { again: 1 }]] },
  { key: 'prototipo-port', name: 'Vintage Port', producer: 'Quinta do Protótipo', country: 'Portugal', region: 'Douro', appellation: 'Porto', type: 'port', age: 15, grapes: ['Touriga Nacional', 'Touriga Franca'], alcohol: 20, sweetness: 'zoet', body: 'vol', tannin: 'hoog', acidity: 'medium', drink: [-3, 25], peak: [3, 18], temp: '16-18 °C', decant: 120, food: ['Blauwe kaas', 'Chocoladetaart'], price: 48, bottles: 2, slot: 'C2', gift: ['Oom Karel', 'Jubileum'], aging: 1, at: [41.19, -7.55], text: 'Donkere port met braam, chocolade en peper. Kan nog decennia mee.' },
  { key: 'prototipo-tinto', name: 'Tinto', producer: 'Quinta do Protótipo', country: 'Portugal', region: 'Douro', appellation: 'Douro', type: 'rood', age: 5, grapes: ['Touriga Nacional', 'Tinta Roriz'], alcohol: 14, body: 'vol', tannin: 'medium', acidity: 'medium', drink: [-2, 3], peak: [-1, 1], temp: '16-18 °C', food: ['Gegrild vlees', 'Chorizo'], price: 15, bottles: 5, slot: 'A3', shop: 'Online besteld', at: [41.16, -7.79], text: 'Warm en kruidig, met zwarte bes en een vleugje rook.', drunk: [[150, DAAN, 88, 'Veel wijn voor het geld.', 'Spareribs', ['zwarte bes', 'rook'], { again: 1 }]] },
  { key: 'essai-rose', name: 'Rosé de l’Essai', producer: 'Domaine de l’Essai', country: 'Frankrijk', region: 'Provence', appellation: 'Côtes de Provence', type: 'rose', age: 1, grapes: ['Grenache', 'Cinsault'], alcohol: 12.5, body: 'licht', tannin: 'laag', acidity: 'medium', drink: [0, 1], peak: [0, 1], temp: '8-10 °C', food: ['Salade niçoise', 'Zalm'], price: 15, bottles: 4, slot: 'B2', shop: 'Supermarkt', at: [43.41, 6.27], text: 'Bleke, droge rosé met aardbei en meloen.', drunk: [[170, SOPHIE, 85, 'Zomer op het terras.', 'Salade niçoise', ['aardbei', 'meloen'], { again: 1 }]] },
  { key: 'echantillon', name: 'Sauternes', producer: 'Château Échantillon', country: 'Frankrijk', region: 'Bordeaux', appellation: 'Sauternes', type: 'dessert', age: 12, grapes: ['Sémillon', 'Sauvignon Blanc'], alcohol: 14, sweetness: 'zoet', body: 'vol', tannin: 'n.v.t.', acidity: 'medium', volume: 375, drink: [-5, 15], peak: [-2, 8], temp: '9-11 °C', food: ['Roquefort', 'Crème brûlée'], price: 28, bottles: 2, slot: 'C2', shop: 'Wijnhandel De Proef', at: [44.534, -0.345], text: 'Honing, abrikoos en saffraan, met frisse zuren die alles dragen.', drunk: [[310, DAAN, 93, 'Een glas is genoeg, maar wat een glas.', 'Roquefort', ['honing', 'abrikoos', 'saffraan'], { again: 1, occasion: 'Kerst' }]] },
  { key: 'beispiel', name: 'Grüner Veltliner', producer: 'Weingut Beispiel', country: 'Oostenrijk', region: 'Kamptal', appellation: 'Kamptal', type: 'wit', age: 3, grapes: ['Grüner Veltliner'], alcohol: 12.5, body: 'medium', tannin: 'n.v.t.', acidity: 'hoog', drink: [-1, 2], peak: [-1, 1], temp: '9-11 °C', food: ['Wiener schnitzel', 'Asperges'], price: 16, bottles: 4, slot: 'B2', shop: 'Wijnhandel De Proef', at: [48.476, 15.708], text: 'Witte peper, peer en groene kruiden.', drunk: [[210, SOPHIE, 87, 'Ideaal bij asperges.', 'Asperges à la flamande', ['witte peper', 'peer'], { again: 1 }]] },
  { key: 'demo-ridge', name: 'Shiraz', producer: 'Sample Ridge Estate', country: 'Australië', region: 'Barossa Valley', appellation: 'Barossa Valley', type: 'rood', age: 7, grapes: ['Shiraz'], alcohol: 14.5, body: 'vol', tannin: 'medium', acidity: 'medium', drink: [-3, 4], peak: [-1, 2], temp: '16-18 °C', decant: 30, food: ['Barbecue', 'Hertenbiefstuk'], price: 34, bottles: 2, slot: 'A3', gift: ['Marit', 'Verjaardag'], at: [-34.53, 138.95], text: 'Gul en donker, met braam, zwarte peper en eucalyptus.', drunk: [[130, DAAN, 91, 'Vol gas, maar in balans.', 'Barbecue', ['braam', 'zwarte peper'], { again: 1 }], [130, SOPHIE, 80, 'Te zwaar voor mij.', 'Barbecue', ['braam'], { again: 0, same: 1 }]] },
  { key: 'sample-creek', name: 'Pinot Noir', producer: 'Sample Creek', country: 'Nieuw-Zeeland', region: 'Central Otago', appellation: 'Central Otago', type: 'rood', age: 7, grapes: ['Pinot Noir'], alcohol: 13.5, body: 'medium', tannin: 'laag', acidity: 'medium', drink: [-5, -1], peak: [-4, -2], temp: '14-16 °C', food: ['Eend', 'Zalm'], price: 29, bottles: 1, slot: 'A2', shop: 'Online besteld', at: [-45.03, 169.2], text: 'Rijpe kers en specerijen. Over het hoogtepunt heen, dus snel openen.' },
  { key: 'maqueta', name: 'Carménère', producer: 'Viña Maqueta', country: 'Chili', region: 'Colchagua', appellation: 'Valle de Colchagua', type: 'rood', age: 4, grapes: ['Carménère'], alcohol: 14, body: 'vol', tannin: 'medium', acidity: 'medium', drink: [-1, 2], peak: [-1, 1], temp: '16-18 °C', food: ['Chili con carne', 'Gegrilde groenten'], price: 12, bottles: 3, slot: 'A3', shop: 'Supermarkt', at: [-34.64, -71.36], text: 'Paprika, bosvrucht en een zachte, kruidige afdronk.', drunk: [[230, DAAN, 78, 'Wat groen, niet mijn stijl.', 'Chili con carne', ['paprika', 'bosvrucht'], { again: 0 }]] },
  { key: 'prueba', name: 'Malbec', producer: 'Bodega Prueba', country: 'Argentinië', region: 'Mendoza', appellation: 'Mendoza', type: 'rood', age: 3, grapes: ['Malbec'], alcohol: 14, body: 'vol', tannin: 'medium', acidity: 'medium', drink: [0, 4], peak: [0, 3], temp: '16-18 °C', food: ['Biefstuk', 'Hamburger'], price: 16, bottles: 4, slot: 'A3', shop: 'Wijnhandel De Proef', at: [-33.04, -68.88], text: 'Pruim, viooltjes en cacao. Een allemansvriend bij rood vlees.', drunk: [[22, DAAN, 88, 'Bij de biefstuk op zijn plek.', 'Biefstuk', ['pruim', 'cacao'], { again: 1 }]] },
  { key: 'voorbeeldkloof', name: 'Chenin Blanc', producer: 'Voorbeeldkloof', country: 'Zuid-Afrika', region: 'Stellenbosch', appellation: 'Stellenbosch', type: 'wit', age: 3, grapes: ['Chenin Blanc'], alcohol: 13.5, body: 'medium', tannin: 'n.v.t.', acidity: 'medium', drink: [-1, 3], peak: [0, 2], temp: '9-11 °C', food: ['Kip met citroen', 'Zachte kaas'], price: 14, bottles: 3, slot: 'B2', shop: 'Supermarkt', at: [-33.93, 18.86], text: 'Gele appel, honingmeloen en een zacht randje hout.' },
  { key: 'nimushi', name: 'Rkatsiteli Qvevri', producer: 'Nimushi Cellar', country: 'Georgië', region: 'Kacheti', appellation: 'Kacheti', type: 'oranje', age: 4, grapes: ['Rkatsiteli'], alcohol: 12.5, body: 'medium', tannin: 'medium', acidity: 'medium', drink: [-1, 4], peak: [0, 3], temp: '13-15 °C', food: ['Gegrilde aubergine', 'Harde kaas'], price: 19, bottles: 2, slot: 'B3', shop: 'Online besteld', check: 1, confidence: 0.62, at: [41.92, 45.47], text: 'Amberkleurig en stevig, met gedroogde abrikoos, thee en walnoot.' },
  { key: 'demo-sancerre', name: 'Sancerre', producer: 'Domaine de la Démo', country: 'Frankrijk', region: 'Loire', appellation: 'Sancerre', type: 'wit', age: 2, grapes: ['Sauvignon Blanc'], alcohol: 12.5, body: 'licht', tannin: 'n.v.t.', acidity: 'hoog', drink: [-1, 3], peak: [0, 1], temp: '8-10 °C', food: ['Geitenkaas', 'Gegrilde vis'], price: 19, bottles: 3, slot: 'B1', shop: 'Wijnhandel De Proef', at: [47.331, 2.839], text: 'Strak en mineraal, met kruisbes, citrus en vuursteen.', drunk: [[40, SOPHIE, 89, 'Met geitenkaas een klassieker.', 'Salade met geitenkaas', ['kruisbes', 'citroen', 'vuursteen'], { again: 1 }]] },
  { key: 'specimen', name: 'Cuvée Témoin', producer: 'Domaine Spécimen', country: 'Frankrijk', region: 'Rhône', appellation: 'Châteauneuf-du-Pape', type: 'rood', age: 9, grapes: ['Grenache', 'Syrah', 'Mourvèdre'], alcohol: 14.5, body: 'vol', tannin: 'medium', acidity: 'medium', drink: [-3, 5], peak: [-1, 3], temp: '16-18 °C', decant: 45, food: ['Wildstoof', 'Lamsbout'], price: 39, bottles: 2, slot: 'A1', gift: ['De buren', 'Oppassen'], at: [44.056, 4.831], text: 'Rijp rood fruit, garrigue en zoethout. Een wijn voor de winter.' },
  // Met opzet een andere schrijfwijze van het wijnhuis: zo is het samenvoegen onder Wijnhuizen te zien.
  { key: 'bel-exemple-2', name: 'Le Second', producer: 'Ch. Bel Exemple', country: 'Frankrijk', region: 'Bordeaux', appellation: 'Saint-Estèphe', type: 'rood', age: 7, grapes: ['Merlot', 'Cabernet Sauvignon'], alcohol: 13.5, body: 'medium', tannin: 'medium', acidity: 'medium', drink: [-3, 1], peak: [-2, 0], temp: '16-18 °C', food: ['Kalfsvlees', 'Coq au vin'], price: 21, bottles: 2, slot: 'A1', shop: 'Wijnhandel De Proef', check: 1, confidence: 0.81, at: [45.264, -0.774], text: 'De toegankelijke tweede wijn: rood fruit, laurier en zachte tannine.' },
  { key: 'muestra', name: 'Fino', producer: 'Bodegas Muestra', country: 'Spanje', region: 'Andalusië', appellation: 'Jerez', type: 'versterkt', age: null, grapes: ['Palomino'], alcohol: 15, body: 'licht', tannin: 'n.v.t.', acidity: 'laag', drink: [-1, 0], peak: [-1, 0], temp: '7-9 °C', food: ['Amandelen', 'Tapas', 'Olijven'], price: 11, bottles: 1, slot: 'C2', shop: 'Supermarkt', at: [36.68, -6.13], text: 'Kurkdroog, met amandel, gist en zeelucht.', drunk: [[180, DAAN, 84, 'Koud uit de koelkast, met olijven.', 'Tapas', ['amandel', 'zilt'], { again: 1 }]] },
  { key: 'esempio-barbera', name: 'Barbera d’Alba', producer: 'Cantina Esempio', country: 'Italië', region: 'Piemonte', appellation: 'Barbera d’Alba', type: 'rood', age: 5, grapes: ['Barbera'], alcohol: 14, body: 'medium', tannin: 'laag', acidity: 'hoog', drink: [-3, 1], peak: [-2, 0], temp: '15-17 °C', food: ['Pizza', 'Vitello tonnato'], price: 18, bottles: 0, shop: 'Online besteld', at: [44.7, 8.035], text: 'Levendig en sappig, met kers en een frisse beet.', drunk: [[8, SOPHIE, 86, 'De laatste fles. Mag terugkomen.', 'Pizza', ['kers', 'pruim'], { again: 1 }], [85, DAAN, 87, 'Sappig en vrolijk.', 'Vitello tonnato', ['kers'], { again: 1 }]] },
];

const PRODUCERS = [
  ['Château Bel Exemple', 'bel exemple', 'Frankrijk', 'Bordeaux', 'Verzonnen familiedomein op kiezelgrond. Dit profiel laat zien wat de AI over een wijnhuis kan opzoeken.', '1855', 'Familie Exemple', 32, 'Oude stokken, handpluk en rijping op eikenhout.', ['Grand Vin', 'Le Second'], 45.264, -0.774],
  ['Domaine du Modèle', 'du modele', 'Frankrijk', 'Bourgogne', 'Verzonnen domein met kleine percelen in Gevrey-Chambertin en Meursault.', '1921', 'Familie Modèle', 9, 'Weinig ingrijpen, veel aandacht voor de wijngaard.', ['Les Vieilles Vignes', 'Clos de la Maquette'], 47.226, 4.968],
  ['Bodegas Ejemplo', 'ejemplo', 'Spanje', 'Rioja', 'Verzonnen bodega met een klassieke stijl: lang op hout, klaar om te drinken.', '1898', 'Familie Ejemplo', 60, 'Pas verkopen als de wijn op dronk is.', ['Reserva'], 42.57, -2.55],
];

const RACKS = [['Kelder', [['Rek A', ['A1', 'A2', 'A3']], ['Rek B', ['B1', 'B2', 'B3']]]], ['Wijnklimaatkast', [['Plank C', ['C1', 'C2']]]]];

const wineTitle = (w, year) => [w.producer, w.name, w.age === null ? null : year - w.age].filter(Boolean).join(' ');

/** Alle rijen van de demokelder: [tabel, rijen], in de volgorde waarin ze mogen worden ingevoegd. */
export function demoRows(now = new Date()) {
  const year = now.getFullYear();
  const at = (daysAgo) => new Date(now.getTime() - daysAgo * 86400e3).toISOString();
  const day = (daysAgo) => at(daysAgo).slice(0, 10);

  const users = [[SOPHIE, 'Sophie', 'admin'], [DAAN, 'Daan', 'member']].map(([id, name, role], i) => ({ id, name, role, disabled: 0, created_at: at(900 - i) }));
  // De bezoeker telt niet mee als huisgenoot (anders staat hij als lege proever in de inzichten), maar heeft wel een gesprek.
  users.push({ id: DEMO_USER.id, name: DEMO_USER.name, role: 'member', disabled: 1, created_at: at(0) });

  const locations = [], racks = [], slots = [], place = {};
  RACKS.forEach(([location, list], i) => {
    locations.push({ id: `demo-loc-${i}`, name: location, created_by: SOPHIE });
    list.forEach(([rack, names], j) => {
      racks.push({ id: `demo-rek-${i}-${j}`, location_id: `demo-loc-${i}`, name: rack });
      for (const name of names) { slots.push({ id: `demo-vak-${name}`, rack_id: `demo-rek-${i}-${j}`, name }); place[name] = `${location}, ${rack}`; }
    });
  });

  const wines = [], bottles = [], tastings = [], activity = [];
  DEMO_WINES.forEach((w, i) => {
    const id = `demo-${w.key}`;
    const bought = 60 + ((i * 53) % 640); // dagen geleden, verspreid over bijna twee jaar
    const [from, until] = w.drink.map((n) => year + n), [peakFrom, peakUntil] = w.peak.map((n) => year + n);
    wines.push({
      id, name: w.name, producer: w.producer, country: w.country, region: w.region, appellation: w.appellation, type: w.type,
      vintage: w.age === null ? null : year - w.age, grapes: JSON.stringify(w.grapes), alcohol: w.alcohol, volume_ml: w.volume || 750,
      sweetness: w.sweetness || 'droog', body: w.body, tannin: w.tannin, acidity: w.acidity, aging_wine: w.aging || 0,
      drink_from: from, drink_until: until, peak_from: peakFrom, peak_until: peakUntil,
      development: 'Wordt met de jaren zachter en ronder; het fruit maakt langzaam plaats voor rijpere tonen.',
      serving_temp: w.temp, decant_minutes: w.decant || 0, food_pairings: JSON.stringify(w.food), description: w.text,
      label_image_key: demoPhotoKey(i), estimated_price: w.price, estimated_price_min: Math.round(w.price * 0.85), estimated_price_max: Math.round(w.price * 1.2),
      favorite: w.favorite || 0, needs_check: w.check || 0, ai_confidence: w.confidence ?? 0.9 + (i % 9) / 100,
      window_source: 'ai', window_confidence: i % 3 ? 'hoog' : 'middel', window_at: at(bought),
      latitude: w.at[0], longitude: w.at[1], geo_label: `${w.appellation}, ${w.country}`, geo_precision: 'appellation',
      created_by: i % 2 ? DAAN : SOPHIE, created_at: at(bought), updated_at: at(bought),
    });
    const bottle = (n, extra) => ({
      id: `${id}-fles-${n}`, wine_id: id, status: 'in_cellar', size_ml: w.volume || 750, price: w.gift ? null : w.price, currency: 'EUR',
      gifted: w.gift ? 1 : 0, gifted_from: w.gift?.[0] || null, gift_occasion: w.gift?.[1] || null, gift_thanked: 0,
      purchase_date: day(bought), purchase_place: w.shop || null, added_by: i % 2 ? DAAN : SOPHIE, added_at: at(bought), ...extra,
    });
    for (let n = 1; n <= w.bottles; n++) bottles.push(bottle(n, { location: place[w.slot], slot_id: `demo-vak-${w.slot}` }));
    let last = null;
    (w.drunk || []).forEach(([days, who, rating, notes, dish, aromas, extra], n) => {
      if (!extra.same) {
        last = `${id}-op-${n}`;
        bottles.push(bottle(0, { id: last, status: 'consumed', removed_by: who, removed_at: day(days), removed_reason: 'consumed', removed_note: extra.occasion || null, purchase_date: day(Math.max(bought, days + 20)), added_at: at(Math.max(bought, days + 20)) }));
        activity.push({ id: `demo-act-${id}-${n}`, user_id: who, action: 'bottle.removed', entity: 'wine', entity_id: id, details: JSON.stringify({ name: w.name, reason: 'consumed' }), at: at(days) });
      }
      tastings.push({
        id: `${id}-notitie-${n}`, wine_id: id, bottle_id: last, user_id: who, tasted_at: day(days), rating, nose: aromas.join(', '), notes,
        paired_with: dish, occasion: extra.occasion || null, would_buy_again: extra.again, created_at: at(days),
        details: JSON.stringify({ nose_aromas: aromas, acidity_level: w.acidity, body_level: w.body, ...(w.tannin === 'n.v.t.' ? {} : { tannin_level: w.tannin }) }),
      });
    });
    activity.push({ id: `demo-act-${id}`, user_id: i % 2 ? DAAN : SOPHIE, action: 'wine.created', entity: 'wine', entity_id: id, details: JSON.stringify({ name: w.name }), at: at(bought) });
  });
  // Eén fles weggegeven, zodat de historie ook een andere reden laat zien.
  bottles.push({ ...bottles.find((b) => b.wine_id === 'demo-ejemplo'), id: 'demo-weggegeven', status: 'gifted_away', slot_id: null, location: null, removed_by: SOPHIE, removed_at: day(100), removed_reason: 'gifted_away', removed_note: 'Cadeau voor de buren' });

  const stock = bottles.filter((b) => b.status === 'in_cellar').length;
  const title = (key) => wineTitle(DEMO_WINES.find((w) => w.key === key), year);
  const queued = { name: 'Vin de Démonstration', producer: 'Domaine de l’Aperçu', vintage: year - 3, type: 'rood', country: 'Frankrijk', region: 'Languedoc', appellation: 'Pic Saint-Loup', grapes: ['Syrah', 'Grenache'], alcohol: 13.5, volume_ml: 750, sweetness: 'droog', body: 'vol', drink_from: year - 1, drink_until: year + 4, peak_from: year, peak_until: year + 2, food_pairings: ['Stoofvlees'], description: 'Kruidige rode wijn met braam en tijm.', estimated_price: 14 };

  return [
    ['users', users],
    ['cellar_locations', locations],
    ['racks', racks],
    ['slots', slots],
    ['wines', wines],
    ['bottles', bottles],
    ['tasting_notes', tastings],
    ['producers', PRODUCERS.map(([name, key, country, region, description, founded, owner, hectares, philosophy, signature, latitude, longitude], i) => ({ id: `demo-huis-${i}`, name, name_key: key, country, region, description, founded, owner, hectares, philosophy, signature_wines: JSON.stringify(signature), latitude, longitude, confidence: 0.9, updated_at: at(20) }))],
    ['wishlist', [
      { id: 'demo-wens-1', name: 'Brunello di Montalcino', producer: 'Tenuta Campione', vintage: year - 7, type: 'rood', note: 'Geproefd op de wijnbeurs, heel mooi.', max_price: 45, created_by: SOPHIE, created_at: at(18) },
      { id: 'demo-wens-2', name: 'Crémant de Loire', producer: 'Domaine de la Démo', type: 'mousserend', note: 'Voor doordeweekse feestjes.', max_price: 16, created_by: DAAN, created_at: at(33) },
    ]],
    ['stock_targets', [
      { id: 'demo-doel-1', label: 'Bubbels voor onverwacht bezoek', type: 'mousserend', min_bottles: 6, budget: 80, created_by: SOPHIE, created_at: at(90) },
      { id: 'demo-doel-2', label: 'Doordeweeks rood tot € 20', type: 'rood', max_price: 20, min_bottles: 12, budget: 60, created_by: DAAN, created_at: at(90) },
    ]],
    ['inventory_sessions', [{ id: 'demo-telling', started_by: DAAN, started_at: at(110), finished_at: at(110), expected: stock, seen: stock, missing: '[]' }]],
    ['intake_queue', [{ id: 'demo-wachtrij', status: 'recognized', label_image_key: demoPhotoKey(DEMO_WINES.length), wine: JSON.stringify(queued), bottle: JSON.stringify({ quantity: 2, price: 13.5 }), confidence: 0.88, batch_label: 'Doos van de wijnhandel', created_by: SOPHIE, created_at: at(2), updated_at: at(2) }]],
    ['notifications', [
      { id: 'demo-melding-1', kind: 'weekly', title: 'Tip voor het weekend', body: `Open de ${title('ejemplo')}: nu op dronk en lekker bij stoofvlees.`, link: '#/wijn/demo-ejemplo', created_at: at(3) },
      { id: 'demo-melding-2', kind: 'window', title: 'Snel drinken', body: `${title('sample-creek')} is over het hoogtepunt heen.`, link: '#/wijn/demo-sample-creek', created_at: at(9), read_at: at(8) },
    ]],
    ['chat_messages', [
      { id: 'demo-chat-1', user_id: DEMO_USER.id, role: 'user', content: 'Wat past er bij lamsrack met rozemarijn?', created_at: at(0.02) },
      { id: 'demo-chat-2', user_id: DEMO_USER.id, role: 'assistant', content: `Dan zou ik de **${title('bel-exemple')}** openen. Hij is nu op zijn best, en de stevige tannine past goed bij lam.\n- Schenk hem een uur voor het eten in een karaf\n- Serveer op 17 à 18 °C\n- Er liggen nog 6 flessen in Rek A\n\nLiever iets soepelers? Dan is de **${title('ejemplo')}** een goede tweede keus.`, actions: JSON.stringify([{ tool: 'zoek_kelder', result: '2 wijn(en) gevonden' }]), created_at: at(0.019) },
    ]],
    ['activity', activity],
  ];
}

// Etiket van het item in de beoordelingswachtrij (staat niet in de kelder).
export const DEMO_QUEUE_LABEL = { name: 'Vin de Démonstration', producer: 'Domaine de l’Aperçu', appellation: 'Pic Saint-Loup', type: 'rood', age: 3 };
