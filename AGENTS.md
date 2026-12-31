# Wijnkelder: instructies voor AI-assistenten

Geldt voor Claude Code en Codex. De zusterapp Wijnproefnotities staat in `TJ-Strataig/TJClaude`.

<!-- gedeeld:begin — dit deel is gelijk in TJClaude en wijnkelder; wijzig het altijd in beide -->
## Samenwerken: Claude Code en Codex

Tije werkt met beide assistenten aan dezelfde code. Ze zien elkaars gesprekken en geheugen niet. **Alleen wat in GitHub staat, is gedeeld.**

| Waar | Wat staat er |
|---|---|
| `AGENTS.md` | Werkwijze, architectuur, valkuilen. Voor beide assistenten; `CLAUDE.md` verwijst er alleen naar. |
| `README.md` | Wat de app doet, instellen, uitrollen. Lang: zoek de paragraaf die je nodig hebt. |
| `docs/besluiten.md` | Keuzes van Tije, geparkeerd werk en open punten. |
| Open pull requests | Waar nu aan gewerkt wordt. |

**Voor je begint**
1. Haal de nieuwste `main` op en maak daar een nieuwe branch van: `claude/<onderwerp>` of `codex/<onderwerp>`.
2. Bekijk de open pull requests, ook hun bestanden. Raakt er een dezelfde bestanden of gebruikt die al een migratienummer, meld dat dan aan Tije.
3. Lees `docs/besluiten.md`. Draai een besluit niet terug zonder dat Tije erom vraagt.
4. **Grotere opdracht? Maak hem vooraf zichtbaar.** Raakt het werk meerdere schermen of onderdelen, de database of beide repositories, open dan direct na de eerste kleine commit een concept-pull request. Zet erin: het doel, welke onderdelen je gaat wijzigen en welk migratienummer je gebruikt. Bouw daarna pas verder. Een kleine wijziging mag meteen als gewone pull request.

**Tijdens het werk**
- Eén onderwerp per branch en per pull request. Werk niet op een branch van de andere assistent, tenzij Tije vraagt om dat werk over te nemen.
- Nooit rechtstreeks naar `main` pushen en nooit force-pushen op andermans branch.
- Is `main` intussen gewijzigd, voeg `main` dan samen in je branch en draai de controles opnieuw.
- Stop je halverwege, laat dan een concept-pull request achter met: wat af is, wat nog moet, wat getest is.

**Afronden**
- Open een pull request en vul het sjabloon in. Schrijf erbij wat je *niet* hebt getest.
- **Samenvoegen naar `main` zet de app live. Dat gebeurt alleen na uitdrukkelijk akkoord van Tije voor die pull request.** Een opdracht om iets te bouwen is geen akkoord om samen te voegen.

**De andere assistent kijkt na bij database, beveiliging en de koppeling**
- Dit geldt voor een pull request die een van deze dingen wijzigt: het databaseschema, een migratie of bestaande gegevens; inloggen, rechten, sessies, sleutels, privacy of openbare pagina's; de koppeling tussen de twee apps. Andere pull requests hoeven niet te worden nagekeken. Twijfel je, laat het dan nakijken.
- De bouwer vult *Nakijken* in het sjabloon in en vraagt Tije om de andere assistent het nummer van de pull request te geven. De assistenten kunnen elkaar niet zelf oproepen.
- De nakijker leest de hele wijziging, draait de controles en wijzigt niets op de branch. Het oordeel komt als reactie op de pull request en begint met *Nagekeken door Claude Code* of *Nagekeken door Codex*, met de beoordeelde commit, wat is gecontroleerd en wat moet veranderen. Beide assistenten werken onder het GitHub-account van Tije, dus een formele goedkeuring in GitHub kan niet.
- Een gevonden beveiligingslek dat al live staat, meld je alleen aan Tije en niet in de reactie.
- De bouwer verwerkt de punten of legt uit waarom niet. Verandert daarna de code, dan kijkt de nakijker die wijziging ook na.
- Vraag Tije pas daarna om akkoord. Nakijken vervangt dat akkoord niet. Alleen Tije kan besluiten het nakijken over te slaan.

