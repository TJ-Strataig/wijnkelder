# 🍷 Wijnkelder — de gezamenlijke wijncollectie van Angela & Tije

Een responsive webapp (installeerbaar op telefoon en tablet) voor het bijhouden van de wijnkelder van het huishouden.
Inloggen gaat met **passkeys** (Face ID / Touch ID / Windows Hello), leden worden alleen door de beheerder toegevoegd, en
alle leden van hetzelfde huishouden zien en beheren dezelfde collectie.

**Verder werken aan de code, met Claude Code, Codex of zelf?** Lees eerst [AGENTS.md](AGENTS.md) (werkwijze, architectuur, database, uitrol) en [docs/besluiten.md](docs/besluiten.md) (keuzes en open punten).

## Wat kan de app?

**Collectie**
- **Starten**: de app start altijd uit de lokale opslag en wacht niet op het netwerk; alleen de gegevens komen van de server. Een nieuwe versie wordt op de achtergrond opgehaald. Elk bestand wordt daarbij gecontroleerd met een SHA-256 uit de publicatie, zodat oude en nieuwe bestanden nooit gemengd raken.
- **Nieuwe versie**: een geopende app kijkt bij het terugkeren (en elk uur) of er een nieuwe versie is en toont dan een balk met de knop *Vernieuwen*. Hij vernieuwt nooit vanzelf, zodat je niets kwijtraakt wat je aan het invullen bent.
- **Nu opdrinken**: bovenaan de kelder staan drie flessen die voorgaan, met de reden (drinkvenster eindigt dit jaar, net voorbij, nu op z'n best) en een knop *Openen*. *Andere flessen* toont de volgende drie. De keuze rekent met voorraad en drinkvensters, zonder AI; te jonge wijnen en wijnen zonder venster doen niet mee.
- **Rondleiding** (*Meer → Rondleiding*, `#/rondleiding`): loopt in tien stappen langs de echte schermen en licht per stap een onderdeel uit. Start vanzelf na het registreren met een uitnodiging, één keer en alleen op dat apparaat; in een lege kelder staat er ook een knop. Wijzigt niets, gebruikt geen AI en is altijd over te slaan (*Overslaan* of *Esc*). De stappen staan in `web/js/tour.js`.
- **Drinkplan** (*Sommelier → Drinkplan*, `#/drinkplan`): verdeelt de flessen die eerst op moeten over 3, 6 of 12 maanden, in een tempo dat je zelf kiest (standaard jullie gemiddelde van de laatste drie hele maanden). Je ziet hoeveel flessen in dit tempo blijven liggen en welk tempo wel genoeg is. Het plan komt steeds uit de actuele voorraad, bevat nooit meer flessen dan er liggen en gebruikt geen AI.
- **Navigatie**: het menu heeft op elk scherm vijf onderdelen: Kelder, Toevoegen, Sommelier, Historie en Meer. Inzichten, Voorraad, Rekken, Wijnoverzicht, Wijnnieuws, Rondleiding en Instellingen staan onder **Meer**. Toevoegen gaat via **Kelder → Wijn toevoegen**, met bulk-invoer en de beoordelingswachtrij onder **Toevoegen → Bulk**. **Voorraad** bevat ook **Herkomst** en **Wijnhuizen**; **Sommelier** bevat **Chat**, **Vanavond** en **Verlanglijst**. Statistieken staan onder **Inzichten → Statistieken**; huishoudbeheer onder **Instellingen → Beheer** (alleen voor beheerders). Oude links blijven naar de juiste onderdelen verwijzen.
- **Galerij, licht en donker**: de app heeft één ontwerp, *Galerij*, met de flesfoto's voorop, in de kelder een **tijdlijn** met alle drinkvensters op één jaaras en op de telefoon een onderbalk. Met de knop bovenaan wissel je tussen licht en donker; zonder keuze volgt de app de instelling van je apparaat.
- **AI-sommelier**: onder *Instellingen → AI-sommelier* kiest de beheerder Anthropic en een Claude-model (Sonnet 5.6 of Opus 5.6), voert de API-sleutel in (versleuteld opgeslagen) en test de verbinding met één klik. Die modelkeuze geldt alleen voor de hoofdbeheerder; alle andere gebruikers werken met Sonnet 5.6 en kunnen bij de AI-check ook Opus 5.6 kiezen, met effort laag of gemiddeld.
- **Bulk toevoegen**: fotografeer wijn na wijn: per wijn de voorkant en eventueel de achterkant, dan *Fles toevoegen*. Elke wijn houdt zo zijn eigen voor- en achterkant. Gedeelde aankoopgegevens (datum, winkel, kelderlocatie) vul je één keer in. De AI herkent de etiketten terwijl je verdergaat. Je kiest een werkwijze (de laatste keuze wordt onthouden):
  - **Snel: meteen in de kelder** (standaard): na de herkenning geef je per wijn alleen het **aantal flessen** aan (− / +) en tik je op *Toevoegen*, of op *Alle … herkende toevoegen*. De wijn komt direct in de kelder met het label **🔍 Te controleren**. Staat precies dezelfde wijn al in de kelder, dan worden de flessen daar bijgeboekt en krijgt die wijn ook het label. Bij een onzekere herkenning zie je een waarschuwing; met *Nu alles controleren* open je alsnog het volledige formulier. Lukt de herkenning niet, dan komt er niets in de kelder.
  - **Per fles controleren**: je controleert alle gegevens, met aantal en prijs per fles, en keurt **elke fles apart goed** voordat hij in de kelder komt.
  - **Later beoordelen**: alles gaat naar de beoordelingswachtrij (*Toevoegen → Bulk → Beoordelen*).
- **Veel foto's tegelijk** (bulk): kies bij *Veel foto's tegelijk* in één keer alle foto's uit je fotobibliotheek (of sleep ze erin op de desktop), maximaal 120 per keer. Ze worden in de gekozen volgorde gekoppeld als voorkant, achterkant, voorkant, achterkant…; met *Alleen voorkanten* is elke foto een aparte fles. Je ziet per fles welke foto's bij elkaar horen en kunt corrigeren: *⇄ Wissel* (voor en achter omdraaien), *Geen achterkant* (de volgende foto begint een nieuwe fles; de rest schuift door), *Koppel aan volgende* en *✕*. Daarna voegt *＋ n flessen toevoegen* ze in één keer toe aan de lijst hieronder, met de gekozen werkwijze. De herkenning loopt met drie tegelijk; het maximum blijft 60 herkenningen per uur per persoon.
- **Excel-import** (*Toevoegen → Excel-import*): kies een Excel-bestand (.xlsx of .xlsm) of CSV met je bestaande kelderlijst. De app leest het bestand in de browser (zonder externe bibliotheek; een oud .xls-bestand sla je eerst op als .xlsx), raadt de regel met kolomnamen (aan te passen) en kiest bij meerdere werkbladen het eerste (ook aan te passen). De kolomnamen mogen anders heten en wijnhuis en naam mogen in één cel staan: de AI herkent per regel de wijn (wijnhuis, naam, jaargang, type, herkomst, druiven, drinkvenster) en neemt aantal, prijs, aankoopdatum, winkel en plek over. **Aantal, prijs en jaargang komen alleen uit het bestand**: staat een getal niet letterlijk in die regel, dan gooit de server het weg. Tussenkopjes en totaalregels worden overgeslagen. Herkennen kost één AI-actie per 25 regels (maximaal 1000 regels per keer). Daarna controleer je alles in een tabel (aan/uit per regel, wijnhuis, naam, jaargang, type, aantal en prijs aanpassen) en importeer je; elke wijn krijgt het label 🔍 *Te controleren*, en staat dezelfde wijn al in de kelder dan worden de flessen daar bijgeboekt. Werkt in elke wijnkelder (ook eigen wijnkelders).
- **Foto's koppelen** (*Toevoegen → Excel-import → 2. Foto's koppelen*, niet verplicht): maak foto's van flessen of kies ze uit je bibliotheek (eventueel voor- en achterkant om en om). Per foto leest de AI het etiket en kiest uit de wijnen in de kelder **zonder foto** (te controleren eerst, maximaal 400) de wijn die erbij hoort; bij twijfel of een andere jaargang kiest hij niets. Jij bevestigt per foto (of met *Alle zekere koppelingen opslaan* voor voorstellen vanaf 80% zekerheid) en kunt een andere wijn kiezen. Pas dan wordt de foto opgeslagen bij de wijn (`POST /api/wines/:id/photos`). Elke foto is één AI-actie.
- **Te controleren**: in **Kelder** staat vooraan de knop *🔍 Te controleren (n)*; die toont alleen de snel toegevoegde wijnen die nog nagekeken moeten worden. Op de wijnpagina pas je de gegevens aan (*Gegevens aanpassen*, bijv. de prijs per fles) en tik je op **Gecontroleerd**; dat staat in het activiteitenlog. Werkt na databasemigratie `0012` (zie *Migratievolgorde en Actions*); daarvoor geeft snelle invoer een duidelijke melding en werkt de rest gewoon.
- **Wijnoverzicht** (`#/overzicht`, via *Kelder → 📋 Overzicht* of *Meer*): alle wijnen in één tabel, bedoeld voor een groot scherm (op mobiel scrolt de tabel opzij). Zoeken, filteren op type, *ook wijnen zonder flessen*, *alleen te controleren*, en sorteren door op een kolomkop te klikken. Met **✎** bewerk je een rij direct (naam, jaargang, wijnhuis, type, streek, land, druiven, drinkvenster; *Enter* slaat op, *Esc* annuleert). Vink wijnen aan voor de actiebalk: **🗑 Verwijderen** (wijnen met historie blijven staan; die verwijder je per fles zodat de historie bewaard blijft) of **🤖 AI-check** met een **model en effort naar keuze** (maximaal 50 wijnen per keer, drie tegelijk). Per wijn zie je het voorstel van de AI (veld · nu · voorstel); vink uit wat je niet wilt en kies *Opslaan*, of *Alle voorstellen opslaan*.
- **Selecteren in de Kelder**: met **☑ Selecteren** (naast *Filters*) worden de wijntegels aanvinkbaar (tik/klik, of *Spatie*/*Enter*). *Alle zichtbare wijnen selecteren* volgt de actieve zoekterm en filters. Dezelfde actiebalk als in het Wijnoverzicht verschijnt: **🗑 Verwijderen** of **🤖 AI-check** met model en effort, met per wijn een voorstel. De balk blijft bij scrollen onder de bovenbalk staan; *Klaar* zet de selectiemodus uit.
- **Inhoud van flessen**: aan te passen bij de wijn (*✎ Bewerken → Inhoud per fles*) of per fles (✎ in de tabel *Flessen*). Wijzig je hem bij de wijn, dan gaan de flessen in de kelder met de oude maat mee; flessen met een eigen maat en de historie blijven staan. Hebben na een aanpassing per fles alle flessen in de kelder dezelfde maat, dan krijgt de wijn die ook.
- **AI-check van één wijn**: op de wijnpagina (ook mobiel) laat **🤖 AI-check** de AI alle gegevens opnieuw controleren: wijnhuis, herkomst, appellatie, druiven, alcohol, stijl, drinkvenster en hoogtepunt, ontwikkeling, serveeradvies, *lekker bij*, beschrijving en smaakprofiel. Je kiest het model en de effort in de dialoog (standaard die uit Instellingen) en of de etiketfoto's meegaan. Het drinkvenster volgt uit de wijn zelf (jaargang, druif, herkomst en kwaliteit), niet uit het lopende jaar; een venster dat al voorbij is, blijft dus voorbij. Er verandert niets tot je de aangevinkte wijzigingen opslaat; prijs, notities, flessen en foto's blijven buiten de check (de prijsindicatie heeft een eigen knop). Elke check telt mee voor het maximum van 60 AI-verzoeken per uur per persoon en staat in het activiteitenlog.
- **AI-zekerheid per wijn**: hoe zeker de AI is dat het de juiste wijn is. Wordt bewaard bij toevoegen via AI-herkenning (los, bulk, wachtrij, sommelier-chat) en bijgewerkt na elke AI-check (ook als je het voorstel niet overneemt; *Gewijzigd* blijft dan staan). Kelder-tegels tonen een badge *🤖 72%* (groen ≥ 90%, neutraal 70-89%, oranje 50-69%, rood < 50%). Filteren kan in *Kelder → Filters* en in het Wijnoverzicht (onder 50/70/90%, 70% of 90% en hoger, zonder AI-zekerheid); sorteren via *AI-zekerheid laag → hoog* of de kolom *AI*. Handmatig bewerken verandert het percentage niet. Wijnen van vóór deze versie hebben nog geen percentage; een AI-check vult het aan. Werkt na databasemigratie `0013`; daarvoor werkt alles behalve het bewaren en tonen van de zekerheid.
- **Bron van het drinkvenster**: de wijnpagina en het Wijnoverzicht tonen waar de jaren vandaan komen (AI, zelf ingevuld, wijnhuis of onbekend), hoe zeker de AI ervan is (laag, middel, hoog) en sinds wanneer. De server bepaalt de bron zelf: wijken de opgeslagen jaren af van het AI-voorstel, dan heet het *zelf ingevuld*. Met **✓ Klopt** bevestig je een venster; jaren die je zelf invult, tellen meteen als bevestigd. De AI-check vinkt andere jaren daarna niet meer vooraf aan, ook niet bij *Alle voorstellen opslaan*, en Claude via de koppeling moet eerst om toestemming vragen. Bestaande vensters blijven *onbekend* tot iemand ze bevestigt of wijzigt. Werkt na databasemigratie `0017`; daarvoor werkt alles behalve de bron en de knop.
- **Effort** (hoe grondig het model nadenkt: laag, gemiddeld, hoog, extra hoog, maximaal): kies je per model onder *Instellingen → AI-sommelier* (alleen de hoofdbeheerder, voor diens eigen AI-functies met dat model) en per keer bij de AI-check. Andere gebruikers kunnen bij Opus 5.6 niet hoger dan gemiddeld; de server weigert een hogere keuze. Hoger is grondiger maar trager en duurder. Zonder keuze geldt de standaard van het model (gemiddeld).
- **Later beoordelen**: zet het vinkje aan en de foto's + herkenning gaan naar een **beoordelingswachtrij op de server**. Maak onderweg of in de winkel de foto's op je telefoon, en loop ze later op de desktop rustig door (bewaren, goedkeuren, overslaan). Alle huishoudleden zien dezelfde wachtrij, gegroepeerd per partij.
- **Voor- en achterkant**: overal waar je een wijn via een foto toevoegt (Eén wijn, Bij vrienden, Bulk, de beoordelingswachtrij en de Sommelier-chat) maak je een foto van de voorkant en optioneel van de achterkant. De AI leest beide; druiven, alcohol, inhoud en bottelaar staan vaak alleen achterop. Beide foto's worden bij de wijn bewaard en op de wijnpagina getoond, en gaan mee naar Wijnnotities.
- Wijnen toevoegen **via foto's van het etiket** (AI herkent producent, naam, jaargang, land, streek, appellatie, druiven, alcohol, stijl, drinkvenster, ontwikkeling, gerechten, beschrijving en een prijsindicatie) of **handmatig**, met een knop om ontbrekende gegevens door AI te laten aanvullen.
- Na fotoherkenning kun je de wijngegevens corrigeren en de AI opnieuw laten herkennen met die correcties als leidraad; de handmatig bevestigde velden blijven behouden.
- **Direct naar de historie**: bij het toevoegen kies je *in de kelder leggen* of *al gedronken / meteen weggegeven*. Handig voor een fles in een restaurant of een cadeau dat meteen opengaat: met datum, waar gedronken, gelegenheid en opmerking. Werkt op de Toevoegen-pagina, bij bulk-goedkeuring, in de wachtrij en bij *Flessen toevoegen* op een bestaande wijn.
- **Bij vrienden gedronken**: kies in **Kelder** de snelle actie *Bij vrienden gedronken* (of **Toevoegen → Bij vrienden**), maak een foto van de voorkant (en eventueel de achterkant) en controleer de herkenning. De fles wordt zonder aankoop- of keldervoorraad direct met plaats, gelegenheid en notitie aan de historie toegevoegd.
- In de **Sommelier-chat** kies je **Wijn toevoegen via foto** en maak je een foto van de voorkant en eventueel de achterkant. De herkende wijn en foto's worden als concept klaargezet in **Toevoegen → Beoordelen**; controleer de gegevens en keur hem goed voordat flessen in de kelder komen. Een gewone etiketfoto (met *＋ Achterkant* kun je er een tweede foto bij doen) blijft herkenning zonder automatische toevoeging. Een herkende wijn kun je ook in een volgend tekstbericht aan de kelder toevoegen of als al gedronken in de historie zetten.
- **Meerdere flessen** per wijn, elk met eigen prijs, aankoopdatum, winkel, inhoud (halve fles t/m dubbele magnum) en **locatie in de kelder** (rek/plank).
- Per fles vastleggen of het een **gekregen fles** is (en van wie). Voor gekregen flessen haalt de app met één klik een **prijsindicatie** op (webzoekresultaten + AI, met bronvermelding en zekerheid).
- **Bewaarwijn**-markering, drinkvenster (drinken van–tot), **hoogtepunt** (op z'n best van–tot), hoe de wijn zich ontwikkelt, serveertemperatuur en decanteertijd — met een visuele tijdlijn en statussen als *Nu op z'n best*, *Te jong*, *Snel drinken*, *Over hoogtepunt*. Overal in de app, in de Sommelier-chat, de statistieken, de meldingen en de Claude-koppeling geldt dezelfde regel, in deze volgorde: venster voorbij = *over hoogtepunt*; venster nog niet begonnen = *te jong*; venster sluit dit of volgend jaar = *snel drinken*; dit jaar binnen het ingevulde hoogtepunt = *nu op z'n best*; anders *kan nu gedronken worden*.
- **Duplicaatbewaking**: voer je een fles in die al in de collectie staat (zelfde wijnhuis, naam, jaargang, type, druiven en inhoud — hoofdletters en accenten tellen niet), dan waarschuwt de app direct tijdens het invullen én blokkeert de server een dubbel record. Je kiest dan: *flessen bijboeken* op de bestaande wijn (meestal), of *toch apart toevoegen* als het echt een andere wijn is. Werkt overal: Toevoegen, bulk en de beoordelingswachtrij. Een andere jaargang of een magnum telt als andere wijn; daarvoor krijg je een zachte hint.
- **Delen met iemand zonder account**: op de wijnpagina maakt **↗ Delen** een openbare, alleen-lezen link naar die ene wijn, om te versturen via het deelmenu, WhatsApp of als gekopieerde link. De pagina toont de etiketfoto's, wijngegevens, het drinkvenster en, als je dat aan laat staan, de proefnotities met naam en score. Prijzen, voorraad, plek, aankoopgegevens, gevers en de eigen notitie bij de wijn staan er nooit op. Een wijn is pas te zien nadat iemand de link aanzet; elk lid kan de link uitzetten en dan werkt hij meteen niet meer (opnieuw aanzetten geeft een nieuwe link). Werkt ook in eigen wijnkelders, na databasemigratie `0018`; daarvoor geeft de knop een melding en werkt de rest gewoon.
- **Demo-omgeving** (*Instellingen → Beheer → Demo-omgeving*, alleen de hoofdbeheerder): zet voor 1 tot en met 90 dagen een openbare demo open op `#/demo`, met een pincode van 4 cijfers. Bezoekers zien alle onderdelen van de app met een verzonnen kelder, maar kunnen niets toevoegen, wijzigen of verwijderen; de server weigert elke wijziging. AI-antwoorden zijn vaste voorbeelden (geen AI-kosten) en foto's van bezoekers worden niet gelezen of bewaard. Na drie foute pincodes, over alle bezoekers samen, gaat de hele demo dicht, ook voor wie al binnen is; je krijgt dan een melding onder 🔔 en opent hem opnieuw met een andere pincode. Een juiste pincode zet de teller terug op nul. De demo heeft een eigen database (Durable Object), los van alle echte wijnkelders, en heeft geen databasemigratie nodig.
- Favorieten, eigen notities.

### Ontwerp, routes en mobiele werking

De app heeft één ontwerp, Galerij (foto's voorop), in licht en donker; de class `design-gallery` staat vast op `<body>` in `web/index.html`; locaties krijgen minder nadruk en op de wijnpagina is *Fles openen* de eerste knop (op de telefoon staat hij vast in het menu, zodat hij altijd in beeld is). De kleuren (bordeaux en goud) komen uit het app-logo in `web/icons/`; in de kop en op het inlogscherm staat het logo zonder vlak (`logo-goud.svg` op donker, `logo-bordeaux.svg` op licht). Alle schermen hebben een donkere kop met tabbladen en doorlopende secties in plaats van losse kaarten; *Gedronken* en *Proefnotities* tonen per regel de flesfoto (`web/js/thumb.js`) en de score. Het menu heeft op elk scherm dezelfde vijf onderdelen: Kelder, Toevoegen, Sommelier, Historie en Meer (`NAV` in `web/js/app.js`). De overige schermen, zoals Herkomst, Wijnhuizen en Rekken & vakken, bereik je via **Meer**. Oude routes zoals `#/spijs` en `#/statistieken` verwijzen door naar Vanavond en Inzichten.

De belangrijkste routes zijn `#/kelder`, `#/toevoegen`, `#/bulk`, `#/wijn/:id`, `#/vanavond`, `#/sommelier`, `#/nieuws`, `#/rekken`, `#/herkomst`, `#/wijnhuizen`, `#/historie`, `#/inzichten`, `#/voorraad` en `#/instellingen`. De kelder biedt daarnaast een lijstweergave die op kleine schermen prettig scrollt.

**Zoeken & filteren** op naam, producent, land, streek, type (rood / wit / rosé / mousserend / port / dessert / versterkt / oranje), jaargang (van–tot), druivenras, bewaarwijn, drinkvenster-status, gekregen, favoriet, locatie, prijs — en sorteren op laatst gewijzigd, **datum van toevoegen** (nieuwste of oudste eerst), naam, producent, jaargang, beoordeling, aantal, "drinken vóór", prijs of AI-zekerheid. Het Wijnoverzicht heeft daarvoor de kolom *Toegevoegd*. De datum van toevoegen is wanneer de wijn in de app is aangemaakt; flessen die je later bij een bestaande wijn toevoegt veranderen die datum niet.

**Flessen openen & historie**
- Een fles "openen" verplaatst hem naar de **historie** met reden (gedronken, weggegeven, verkocht, kurk/beschadigd, anders), datum, wie en opmerking. Terugzetten kan altijd. Bij een gedronken fles staan in de historie de proefnotities uit Wijnnotities (tik om de hele notitie te zien); zonder notitie staat er een link om er een te maken.
- Historie is doorzoekbaar en filterbaar per reden en jaar; daarnaast een **activiteitenlogboek** (wie voegde wat toe, wie opende wat).

**Proefnotities** maak je sinds december 2026 in de aparte app **Wijnnotities** (https://wijnproefnotities.app), niet meer in de wijnkelder. Zie *Koppeling met Wijnnotities* hieronder. Notities die je in Wijnnotities bij een wijn uit de kelder maakt, komen automatisch ook in de wijnkelder: in de historie bij de gedronken fles, op de wijnpagina, onder Historie → Proefnotities, in het smaakprofiel (Inzichten), bij de Sommelier en de Claude-connector. Bij een gewijzigde proefdatum zoekt de wijnkelder opnieuw de best passende gedronken fles. Zonder passende fles blijft de notitie los staan. Bestaande proefnotities uit de wijnkelder blijven leesbaar en tellen ook mee.

**Vanavond: spijs & wijn**
- Eén gedeeld formulier voor gerecht en stemming, met directe keldermatches en persoonlijk avondadvies. De eerdere link `#/spijs` opent nu `#/vanavond`.
- Kies een gerecht (28 categorieën: van biefstuk en oesters tot rijsttafel, stamppot, geitenkaas en chocoladedessert) → passende wijnen **uit de eigen kelder** met match-percentage.
- Andersom: kies een wijn → welke gerechten passen.
- **AI-sommelier**: typ wat je gaat eten en krijg de beste 5 flessen uit de kelder met uitleg en serveertip, rekening houdend met drinkvensters. Op de wijnpagina kan de AI ook gerechten voorstellen.
- **Zuren, tannine en eigen scores**: de vaste matches en het AI-advies wegen de structuur van de wijn mee (tannine bij rood vlees, niet bij vis; hoge zuren bij tomaat en citroen). Past een wijn, dan bepalen jullie eigen proefscores de volgorde.
- **Etentje** (*Vanavond → Etentje*): vul het aantal personen, de gelegenheid en de gangen in (hooguit zes) en de sommelier kiest per gang een wijn uit de kelder, met oog voor de opbouw. De app rekent één glas van 125 ml per persoon per gang (zes glazen per fles) en waarschuwt als er te weinig flessen liggen. Past er niets, dan staat dat erbij. Er wordt niets afgeboekt of opgeslagen.
- **Avondadvies**: het gerecht en de stemming worden samen gebruikt voor drie flessen: een veilige keuze, een verrassing en iets dat nu open moet. Ook beschikbaar zonder gerecht. AI wordt alleen op verzoek aangeroepen; vaste spijs-wijnmatches niet.
- **In de winkel** (*Sommelier → In de winkel*, `#/winkel`): maak in de winkel of supermarkt een foto van de voor- en achterkant van een fles, eventueel met de prijs en een vraag. De AI vertelt wat het is, wat je mag verwachten, de kwaliteit (1-10), prijs/kwaliteit en geeft een koopadvies. Daaronder staat wat jullie eigen kelder en proefnotities zeggen (dezelfde wijn, vergelijkbare wijnen, eigen scores en betaalde prijzen); dat komt uit de database, niet van de AI. De foto's worden niet bewaard, tenzij je op *Gekocht → toevoegen* drukt (dan gaan ze met de gegevens naar de beoordelingswachtrij). *Op de verlanglijst* zet de wijn met de winkelprijs op de verlanglijst. De laatste 8 scans blijven op het eigen toestel bewaard.
- Het tabblad **Wat eten we bij deze wijn?** en de **Restaurant**-wijnkaart staan op dezelfde pagina. Invoer en resultaten blijven behouden bij wisselen tussen deze tabbladen.

Selecties, avondplanning en blindproeven zijn in december 2026 uit de app gehaald. Hun tabellen (`selections`, `selection_wines`, `evenings`, `blind_tastings`, `blind_tasting_wines`, `blind_tasting_entries`) en de gegevens daarin staan nog in D1; de volledige JSON-export via `/api/export.json` neemt ze nog mee.

**Rekken & vakken**
- Onder **Meer → Rekken & vakken** beheer je rekken en vakken en zie je de bezetting. Bij het toevoegen (los, bulk, wachtrij) en bewerken van een fles kies je de locatie uit een keuzelijst van wat je daar hebt opgebouwd: een vak, of het hele rek of de hele locatie als daar niets onder zit. Flessen van dezelfde wijn mogen op verschillende plekken liggen; bij het bewerken kun je de andere flessen in één keer meenemen. Een oude vrije tekst blijft staan tot je iets anders kiest, *Geen locatie* mag, en zolang er niets is opgebouwd blijft het een tekstveld.

**Herkomst & wijnhuizen**
- **Topografische kaart** (OpenTopoMap, omschakelbaar naar stratenkaart) met een speld per wijn, gekleurd op type en met het aantal flessen. Spelden dicht bij elkaar worden gegroepeerd; tik om in te zoomen. Tik op een speld voor de wijnen op die plek en het wijnhuis. De app stuurt nergens een Referer mee, behalve bij het ophalen van kaarttegels: OpenStreetMap weigert tegels zonder Referer ([tegelbeleid](https://operations.osmfoundation.org/policies/tiles/)). Daarvoor gaat alleen het adres van de site mee (`strict-origin`), geen pagina of route. Op een telefoon vind je de kaart onder **Voorraad → Herkomst** (schuif de onderbalk naar links voor *Voorraad*).
- Locaties worden automatisch opgezocht zodra je de kaart opent (via OpenStreetMap/Nominatim, één verzoek per seconde, binnen het land van de wijn): eerst het wijnhuis zelf, anders appellatie, streek of land — de nauwkeurigheid staat erbij. Toevoegingen als *AOC/DOC/IGP*, *1er Cru* of tekst tussen haakjes worden weggelaten bij het zoeken. Een wijn die niet te vinden is, staat onder de kaart als *niet gevonden* en houdt de rest niet op; pas je producent, appellatie, streek of land aan, dan wordt de locatie opnieuw opgezocht. Weigert de kaartdienst tijdelijk, dan stopt het zoeken met een melding en kun je later op *Locaties bepalen* klikken.
- **Wijnhuizen** (in het menu): alle producenten uit de kelder, met een door de AI geschreven profiel (geschiedenis, ligging, eigenaar, wijnmaker, hectares, filosofie, bekendste wijnen, website) en ruimte voor eigen notities. Ook zichtbaar op de wijnpagina en op de kaart.
- **Dubbele schrijfwijzen samenvoegen**: de app controleert of hetzelfde wijnhuis onder verschillende namen in de kelder staat ("Muga" / "Bodegas Muga" / "Ch. Margaux" / "Château Margaux", typefouten, afkortingen, rechtsvormen) en toont bovenaan Wijnhuizen per groep een voorstel: kies de juiste naam en voeg samen (wijnen, verlanglijst en AI-profiel gaan mee), of markeer ze als verschillende huizen. Bij het toevoegen van een wijn krijg je direct de bestaande naam voorgesteld; bij een zekere match (alleen andere spelling) wordt die automatisch overgenomen — ook bij bulk, wachtrij en Sommelier-chat. Handmatig samenvoegen kan via het paneel van een wijnhuis. Elke zondag verschijnt onder 🔔 een melding als er nieuwe dubbele schrijfwijzen zijn.

**De Sommelier (chat-agent)** — tabblad 🍷 in de onderbalk. Praat in gewone taal, stuur een foto of spreek je vraag in. De Sommelier heeft gereedschappen en handelt zelf: kelder doorzoeken, etiket herkennen (→ beoordelingswachtrij, pas in de kelder na jouw bevestiging), wijnkaart lezen, drie flessen voor vanavond kiezen, verlanglijst, drinkvensters. **Wijzigen doet hij nooit zelf**: flessen toevoegen, een fles afboeken naar de historie en iets op de verlanglijst zetten verschijnen als voorstel met precies wat er verandert; pas de knop *Bevestigen* voert het uit, één keer en binnen 24 uur. Een proefnotitie verwijst hij naar Wijnnotities. Ingesproken tekst komt eerst in het invoerveld; je verstuurt hem zelf. Zoeken kan op naam, type, land, streek, druif, jaargang, prijs en drinkstatus; hij krijgt altijd het echte aantal treffers, ook als hij er maar een deel van bekijkt (standaard 40, maximaal 150). Onder elk antwoord staat wat hij deed. **Wijn van buiten de kelder**: vraag om een wijn om te kopen, of om iets anders dan er ligt; ook als de kelder niets passends heeft, zoekt de Sommelier verder. Hij zoekt eerst bij Hein Post, Barrel en Henri Bloem en pas als daar niets goed past bij andere Nederlandse webwinkels. Onder het antwoord staan hoogstens drie wijnen per zoekopdracht met winkel, prijs, voorraad en een link. De server laat alleen wijnen door waarvan de productpagina tijdens het zoeken echt is geopend, en toont prijs, jaargang en voorraad alleen als die letterlijk op die pagina staan; niet-leverbare wijnen vallen af. Bestellen doe je zelf bij de winkel. De winkels staan in `api/src/shop.js`. Zoeken kan een paar minuten duren, telt per ronde als één AI-actie (dus twee als er verder gezocht wordt) en kost bij Anthropic $ 10 per 1000 zoekopdrachten plus het gewone tarief voor de gelezen pagina's. Web search en web fetch moeten aanstaan in de Claude Console (*Settings → Capabilities*). **Hij praat uitsluitend over wijn**: drie lagen bewaking (onderwerpcontrole vóór elk antwoord, strikte instructie, gereedschappen die alleen wijngegevens kunnen) weren andere onderwerpen, andere dranken en pogingen om zijn instructies te omzeilen; geweigerde vragen staan in het activiteitenlog.

**Slimme functies**
- **Vanavond** — combineert spijs-wijnmatches en avondadvies op één pagina, rekening houdend met dag, seizoen, wat je recent dronk, jullie scores en drinkvensters.
- **Restaurant-modus** — fotografeer de wijnkaart; de sommelier markeert wat jullie kennen (met eigen score) en adviseert op basis van smaakprofiel, gerecht en budget.
- **Sommelier-push** — wekelijkse tip voor het weekend, drinkvenster-meldingen (maandag) en voorraadtekorten (zaterdag), als pushmelding op de telefoon én in de 🔔-inbox in de app. Dag en tijd zelf instelbaar.
- **Smaakprofielen** — per persoon: scores per type, druif, land, streek en body; waar Angela en Tije verschillen; gedeelde favorieten.
- **Prijs & kwaliteit** — welke wijnen gaven de meeste punten voor hun geld, welke vielen tegen; grafiek prijs tegenover score.
- **Jaaroverzicht** — flessen gedronken/gekocht/gekregen, uitgegeven, beste fles, oudste fles, meest gedronken, per maand/type/land/gelegenheid/plek.
- **Aankooplijst met budget** — voorraaddoelen ("min. 6 doordeweekse witte onder € 12"); tekorten, geschatte kosten en suggesties uit wijnen die eerder goed scoorden.
- **Inventarisatie** — telronde: verwacht vs. geteld per wijn, verschillen zichtbaar, ontbrekende flessen desgewenst afboeken.

- **Cadeau-register** — gekregen flessen per gever, gelegenheid, en een herinnering om te bedanken na het openen.
- **Laatste fles** — bij het openen van de laatste fles van een favoriet: met één tik op de verlanglijst.
- **Herkomstkaart met "gedronken"-laag** — zie ook waar jullie al geweest zijn en hoeveel landen jullie geproefd hebben.

**Statistieken**: flessen, wijnen, aankoopwaarde en geschatte waarde (incl. prijsindicatie voor gekregen flessen), gedronken, gekregen, verdeling per type/land/jaargang, gedronken per maand, en drinkvenster-overzichten (*nu op z'n best*, *snel drinken*, *kan nu gedronken worden*, *over hoogtepunt*, *te jong* en *zonder drinkvenster*; elke wijn staat in precies één lijst).

**Extra's, geïnspireerd op wat CellarTracker, Vivino, InVintory, Cellarion en Sommo bieden**
- Verlanglijst (met maximale prijs en notitie).
- Kelderlocaties per fles, en filter op locatie.
- Data-export als **CSV** (Excel) en **JSON** (collectie-export, geen volledige herstelback-up) — geen lock-in.
- Installeerbaar als app (PWA) met donker thema.
- Meerdere passkeys per persoon (telefoon + laptop), "overal uitloggen".
- Wie-deed-wat activiteitenlog voor het huishouden.

Zie [SECURITY.md](SECURITY.md) voor alle beveiligingsmaatregelen.

### Koppeling met Wijnnotities

Wijnnotities is de proefnotitie-app. Angela en Tije koppelen hun eigen account (Wijnnotities controleert de voornaam). Mensen met een eigen wijnkelder die vanuit Wijnnotities zijn uitgenodigd, koppelen alleen het Wijnnotities-account waarvoor de uitnodiging was (zie *Eigen wijnkelders*).

- **Koppelen**: in Wijnnotities via *Profiel → Koppel met wijnkelder*. Je komt op `#/koppelen` in de wijnkelder, logt daar in met je eigen passkey en geeft toestemming. De wijnkelder geeft een eenmalige code (2 minuten geldig, met PKCE en een vast terugkeeradres); de Wijnnotities-server wisselt die in voor een eigen toegangssleutel. Die sleutel werkt alleen voor de koppel-API (`/api/link/*`), niet als gewone sessie, en wordt alleen als hash opgeslagen.
- **Proefnotitieomgeving aanvragen** (alleen eigen wijnkelders): wie nog geen Wijnproefnotities-account heeft, kiest *Instellingen → Gekoppelde apps → Proefnotitieomgeving aanvragen*. Dat opent de registratiepagina van Wijnproefnotities met een eenmalige aanvraagcode (1 uur geldig). Na registreren, e-mail bevestigen en 2FA keurt de hoofdbeheerder de aanvraag goed in Wijnproefnotities (*Profiel → Beheer*). Het nieuwe account wordt dan aan deze wijnkelder gebonden (`external_ref`) en het lid koppelt zelf via *Profiel → Koppel met wijnkelder*. De kaart toont de stand: aangevraagd, account gereed of gekoppeld. Er is geen databasemigratie nodig; aanvragen staan in `app_link_codes`.
- **Wat Wijnnotities mag**: de wijnen met voorraad lezen (naam, wijnhuis, jaargang, herkomst, druiven, drinkvenster, beschrijving, aantal flessen) met de etiketfoto's (voor- en achterkant); per wijn de flessen in de kelder met hun plek, om te kiezen welke fles is gedronken; flessen naar de historie verplaatsen (alles of niets, alleen na bevestiging in Wijnnotities); de eigen oude proefnotities exporteren; de eigen proefnotities bij kelderwijnen doorgeven. Aankoopprijzen, geschatte waarde, eigen notities en beheer gaan niet mee.
- **Proefnotities uit Wijnnotities** (`POST /api/link/tastings/sync`, migratie 0015): Wijnnotities stuurt met de sleutel van het lid de volledige lijst van diens niet-privé notities bij kelderwijnen (na elke wijziging en elke nacht). Grote lijsten mogen in één NDJSON-stroom binnenkomen (maximaal 4.000 notities, 8.000.000 bytes, 100 per regel). De wijnkelder verwerkt die pas na ontvangst van alle delen. Ook in een eigen kelder worden de lijst en het volgnummer in één transactie opgeslagen. De bovengrens is lokaal getest. De beschikbare rekentijd op Cloudflare kan de praktische grens verlagen. Na de eerste genummerde lijst verwerkt de wijnkelder alleen hogere volgnummers per lid. De wijnkelder voegt nieuwe toe, werkt gewijzigde bij, slaat ongewijzigde over en haalt verwijderde of privé gemaakte weg (`source = 'wijnnotities'`). Een notitie hoort altijd bij het lid van de sleutel; andermans notities raakt deze route niet. Een eerder naar Wijnnotities overgezette oude notitie wordt overgenomen in plaats van verdubbeld, en de export voor dat overzetten laat notities uit Wijnnotities weg. Sterren worden punten (× 20). Bij overgezette notities blijft de oorspronkelijke puntenscore behouden zolang de sterren gelijk blijven en de notitie in de wijnkelder staat. Maak je de notitie privé, dan verwijdert de wijnkelder die bij de volgende synchronisatie. Deel je de notitie daarna opnieuw, dan berekent de wijnkelder de score uit de sterren. Zo worden 86 punten via 4,5 sterren alsnog 90 punten. De waarnemingen (aroma's, zuur, tannine, body, zoet, hout, oordeel, samen met) staan in `details` en voeden het smaakprofiel. Daarna koppelt de wijnkelder elke notitie aan een gedronken fles van die wijn, afgeboekt binnen 3 dagen van de proefdatum (samen geproefd = dezelfde fles); ook bij later afboeken. Fles terug in de kelder → notitie los van die fles. Zulke notities wijzig of verwijder je in Wijnnotities; na ontkoppelen kan verwijderen ook in de wijnkelder.
- **Intrekken**: in de wijnkelder onder *Instellingen → Gekoppelde apps*, of in Wijnnotities met *Ontkoppelen*. Een uitgeschakeld of verwijderd lid verliest de koppeling direct; de sleutel verloopt na een jaar.
- **Configuratie**: `WIJNNOTITIES_REDIRECT` in `api/wrangler.toml` is het exacte terugkeeradres (`https://wijnproefnotities.app/#/wijnkelder-koppeling`); `WIJNNOTITIES_URL` in `web/config.js` is het adres voor de links vanuit de historie en de wijnpagina.

### Eigen wijnkelders (op uitnodiging)

Naast het eigen huishouden kan de hoofdbeheerder (de beheerder van het oorspronkelijke huishouden) anderen uitnodigen voor een **volledig eigen wijnkelder**: dezelfde app en functies, maar een eigen, lege kelder die niets deelt met die van Angela en Tije. Er is geen vrije registratie.

- **Uitnodigen**: in de wijnkelder via *Instellingen → Beheer → Uitnodigen → Eigen wijnkelder*, of vanuit Wijnproefnotities (*Profiel → Beheer → Wijnkelder-toegang geven*, zie hieronder). De genodigde maakt met de link een passkey aan en is daarna beheerder van de eigen wijnkelder ("Wijnkelder van …"): leden beheren, AI-sleutel instellen, Claude-connector, Wijnnotities koppelen. Zelf mensen uitnodigen kan alleen de hoofdbeheerder.
- **Leden aanvragen**: de beheerder van een eigen wijnkelder vraagt onder *Instellingen → Beheer → Lid aanvragen* een lid aan voor de eigen wijnkelder. De hoofdbeheerder krijgt een melding en keurt de aanvraag bovenaan *Beheer* goed of wijst hem af. Na goedkeuring maakt de aanvrager daar, met een passkey-bevestiging, de uitnodigingslink (48 uur geldig, eenmalig; een nieuwe link vervangt de vorige) en stuurt die zelf door. De genodigde wordt lid van dat huishouden en van geen ander. Een aanvraag of goedkeuring vervalt na 90 dagen; hooguit 10 tegelijk open per wijnkelder. Geen databasemigratie nodig: aanvragen staan in `invites` (`api/src/memberRequests.js`).
- **Eigen database**: elk eigen huishouden heeft een eigen SQLite-database in een Cloudflare Durable Object (`HOUSEHOLDS`, klasse `HouseholdDB` in `api/src/tenant.js`). De router geeft elke ingelogde aanvraag (sessie, Wijnnotities-sleutel of Claude-sleutel) de database van het eigen huishouden; er staan dus nergens wijnen, flessen, notities, instellingen of activiteit van twee huishoudens in dezelfde tabel. Het oorspronkelijke huishouden blijft ongewijzigd in D1. Inloggen, passkeys, sessies, uitnodigingen, koppelingen en pushabonnementen staan centraal in D1. Foto's staan in dezelfde R2-bucket met het huishouden in de metadata; een foto van een ander huishouden kan niet worden gebruikt of verwijderd.
- **AI**: één AI-instelling voor iedereen. Alleen de hoofdbeheerder vult de sleutel in (*Instellingen → AI-sommelier*, centraal opgeslagen); gebruikers van een eigen wijnkelder gebruiken die sleutel en zien er niets van (ook geen begin of eind). Iedereen behalve de hoofdbeheerder, dus ook andere leden van het oorspronkelijke huishouden, werkt standaard met Claude Sonnet 5.6 en kan bij de AI-check Opus 5.6 kiezen, met effort tot en met gemiddeld (`USER_MODELS` in `api/src/ai.js`). De hoofdbeheerder kiest vrij uit Sonnet 5.6 en Opus 5.6, met elke effort. De 5.5-modellen zijn vervallen; een eerder opgeslagen keuze daarvoor gaat vanzelf over naar 5.6. De kosten worden begrensd door een **dagbudget** in dollars, per persoon en voor iedereen samen (*Instellingen → AI-kosten*); er is geen dag- of weeklimiet op aantallen. Wel geldt voor iedereen een uurlimiet van 60 AI-acties en 120 chatberichten per persoon. Wijnnieuws is voor iedereen gelijk.
- **Beheer**: de hoofdbeheerder ziet onder *Beheer → Eigen wijnkelders* alleen namen, leden en laatste login, nooit de inhoud, en kan een wijnkelder uitschakelen (alle sessies en koppelingen stoppen direct; de gegevens blijven) en weer inschakelen.
- **Wijnnotities**: werkt precies zoals bij jullie (kelder lezen, flessen naar de historie, proefnotities heen en terug), maar alleen met de eigen wijnkelder. Een via Wijnnotities uitgenodigde wijnkelder kan alleen aan dat ene Wijnnotities-account worden gekoppeld (`external_ref`).
- **Back-up**: de D1-export bevat de eigen wijnkelders niet. Durable Objects met SQLite hebben 30 dagen point-in-time-herstel bij Cloudflare; leden kunnen zelf altijd exporteren (*Instellingen → Export*).
- **Schemawijzigingen**: `api/src/tenantSchema.js` wordt gegenereerd uit `schema.sql` (`node scripts/tenant-schema.mjs`; een test bewaakt dat). Een nieuwe kolom of tabel voor bestaande eigen wijnkelders gaat via `TENANT_SCHEMA_VERSION` en `TENANT_MIGRATIONS` in `api/src/tenant.js`; die worden automatisch toegepast bij de eerste aanvraag. D1-migraties blijven handwerk.

### Koppeling met Claude (connector)

Vanuit de Claude-app (claude.ai, de desktop-app) kun je over jullie kelder praten: "Welke rode wijn moet ik dit jaar opdrinken?", "Wat past uit onze kelder bij hertenstoof?", "Wat vonden we van de Barolo?". Met een sleutel *lezen en wijzigen* ook: "Boek een fles van de Barolo af, gisteren gedronken" of "Zet het drinkvenster van de Chablis op 2026-2030". Claude gebruikt daarvoor de MCP-server van de Worker op `https://<jouw-worker>.workers.dev/mcp` (Streamable HTTP).

- **Koppelen**: in de wijnkelder *Instellingen → Gekoppelde apps → Koppel met Claude (alleen lezen)* of *(lezen en wijzigen)*. Je krijgt het adres en een persoonlijke sleutel (`wkc_…`), **één keer** getoond. In Claude: *Customize → Connectors → + Add → Add custom connector*, naam *Wijnkelder*, het adres als URL, bij *Authentication* **No sign-in**, en onder *Request headers → + Add header* de header `X-API-Key` met de sleutel als waarde. (De server accepteert de sleutel ook in `Authorization`, met of zonder `Bearer`.) In een gesprek zet je de connector aan via **+** → *Connectors*.
- **Twee soorten sleutels**: *alleen lezen* of *lezen en wijzigen*. Je kiest bij het aanmaken en kunt het later per sleutel omzetten onder *Gekoppelde apps* (*✏️ Wijzigen toestaan* / *👁 Alleen lezen maken*); de sleutel in Claude blijft dan dezelfde. Een alleen-lezen-sleutel ziet de schrijftools niet en kan ze ook niet aanroepen. Omzetten kan alleen het lid zelf, ingelogd met een passkey.
- **Wat Claude kan lezen** (zes tools): `zoek_wijnen`, `wijn_details` (incl. flessen met prijs en locatie, eerdere flessen, proefnotities), `kelder_overzicht` (totalen, waarde, drinkstatus), `historie`, `proefnotities` en `wijnhuis`.
- **Wat Claude kan wijzigen** (alleen met een sleutel *lezen en wijzigen*): `fles_afboeken` (één fles, met reden, datum en notitie), `afboeking_terugdraaien` en `wijn_bewerken` (alleen de opgegeven velden: herkomst, jaargang, druiven, drinkvenster, hoogtepunt, serveeradvies, gerechten, beschrijving, eigen notities, favoriet). Deze tools gebruiken dezelfde functies en controles als de app; elke wijziging staat in het activiteitenlog op naam van het lid, met *via Claude*. Maximaal 100 wijzigingen per sleutel per uur. `wijnen_toevoegen` zet tot 50 wijnen (samen maximaal 600 flessen) tegelijk in de kelder. Verwijderen en foto's wijzigen kan niet via Claude.
- **Wat Claude nooit krijgt**: gebruikers en hun gegevens, passkeys, sessies, AI-sleutels, koppelingen, foto's en het activiteitenlog. Wat Claude via de tools opvraagt, gaat (zoals de rest van het gesprek) naar Anthropic.
- **Beveiliging**: zonder geldige sleutel geeft `/mcp` niets terug (401). De sleutel (256 bits willekeur) wordt alleen als SHA-256-hash bewaard, werkt uitsluitend op `/mcp` (niet als sessie en niet op de Wijnnotities-koppeling, en omgekeerd), verloopt na 180 dagen, stopt direct bij intrekken of als het lid wordt uitgeschakeld, en maximaal 3 per lid. Verzoeken vanuit een browser (met `Origin`-header) worden geweigerd. Begrenzing: 20 mislukte pogingen per IP per 10 minuten, en per sleutel 300 verzoeken per uur en 2.000 per dag (zodat één sleutel de dagelijkse D1-limiet niet opmaakt).
- **Intrekken**: *Instellingen → Gekoppelde apps → Intrekken*; verwijder de connector daarna ook in Claude.

### Wijnnieuws

*Meer → 📰 Wijnnieuws* toont de nieuwste artikelen van vijf wijnbronnen: **Decanter**, **JancisRobinson.com**, **Wine Enthusiast**, **Perswijn** en **Winelife**. Bovenaan staat wat over jullie eigen kelder gaat (herkend op wijnhuis, herkomstbenaming, streek of druif, met een link naar de wijn).

- **Ophalen**: de Worker leest alleen deze vaste RSS-feeds (`api/src/news.js`); elk uur ververst de cron hooguit twee bronnen, zodat elke bron ongeveer om de drie uur wordt bijgewerkt. Opgeslagen als één waarde in de tabel `settings` (geen migratie nodig). Een onbereikbare bron breekt de rest niet.
- **Inhoud**: alleen kop, korte inleiding, datum en foto uit de feed; het hele artikel lees je op de site van de bron (soms alleen voor abonnees). Gesponsorde berichten en sterke drank worden overgeslagen.
- **Foto's** lopen via `/api/news/image` met een ondertekende link: de strenge CSP blijft staan, het is geen open proxy, alleen JPEG/PNG/WebP/AVIF tot 6 MB, en de nieuwssites zien jullie IP-adres niet.
- **AI (op verzoek)**: *Vertaal Engelse koppen* en *Wat speelt er?* (een kort overzicht met verwijzingen naar de artikelen). Beide gebruiken alleen de koppen en inleidingen uit de feeds en de ingestelde AI-sleutel; tekst uit de feeds wordt als inhoud behandeld, nooit als opdracht.

### Gegevensbehoud bij bewerken en tellen

Wijninvoer en flessen bijboeken/afboeken worden atomair opgeslagen: ongeldige invoer of een databasefout laat geen gedeeltelijke voorraadmutatie achter. Aantallen moeten gehele getallen zijn. Een wachtrij-item kan maar eenmaal worden goedgekeurd, ook vanaf twee apparaten tegelijk. Te grote JSON-gegevens worden geweigerd, niet afgekapt.

Een inventarisatie bewaart bij de start de exacte fles-ID's en hun wijn. Afsluiten kan eenmaal en alleen zolang die voorraad niet is veranderd; bij een conflict start je een nieuwe ronde. Niet ingevulde wijntellingen behouden de verwachte aantallen. Open rondes van voor dit herstel hebben geen beginsnapshot en moeten opnieuw worden gestart. Hiervoor is geen migratie nodig: `inventory_sessions.missing` bevat tijdens een open ronde een versie-1-snapshot, en na afsluiten weer de lijst ontbrekende fles-ID's.

Bij het samenvoegen van wijnhuizen blijven persoonlijke notities samen bewaard, met bronvermelding als meerdere profielen notities bevatten. Het doelprofiel blijft actief (of het eerste beschikbare profiel als er nog geen doelprofiel is); de volledige oorspronkelijke profielen worden in hetzelfde activiteitenlogrecord gearchiveerd. Bij meer dan 4000 tekens gezamenlijke notities of gelijktijdige profielwijzigingen stopt de samenvoeging zonder gedeeltelijke wijzigingen. Er is geen automatische terugdraaifunctie voor profielsamenvoegingen.

Lege of ongeldige AI-prijsantwoorden overschrijven geen bestaande prijsschatting. Deze maatregelen voorkomen nieuw verlies; ze herstellen niet automatisch eerder verloren gegevens en vormen geen volledige security-audit.

## Architectuur

```
Cloudflare (webapp) ──(https)──▶  Cloudflare Worker (API)  ──▶  D1 (SQLite database, oorspronkelijk huishouden)
 web/  (statische PWA)              api/                    ──▶  Durable Objects (eigen database per genodigd huishouden)
                                                        ──▶  R2 (privé fotobucket)
                                                        ──▶  Anthropic Claude (etiket, prijs, spijs-wijn) — in de app kies je het Claude-model
                                                        ──▶  Brave Search (optioneel, voor prijsindicaties)
```

- **web/** — pure HTML/CSS/JavaScript zonder build-stap of externe bibliotheken. GitHub Actions publiceert hem naar Cloudflare (`https://wijnkelder.wijnproefnotities.app`) en naar het oude adres op GitHub Pages, dat blijft staan voor leden die nog moeten overstappen.
- **api/** — Cloudflare Worker (gratis tier ruim voldoende voor een huishouden) met passkey-authenticatie via `@simplewebauthn/server`.

## Nieuwe installatie met het script

Het script maakt een nieuwe installatie: GitHub-repo, GitHub Pages, Cloudflare-database en fotobucket, Worker-geheimen, configuratie en publicatie. Het wijzigt bestanden en live instellingen en publiceert daadwerkelijk; gebruik het niet om alleen lokaal verder te ontwikkelen aan de bestaande installatie.

**Vooraf nodig (eenmalig):** een GitHub-account, een gratis [Cloudflare](https://dash.cloudflare.com/sign-up)-account, [Node.js 24+](https://nodejs.org) en [GitHub CLI](https://cli.github.com) (het script installeert `gh` zelf als Homebrew of winget aanwezig is). Houd `api/package-lock.json` aanwezig: pakketten worden met `npm ci` geinstalleerd.

Voor de gezamenlijke publicatieworkflow moeten ook de twee hieronder beschreven **Actions repository-secrets** zijn ingericht. Het script controleert alleen hun namen en stopt voor het pushen als ze ontbreken; het kopieert geen lokaal Cloudflare-token naar GitHub.

Open de map in VS Code en draai in de terminal:

```bash
# macOS / Linux / WSL
bash setup.sh
```
```powershell
# Windows PowerShell
.\setup.ps1
# Mag je geen scripts uitvoeren (beheerde laptop, 'execution policy')? Gebruik dan:
Get-Content .\setup.ps1 -Raw | Invoke-Expression
```

Voor Cloudflare vraagt het script om een **API-token** (op Windows werkt de browser-login vaak niet): maak die aan op dash.cloudflare.com/profile/api-tokens met het sjabloon *Edit Cloudflare Workers*, aangevuld met *D1: Edit* en *Workers R2 Storage: Edit*. Het script legt dit stap voor stap uit.

Aan het einde toont het script het adres van de app en een **opstartwachtwoord** voor de eerste login. Daarna in de app:
1. **Eerste keer instellen** → naam + opstartwachtwoord → passkey aanmaken.
2. **Instellingen → AI-sommelier** → Anthropic (Claude) kiezen, model kiezen, API-sleutel van console.anthropic.com plakken → *Verbinding testen*.
3. **Instellingen → Beheer → Lid uitnodigen** → link naar Angela sturen.

Het script slaat sommige bestaande resources over, maar voert ook configuratie-, database- en publicatiestappen uit. Herhaal het niet blind bij een bestaande installatie; controleer eerst de reeds uitgevoerde stappen.

## Handmatige installatie (als je liever elke stap zelf doet, ±30 minuten)

### 1. Repository op GitHub
1. Maak een nieuwe **openbare** repository, bijv. `wijnkelder`, en upload de inhoud van deze map. (GitHub Pages is op een gratis account alleen beschikbaar voor openbare repositories. Dat is veilig: de code bevat geen geheimen — die staan als secrets in Cloudflare — en de app zelf is afgeschermd met passkeys. Wil je de code toch privé houden, dan is GitHub Pro nodig.)
2. Ga naar **Settings → Pages** en kies bij *Source*: **GitHub Actions**.
3. Richt Cloudflare en de Actions-secrets hieronder in voordat je publiceert. De workflow *Wijnkelder publiceren* controleert de code en publiceert eerst de API, daarna de website. Het adres wordt `https://<gebruikersnaam>.github.io/wijnkelder/`.

> **Belangrijk voor passkeys:** het adres van de webapp bepaalt de *RP ID*. Voor `https://tije.github.io/wijnkelder/` is dat `tije.github.io`. Verhuis je later naar een eigen domein, dan heeft iedereen een nieuwe passkey nodig; de app begeleidt dat (zie *Verhuizing naar een eigen adres*).

### Verhuizing naar een eigen adres
Het nieuwe adres is `https://wijnkelder.wijnproefnotities.app/`. De webapp staat daar als statische bestanden bij Cloudflare (`api/wrangler.web.toml`); de API, database, foto's, deellinks en koppelsleutels blijven waar ze zijn. Zet bij GitHub Pages **geen** eigen domein in: dan stuurt GitHub het oude adres mogelijk zelf door en kan niemand daar nog met de oude passkey overstappen.

1. **Naast elkaar** (`MOVE.active` is `false` in `web/config.js`): beide adressen werken. De publicatie koppelt het adres zelf als het Cloudflare-token het recht *Zone → Workers Routes → Edit* op `wijnproefnotities.app` heeft. Anders één keer met de hand: *Workers & Pages → wijnkelder-app → Domains*, en voeg het adres toe.
2. **Proef**: open op het oude adres `#/verhuizen` en stap zelf over.
3. **Omzetten**: `MOVE.active` op `true`, en in Wijnproefnotities `CELLAR_APP_URL` op het nieuwe adres. Het oude adres toont dan de overstap; uitnodigingen, demolinks en koppelaanvragen gaan direct door.
4. **Terugdraaien**: `MOVE.active` weer op `false`. Oude passkeys blijven op het oude adres werken. Wie zich alleen op het nieuwe adres heeft geregistreerd, blijft dat adres gebruiken.

De overstap: de oude passkey geeft een code (eenmalig, 10 minuten), en daarmee maakt het lid op het nieuwe adres een nieuwe passkey voor hetzelfde account. Laat het oude adres staan zolang er nog leden moeten overstappen.

### 2. Cloudflare (API, database, foto-opslag)
Maak een gratis account op cloudflare.com en installeer Node.js 24+.

```bash
cd api
npm ci
npx wrangler login

# Database en fotobucket aanmaken
npx wrangler d1 create wijnkelder          # kopieer het database_id in wrangler.toml
npx wrangler r2 bucket create wijnkelder-fotos
npm run db:init                            # maakt de tabellen aan

# Geheimen instellen (elke opdracht vraagt om de waarde)
npx wrangler secret put SESSION_SECRET     # bijv. uitvoer van: openssl rand -base64 48
npx wrangler secret put BOOTSTRAP_SECRET   # eenmalig opstartwachtwoord voor de eerste beheerder
npx wrangler secret put BRAVE_API_KEY      # optioneel: https://brave.com/search/api (gratis tier)
```

Pas in `api/wrangler.toml` aan:
- `ORIGIN` → `https://<gebruikersnaam>.github.io` (zonder pad, zonder slash)
- `RP_ID` → `<gebruikersnaam>.github.io`
- `database_id` → het id uit `wrangler d1 create`
- de AI-sleutel stel je straks **in de app** in (stap 6); je kunt optioneel ook een terugval-sleutel als secret zetten (`AI_API_KEY`, met `AI_PROVIDER`/`AI_MODEL` in `wrangler.toml`)

Publiceer de API:
```bash
npm run deploy
```
Noteer het adres, bijv. `https://wijnkelder-api.<subdomein>.workers.dev`.

### 3. Webapp koppelen aan de API
Zet bij een **nieuwe installatie** in `web/config.js` het Worker-adres in `API_BASE` en hetzelfde adres in de Content-Security-Policy in `web/index.html` (`img-src` en `connect-src`); de setup-scripts doen beide. Richt de Actions-secrets hieronder in en push daarna naar `main`. Bij een bestaande installatie blijven `web/config.js` en de waarden in `api/wrangler.toml` behouden.

### 4. Eerste beheerder
Open de webapp. Omdat er nog geen gebruikers zijn, verschijnt **Eerste keer instellen**: vul je naam en het `BOOTSTRAP_SECRET` in en maak je passkey aan. Daarna is deze route voorgoed gesloten.

### 5. Huishoudleden toevoegen
**Instellingen → Beheer → Uitnodigen** → naam en soort (*Lid* of *Beheerder* van dit huishouden, of *Eigen wijnkelder*) → je krijgt een link die 48 uur geldig is en één keer werkt. Stuur die persoonlijk door; de genodigde maakt ermee een eigen passkey aan.

### 6. AI-sommelier instellen (Claude)
**Instellingen → AI-sommelier** (alleen de hoofdbeheerder; geldt ook voor alle eigen wijnkelders): kies *Anthropic (Claude)*, kies een model (aanbevolen: Claude Sonnet 5.6) en plak je API-sleutel van console.anthropic.com. Claude Opus is krachtiger en duurder. Klik **Opslaan** en daarna **Verbinding testen**. De sleutel wordt met AES-256-GCM versleuteld in de database bewaard en is daarna niet meer uit te lezen — ook niet door beheerders. Je kunt elk moment van model wisselen. Het model en de effort gelden alleen voor jou; andere gebruikers werken met Sonnet 5.6 of Opus 5.6 (zie *Eigen wijnkelders*).

Wil je op een tweede apparaat inloggen? **Instellingen → Passkey voor dit apparaat** (of gebruik de QR-code die de browser aanbiedt om met je telefoon in te loggen).

### Gecontroleerd publiceren via GitHub

Voeg onder **Settings → Secrets and variables → Actions → Repository secrets** toe: `CLOUDFLARE_API_TOKEN` (met passende rechten voor de Worker, D1 en R2 in het bedoelde account) en `CLOUDFLARE_ACCOUNT_ID`. Deel waarden niet in chat, broncode of logs. Dit zijn andere instellingen dan de Worker-secrets zoals `SESSION_SECRET`.

`.github/workflows/checks.yml` draait op **elke pull request naar `main`**, ook als alleen documentatie wijzigt. Bij een push naar een andere branch draait de controle alleen bij wijzigingen in `api/`, `web/` of `.github/workflows/`. De controle gebruikt Node 24, `npm ci`, de tests en een lokale Worker-bundeling (`npm run check:worker`). Hiervoor zijn geen productiesecrets nodig.

`.github/workflows/cloudflare-readiness.yml` is een afzonderlijke, **niet-publicerende** toegangscontrole. Deze draait wanneer dit workflowbestand op een werkbranch wordt gepusht, en is handmatig te starten zodra het op de standaardbranch staat. Na dezelfde lokale controles gebruikt hij de twee Actions-secrets om de status van het Cloudflare-gebruikerstoken en Worker-/D1-/R2-metadata te lezen. Hij wijzigt niets en bewijst geen schrijfrechten of geslaagde deployment. Gewone branch- en PR-controles blijven zonder productiesecrets draaien.

`.github/workflows/cloudflare-deploy-probe.yml` is een afzonderlijk goedgekeurde **schrijfproef**, uitsluitend op `tj-strataig-ontwikkelbasis-herstellen`. Bij wijzigingen aan die workflow of het bijbehorende proefscript publiceert hij een uniek benoemde tijdelijke Worker zonder productiebindings, publieke adressen of routes. De naam moet vooraf vrij zijn; na afloop verwijdert de workflow uitsluitend zijn eigen testworker en bevestigt diens afwezigheid. Bij een harde onderbreking van de runner moet eventueel achtergebleven testinfrastructuur afzonderlijk worden opgeruimd. Dit is geen productiepublicatie of D1/R2-schrijfproef.

`.github/workflows/deploy.yml` (*Wijnkelder publiceren*) draait bij relevante pushes naar `main` of een handmatige start op `main`:

1. Bepaal wijzigingen sinds de laatste geslaagde gezamenlijke release en voer dezelfde controles uit.
2. Publiceer de API als `api/` is gewijzigd. Ontbrekende Cloudflare-secrets blokkeren deze stap.
3. Publiceer de webapp op Cloudflare en GitHub Pages als `web/` of `api/wrangler.web.toml` is gewijzigd, maar pas nadat een vereiste API-publicatie is geslaagd. Een bewust overgeslagen API-stap is toegestaan bij een web-only release.

De **eerste release**, een handmatige start en wijzigingen aan workflows publiceren beide onderdelen. Daardoor blokkeren ontbrekende Cloudflare-secrets ook de eerste websitepublicatie. Bij een release van alleen de webapp heeft de publicatie op Cloudflare deze secrets ook nodig. De afzonderlijke publicatie op GitHub Pages kan dan zonder Cloudflare-secrets draaien. Na een mislukte of geannuleerde release worden conservatief beide onderdelen gepubliceerd: de API kan immers al zijn bijgewerkt voordat de webpublicatie faalde, zelfs als een volgende commit die wijziging terugdraait. Overgeslagen wachtrijcommits zonder eigen run tellen mee in de vergelijking met de laatste geslaagde release.

Releases lopen na elkaar zonder een lopende release automatisch af te breken. Een run die bij de selectie niet meer de actuele `main` vertegenwoordigt, wordt geweigerd. Is een oude basiscommit niet meer beschikbaar, dan faalt de selectie; een bewuste handmatige release op de actuele `main` publiceert beide onderdelen zonder die vergelijking.

Dit is **geen atomaire release**: als de API slaagt maar een van de twee webpublicaties faalt, kan op dat adres nog de oude webapp met de nieuwe API werken. API-wijzigingen moeten dus achterwaarts compatibel blijven. D1-migraties voer je handmatig uit. Voor de eigen wijnkelders van genodigden werkt `api/src/tenant.js` het SQLite-schema automatisch bij zodra het Durable Object start. Verplichte PR-controles/branch protection zijn een afzonderlijke repository-instelling; deze workflows stellen ze niet zelf in.

#### Migratievolgorde en Actions

De uitbreidingen worden in deze vaste volgorde toegepast: `0006_selecties.sql`, daarna `0007_avonden.sql`, daarna `0008_blindproeven.sql`, daarna `0009_rekken_vakken.sql`, daarna `0010_wijnnotities_koppeling.sql` (nieuwe tabellen `app_link_codes` en `app_links`; veilig om tweemaal uit te voeren), daarna `0011_achteretiket.sql` (kolom `back_image_key` in `wines`, `intake_queue` en `chat_messages`; **niet** twee keer uitvoeren, de tweede keer geeft "duplicate column name") daarna `0012_te_controleren.sql` (kolom `needs_check` in `wines`; ook **niet** twee keer uitvoeren) daarna `0013_ai_zekerheid.sql` (kolom `ai_confidence` in `wines`; ook **niet** twee keer uitvoeren) daarna `0014_index_flessen.sql` (index `idx_bottles_wine_status`; veilig om tweemaal uit te voeren) daarna `0015_proefnotities_wijnnotities.sql` (kolommen `source`, `external_id`, `external_updated_at` en `details` in `tasting_notes` plus twee indexen; **niet** twee keer uitvoeren) daarna `0016_huishoudens.sql` (tabel `households`, kolommen `household_id` en `external_ref` in `users` en `invites`, plus `new_household` in `invites`; **niet** twee keer uitvoeren) daarna `0017_bron_drinkvenster.sql` (vijf kolommen `window_…` in `wines`; **niet** twee keer uitvoeren) en ten slotte `0018_deellinks.sql` (nieuwe tabel `wine_shares`; veilig om tweemaal uit te voeren). `0018` mag vóór of na de release: zonder de tabel werkt alleen *Delen* niet. `0017` mag vóór of na de release: zonder de kolommen ontbreken alleen de bron van het drinkvenster en de knop *Klopt*. **Voer `0016` uit vóór de release van de API met eigen wijnkelders**: zonder die kolommen kan niemand meer inloggen. Het bestand voegt alleen toe en is veilig vóór de release; de oude API negeert de nieuwe kolommen. De Durable Objects (`[[migrations]]` in `wrangler.toml`) maakt Wrangler zelf aan bij de publicatie. Voer `0010` uit vóór de release van de API met de koppeling, anders geeft koppelen een databasefout. Voer `0011` uit vóór de release van de API met de achterkant: zonder die kolom mislukt het opslaan van nieuwe wijnen en wachtrij-items. `0012` mag vóór of na de release met snelle bulk-invoer: zonder de kolom werkt alles behalve snelle invoer en de knop *Gecontroleerd* (die geven dan een melding met het migratienummer). `0013` mag vóór of na de release met de AI-zekerheid: zonder de kolom wordt de zekerheid niet bewaard of getoond en werkt de rest gewoon. `0015` voegt alleen kolommen toe en kan het best vóór de release met proefnotities uit Wijnnotities: zonder de kolommen werkt de app gewoon, maar weigert de wijnkelder de notities die Wijnnotities doorgeeft (Wijnnotities probeert het elke nacht opnieuw). `0014` verandert geen gegevens en mag op elk moment: zonder deze index leest de wijnlijst per wijn álle flessen in de kelder (± 60.000 gelezen rijen per keer laden met ~100 wijnen), wat de dagelijkse D1-limiet van het gratis plan (5 miljoen gelezen rijen) snel opmaakt. Controleer vóór elke stap welke migraties al op D1 staan, maak een back-up en voer alleen ontbrekende bestanden één keer uit. **GitHub Actions voert de D1-migraties niet uit**. Een D1-migratie is een afzonderlijke, handmatig goedgekeurde releasehandeling.

## Kosten
- GitHub Pages: gratis.
- Cloudflare Workers/D1/R2: gratis tier is ruim voldoende voor een huishouden.
- AI: de kosten hangen af van het gekozen model (*Instellingen → AI-sommelier*); Opus is duurder dan Sonnet. AI-verzoeken zijn voor iedereen begrensd op 60 per uur en chatberichten op 120 per uur per persoon. *Instellingen → AI-kosten* toont iedere gebruiker de eigen kosten per functie en model. De hoofdbeheerder ziet daar de kosten van alle gebruikers van alle wijnkelders, en stelt er het **dagbudget** in dollars in, voor alle wijnkelders samen (standaard $ 3), en het **dagbedrag per persoon** (standaard $ 1, geldt niet voor de hoofdbeheerder). Is een van beide op, dan start er die dag geen nieuwe AI-actie; lopende acties worden afgemaakt, dus een kleine overschrijding is mogelijk. De prijzen staan in `api/src/aiCost.js`.
- Brave Search API: gratis tier (2.000 zoekopdrachten/maand) — alleen nodig als je prijsindicaties op echte webresultaten wilt baseren.

## Bijwerken van een bestaande installatie
Ontwikkelen op een werkbranch publiceert geen wijzigingen aan de live app. De hierboven beschreven, afzonderlijk goedgekeurde publicatieproef kan wel een tijdelijke testworker maken en verwijderen. Pas een relevante push/merge naar `main` of een bewuste handmatige release start de productiepublicatieroute. Zolang repository, Pages-instellingen, Worker-naam en configuratie gelijk blijven, blijft het adres `https://wijnkelder.wijnproefnotities.app/` hetzelfde.

Bewaar alle installatiegebonden waarden in `api/wrangler.toml` en heel `web/config.js`; neem deze bestanden niet automatisch over uit een zip of andere sessie. Het TOML-bestand moet UTF-8 **zonder BOM** blijven, ook bij opslaan vanuit Windows PowerShell.

Codepublicatie wist de database en foto's niet, maar dat bewijst niet dat elke wijziging veilig is. Controleer bij een **databasemigratie** in `api/migrations/` eerst welke wijzigingen al zijn toegepast en maak een herstelplan. Sommige migraties kunnen niet tweemaal worden uitgevoerd. Voer alleen de ontbrekende migraties uit na afzonderlijke toestemming en een bewuste keuze over de releasevolgorde.

### Back-up en herstel

De JSON-export bevat collectiegegevens, maar niet de volledige database, passkeys/sessies, instellingen, gesprekken of fotobestanden. Voor volledig herstel zijn afzonderlijke, samenhangende back-ups van **D1**, de **R2-foto's** en veilig beheerde **configuratie en geheimen** nodig. Zonder de oorspronkelijke `SESSION_SECRET` zijn daarmee versleutelde instellingen niet leesbaar. Bewaar zulke back-ups niet in de repository.

**Back-up met herstelproef** (`.github/workflows/backup.yml`, elke zondag om 03:23 UTC, en met de hand via *Actions → Back-up en herstelproef → Run workflow* op `main`): exporteert D1, haalt alle R2-foto's op, versleutelt alles in één 7-Zip-bestand (AES-256, ook de bestandsnamen) en bewaart dat in de besloten bucket `wijnkelder-backups`. Daarna haalt de proef dat bestand weer op, zet het terug in een tijdelijke D1-database en bucket, vergelijkt elke rij en elke foto en verwijdert de tijdelijke resources. Productie wordt alleen gelezen; tijdens de export reageert de database kort niet. Het log is openbaar en bevat daarom geen gegevens. Eenmalig nodig: het Actions-secret `BACKUP_PASSWORD` (minstens 16 tekens; bewaar het ook in een wachtwoordmanager, zonder is de back-up onleesbaar). In het archief staan `d1.sql` (de ruwe export), `herstel.sql` (dezelfde inhoud in een volgorde die D1 bij terugzetten accepteert; gebruik deze), de foto's en `manifest.json`. Download af en toe een back-up uit R2 en bewaar die buiten Cloudflare. Oude back-ups worden niet vanzelf verwijderd. GitHub zet geplande workflows in een openbare repository uit na 60 dagen zonder activiteit; je krijgt dan een mail en zet hem op de pagina van de workflow weer aan. Niet inbegrepen: Worker-geheimen (waaronder `SESSION_SECRET`), eigen wijnkelders in Durable Objects, en een proef met inloggen op een herstelde app.

Een beschikbare herstelperiode of geslaagde export is nog geen bewezen volledige restore. Verifieer herstel apart in een geisoleerde omgeving; test nooit door productie te overschrijven. Een bereikbaar `/api/health` bevestigt niet dat deze onderdelen in orde zijn.

### Export, privacy en resterende beperkingen

Selecteer minimaal één onderdeel voor een CSV- of JSON-export. Onder **Instellingen → Gegevens exporteren** kies je voor CSV en JSON welke onderdelen je wilt meenemen. De bezetting telt alleen flessen die nog in de kelder liggen. Een locatiefilter geldt ook voor rekken, vakken en bezetting. Je kunt wijnen, flessen met historie, proefnotities, de wensenlijst, rekken en vakken en de bezetting selecteren. De export bevat geen passkeys, sessies, AI-sleutels, gesprekken, push-abonnementen of R2-fotobestanden en is dus geen volledige back-up. Deel een export niet onnodig: wijnlocaties, aankoopinformatie, notities en historie kunnen privé zijn. Foto's blijven privé in R2 en worden alleen met tijdelijke ondertekende links geleverd.

De app is responsive en installeerbaar als PWA, maar offline gebruik is beperkt tot de shell; lezen en schrijven van gegevens vereist netwerk en een geldige sessie. Camera-, microfoon- en passkeyondersteuning hangt af van browser en apparaat. Er is geen realtime synchronisatie en geen automatische conflictresolutie. AI-herkenning, prijsindicaties en chatadvies kunnen fouten bevatten en vragen altijd menselijke controle; een volledige Cloudflare-restore, productie-passkeytest en atomaire D1/R2-back-up zijn nog niet bewezen.

Stand 18 september 2026: Cloudflare-toegang vanuit GitHub Actions werkt. De geisoleerde publicatieproef (run `35319619418`) heeft met de Actions-secrets een tijdelijke Worker gepubliceerd, de deployment bevestigd en de Worker weer verwijderd. Daarmee zijn Worker-publicatie en verwijdering bewezen, niet een volledige productierelease met D1/R2-bindings, Pages of migraties. De eerder gelezen live API-versie dateert van 11 september, zonder bevestigde koppeling aan een Git-commit. De verwachte 20 tabellen, 219 kolommen en 11 expliciete indexen zijn aanwezig. Op 17 september leverde D1 Time Travel ook een herstelpunt van de vorige dag.

Een afgeschermde lokale back-up bevat de D1-export, alle 59 R2-objecten met metadata en SHA-256, en de installatieconfiguratie. De export is hersteld in een aparte lokale SQLite-database: integriteit en relaties zijn in orde en alle 58 unieke fotoreferenties zijn aanwezig. Dit is geen volledige Cloudflare-/browserherstelproef of atomaire D1/R2-snapshot. Een AES-256-versleuteld 7-Zip-archief met versleutelde bestandsnamen is lokaal gecontroleerd en met gelijke SHA-256 gekopieerd naar persoonlijke OneDrive. De gebruiker heeft bevestigd dat het bestand online staat en het wachtwoord afzonderlijk veilig is bewaard; een onafhankelijke downloadcontrole is niet uitgevoerd.

De oorspronkelijke Worker-geheimen zijn niet opgenomen en zijn ook niet teruggevonden in de onderzochte oorspronkelijke projectmap. Laat bestaande Worker-geheimen staan: vooral het vervangen van `SESSION_SECRET` maakt eerder versleutelde instellingen onleesbaar. De gebruiker heeft toegang tot het AI-aanbiedersaccount om zo nodig een nieuwe API-sleutel te maken.

#### Noodherstel wanneer het oorspronkelijke geheim ontbreekt

Deze route is uitsluitend voor een afzonderlijk goedgekeurde herinstallatie, niet voor gewone updates of rotatie in de huidige live app.

1. Ontsleutel de externe back-up in een afgeschermde lokale map. Vergelijk database-, foto- en configuratiehashes met het manifest. Herstel D1 en R2 eerst naar afzonderlijke herstelresources; behoud objectnamen en metadata en pas oude migraties niet blind opnieuw toe.
2. Gebruik alleen in de herstelomgeving nieuwe, willekeurige Worker-geheimen en bewaar die direct in een wachtwoordmanager. Bestaande versleutelde AI-instellingen zijn daarmee niet leesbaar. Herstel alle overige benodigde configuratie; houd de oorspronkelijke passkey-RP_ID en toegestane oorsprong aan voor uiteindelijke terugkeer naar hetzelfde webadres. Een willekeurige test-URL bewijst geen herstel van bestaande passkeys.
3. Meld bij de uiteindelijke browserproef aan met een bestaande beheerder/passkey. Maak geen nieuwe beheerder door de gebruikersdatabase leeg te maken; `BOOTSTRAP_SECRET` is geen herstelwachtwoord voor bestaande accounts. Bij mislukte login: stop en onderzoek, omzeil authenticatie niet.
4. Voer als beheerder via Instellingen een geldige AI-aanbiedersleutel opnieuw in, kies aanbieder/model en sla op. Alleen een modelwijziging zonder opnieuw ingevoerde sleutel herstelt de versleuteling niet. Probeer daarna de AI-verbinding. Nieuwe fotolinks worden opnieuw ondertekend; oude links zijn ongeldig.
5. Bevestig collectie, foto's, rollen, passkey-login en AI-werking voor ingebruikname. Maak vervolgens een nieuwe samenhangende back-up met veilig afzonderlijk beheerde geheimen. Overschrijf productie pas na aparte toestemming en een terugvalplan.

Op 18 september is het cryptografische deel van deze route lokaal beproefd op een uitsluitend in het geheugen herstelde kopie van de echte back-up, met netwerkverkeer geblokkeerd. Een synthetische vervangende AI-sleutel kon via de bestaande beheerdersroute opnieuw worden opgeslagen en ontsleuteld; onbevoegde verzoeken werden geweigerd. Een nieuw ondertekende fotolink leverde de oorspronkelijke bytes. Bestaande gebruikers, sessies, passkeygegevens, collectie en overige instellingen bleven behouden; alleen de proef gebruikte extra testsessies en testgebruikers. Dit is **geen bewijs van echte passkey-login, AI-aanbiederstoegang of volledig Cloudflare-herstel**. De originele back-up en productie zijn niet gewijzigd.

### Pushmeldingen inschakelen (optioneel)
Meldingen verschijnen altijd in de app (🔔). Voor échte pushmeldingen op de telefoon heeft de server eenmalig een sleutelpaar nodig:
```bash
cd api
node scripts/vapid.mjs                       # toont twee sleutels
npx wrangler secret put VAPID_PUBLIC_KEY     # plak de publieke sleutel
npx wrangler secret put VAPID_PRIVATE_KEY    # plak de privésleutel
npx wrangler secret put VAPID_SUBJECT        # bijv. mailto:tije@voorbeeld.nl
npm run deploy
```
Daarna in de app: *Instellingen → Meldingen → Pushmeldingen inschakelen* (op de iPhone werkt dit alleen als de app op het beginscherm staat en daarvandaan is geopend).

## Tests
```bash
cd api
npm ci
npm test
npm run check:worker
```
Draait tests voor API-gedrag, beveiligingsregels, releaseselectie, projectintegriteit, Vanavond en de gegroepeerde navigatie (in-memory database en gesimuleerde DOM/API voor weergavetests, geen Cloudflare nodig). De Worker-check bundelt lokaal en publiceert niets. Node 24 is vereist.

Alleen `registration.test.mjs` simuleert succesvolle WebAuthn-verificatie via Node-modulemocking om bootstrap- en uitnodigingsgedrag te controleren. `security.test.mjs` gebruikt de echte verifier en controleert onder meer dat een fake registratie wordt geweigerd. Deze tests vervangen geen passkeyproef in een echte browser/op een apparaat en bewijzen geen werkende live publicatie. Zie [SECURITY.md](SECURITY.md) voor de afbakening.

**AI-testset** (`api/evals/`): 34 vaste vragen over een verzonnen testkelder aan de echte AI, met vooraf bepaalde goede antwoorden (chat, spijskeuze, etentje en drinkvensters). Draai hem bij elke wijziging aan de AI-instructies: *Actions → AI-testset → Run workflow*, of geef de pull request het label `ai-test`. Hij gebruikt het repository-secret `AI_TEST_KEY` (een Anthropic-sleutel, liefst een aparte met een eigen bestedingslimiet) en kost AI-tegoed. Geslaagd = minstens 90% goed en geen fout bij een strenge vraag (verzinnen, ongevraagd wijzigen, buiten het onderwerp). De echte kelder wordt niet geraakt.

## Lokaal ontwikkelen
Gebruik voor gewone codewijzigingen eerst de bovenstaande offline controles. Daarvoor zijn geen echte geheimen, Cloudflare-login of wijzigingen aan productieconfiguratie nodig.

Interactief lokaal inloggen vereist een aparte lokale testconfiguratie: testdatabase, lokale API en website, passende CORS/CSP-instellingen en `localhost` als RP ID. Gebruik daarvoor afzonderlijke, niet-gecommitteerde configuratie en uitsluitend testgeheimen in `.dev.vars`. Wijzig niet tijdelijk de installatiebestanden die later naar productie gaan. Passkeys werken op `localhost` zonder https; het alleen starten van de API is geen volledige lokale appomgeving.

## Mappenstructuur
```
web/                  webapp (Cloudflare, en het oude adres op GitHub Pages)
  index.html          app-schil met strikte Content Security Policy
  config.js           API-adres
  css/app.css         wijnthema (bordeaux, crème, goud) + donker thema
  js/app.js           routering en navigatie
  js/api.js           communicatie met de API
  js/auth.js          passkeys (WebAuthn) in de browser
  js/pairings.js      spijs-wijn regels
  js/views/           kelder, wijn, toevoegen, historie, spijs & wijn, statistieken, verlanglijst, beheer, instellingen
  sw.js, manifest     installeerbaar als app
api/                  Cloudflare Worker
  schema.sql          databaseschema
  src/index.js        router, CORS, autorisatie
  src/auth.js         passkeys, sessies, uitnodigingen, ledenbeheer
  src/memberRequests.js  leden aanvragen vanuit een eigen wijnkelder, goedkeuren door de hoofdbeheerder
  src/wines.js        wijnen, flessen, (bestaande) proefnotities, historie, statistieken, foto's
  src/export.js       export via JSON en CSV
  src/links.js        koppeling met Wijnnotities (toestemming, sleutels, koppel-API)
  src/ai.js           AI-aanbieders (Anthropic/OpenAI), etiketherkenning, prijsindicatie, spijs-wijn advies
.github/workflows/    automatisch publiceren
setup.sh / setup.ps1  installatiescript (macOS/Linux resp. Windows)
```

## Licentie
Copyright © 2026 Tije Rotman. Alle rechten voorbehouden.

Privéproject voor eigen gebruik. Dat de repository openbaar is, geeft geen recht om de code te gebruiken, te kopiëren of te verspreiden; zie [LICENSE](LICENSE). Onderdelen van derden (zoals `@simplewebauthn/server` en de kaarttegels van OpenStreetMap en OpenTopoMap) vallen onder hun eigen licentie.