**Documentatie hoort bij de wijziging, in dezelfde pull request**
- Gedrag, scherm, instelling of limiet gewijzigd: pas de paragraaf in `README.md` aan. Verwijder wat niet meer klopt; zet er geen nieuwe versie naast.
- Beveiliging of privacy gewijzigd: pas ook de beveiligingstekst aan (wijnkelder: `SECURITY.md`; TJClaude: README, *Privacy en beveiliging*).
- Architectuur, opdrachten, migratieregels of uitrol gewijzigd: pas `AGENTS.md` aan.
- Tije maakt een blijvende keuze, parkeert iets of een open punt is klaar: pas `docs/besluiten.md` aan.
- Spreken code en documentatie elkaar tegen, dan geldt de code. Herstel de tekst en meld het.

**Taal en stijl**
- Antwoord Tije in het Nederlands, kort en feitelijk. Controleer beweringen; zeg het als iets een aanname is.
- Teksten in de app, documentatie, commits en pull requests zijn Nederlands. Volg de stijl van de bestaande code; geen nieuwe afhankelijkheden zonder reden.

**Deze repository is openbaar**
- Zet nooit sleutels, wachtwoorden, codes, e-mailadressen, gegevens uit de database of nog niet opgeloste beveiligingslekken in code, documentatie, commits, pull requests of logs. Meld een lek alleen aan Tije.
- Productiegeheimen staan in GitHub Actions en Cloudflare. Vraag er niet om en zet ze niet in een ontwikkelomgeving. Vervang `SESSION_SECRET` nooit.
- Voer zonder akkoord van Tije niets uit op productie: geen `wrangler deploy`, geen opdracht met `--remote`, geen handmatige start van een uitrol.

## Twee apps, één keten

| | Wijnproefnotities | Wijnkelder |
|---|---|---|
| Repository | `TJ-Strataig/TJClaude` | `TJ-Strataig/wijnkelder` |
| Doel | Wijn proeven, notities, groepen, delen | Voorraad, historie, drinkvensters, AI-sommelier |
| Adres | https://wijnproefnotities.app | https://wijnkelder.wijnproefnotities.app |
| Oud adres, blijft werken | `wijnnotities.pages.dev` | `tj-strataig.github.io/wijnkelder` |
| API | Worker `wijnapp-api`, TypeScript | Worker `wijnkelder-api`, JavaScript |
| Databasemigratie | Automatisch bij de uitrol | Met de hand, door Tije |

In de code en oudere teksten heet Wijnproefnotities ook *Wijnnotities* of *wijnapp*. De "Wijnkelder-app" en "de Sommelier" horen bij `wijnkelder`.

De apps praten via `/api/link/*` en `/api/links/*` van de wijnkelder. Wijzig je die koppeling, controleer dan altijd beide kanten:

| Onderdeel | TJClaude | wijnkelder |
|---|---|---|
| Koppel-API | `worker/src/cellar.ts` | `api/src/links.js`, `api/src/tastingSync.js` |
| Terugkeeradres, moet exact gelijk zijn | variabele `APP_URL` in GitHub + `#/wijnkelder-koppeling` | `WIJNNOTITIES_REDIRECT` in `api/wrangler.toml` |
| Adres van de andere app | `CELLAR_API_URL`, `CELLAR_APP_URL` in `worker/wrangler.toml` | `WIJNNOTITIES_URL` in `web/config.js` |

Zijn er wijzigingen in beide repositories nodig, maak dan twee pull requests die naar elkaar verwijzen en schrijf op welke eerst live moet. Meestal is dat de wijnkelder-API, die met de oude Wijnproefnotities moet blijven werken.

Passkeys horen bij een domein. Wijzig `APP_URL`, `ORIGIN` of `RP_ID` nooit zonder overleg: bestaande passkeys werken dan niet meer.
<!-- gedeeld:eind -->

## Architectuur van deze repository

```
web/                 Webapp (PWA): HTML, CSS en JavaScript, zonder bouwstap of externe bibliotheken
  js/app.js          routes en navigatie      js/views/   één bestand per scherm
  sw.js              service worker           config.js   adressen
api/                 Cloudflare Worker "wijnkelder-api"
  src/index.js       router en autorisatie    src/auth.js       passkeys, sessies, leden
  src/wines.js       wijnen en flessen        src/tenant.js     eigen wijnkelders
  src/ai.js          AI                       src/agent.js      Sommelier-chat
  src/links.js       koppelingen              src/mcp.js        connector voor Claude
  src/demo.js        openbare demo            schema.sql        volledig databaseschema
  migrations/        D1-migraties             test/             tests
  evals/             vragen aan de echte AI (kost tegoed)
```

- **Oorspronkelijk huishouden:** gegevens in D1 (`wijnkelder`), foto's in R2 (`wijnkelder-fotos`).
- **Eigen wijnkelders van genodigden:** elk een eigen SQLite-database in een Durable Object. `env.DB` is de database van het eigen huishouden; accounts, sessies en koppelingen staan centraal en lees je met `gdb(env)`.

## Controleren

Node 24 is verplicht; op Node 22 mislukken er tientallen tests zonder dat er iets kapot is.

```bash
cd api
npm ci
npm test
npm run check:worker   # bundelt lokaal, publiceert niets
```

Is alleen een oudere Node beschikbaar: `npx --yes node@24 "$(command -v npm)" test`.

Op elke pull request naar `main` draait de verplichte controle `check` met dezelfde stappen. Voeg bij nieuw gedrag een test toe. Bekijk schermwijzigingen op telefoonbreedte, in licht en donker. De AI-testset (label `ai-test`) kost tegoed: alleen na akkoord van Tije.

## Database

**Migraties lopen hier niet automatisch mee. Tije voert ze zelf uit in de D1-console van Cloudflare.**

Bij een schemawijziging horen, in dezelfde pull request:
1. `api/migrations/NNNN_naam.sql` met het eerstvolgende vrije nummer, ook gerekend met open pull requests.
2. Dezelfde wijziging in `api/schema.sql`.
3. `cd api && node scripts/tenant-schema.mjs`, dat `src/tenantSchema.js` opnieuw maakt. Is een nieuwe tabel centraal (accounts, koppelingen), zet hem dan eerst in `GLOBAL_TABLES` in dat script.
4. Wijzigt een tabel in de eigen wijnkelders: verhoog `TENANT_SCHEMA_VERSION` en vul `TENANT_MIGRATIONS` aan in `src/tenant.js`. Die loopt wel automatisch mee.
5. README, *Migratievolgorde en Actions*: wat het bestand doet, of het twee keer mag draaien, en of het vóór of na de uitrol moet.

Maak de API bij voorkeur zo dat alles blijft werken zolang de migratie nog niet is uitgevoerd. Zet in de pull request de volledige SQL en het moment van uitvoeren. Ga er nooit van uit dat een migratie is uitgevoerd; vraag het aan Tije. Wijzig nooit een migratie die al op `main` staat.

## Uitrol

Samenvoegen naar `main` start `.github/workflows/deploy.yml` als er iets wijzigt in `api/`, `web/` of `.github/workflows/`: controles, dan de API, dan de webapp op beide adressen. Alleen documentatie wijzigen rolt niets uit. API en webapp gaan niet tegelijk live, dus een nieuwe API moet met de vorige webapp blijven werken. Controleer daarna of de workflow is geslaagd.

## Valkuilen

- **Versienummer van de webapp:** `wijnkelder-shell-vN` in `web/sw.js` en `app.css?v=N` in `web/sw.js` en `web/index.html` moeten gelijk zijn. Verhoog N als `app.css` wijzigt. Twee open pull requests botsen hier vaak: neem bij het samenvoegen het hoogste nummer plus één.
- Een nieuw bestand in `web/js/` hoort ook in de lijst `SHELL` in `web/sw.js`.
- Er is één ontwerp, *Galerij*, in licht en donker. Nieuwe tabbladbalken krijgen `scrollHint` uit `web/js/tabs.js`.
- `api/src/drinkStatus.js` en de drinkstatus in `web/js/util.js` moeten dezelfde uitkomst geven.
- Nieuwe API-routes zijn in de demo dicht. Hoort een scherm in de demo, voeg de leesroute dan toe aan `READS` in `api/src/demo.js`.
- Teksten die genodigden zien, noemen het oorspronkelijke huishouden niet. Een test bewaakt dat.
- D1 en Durable Objects weigeren een `LIKE`-patroon van meer dan 50 bytes. Een patroon met een gebruikers-id zit daar snel aan; vergelijk dan met `substr`. De testdatabase bootst deze grens na.
- AI verandert nooit zelf gegevens; de gebruiker bevestigt eerst. Prijzen per model staan in `api/src/aiCost.js`.
- Bewaar `api/wrangler.toml` als UTF-8 zonder BOM.
