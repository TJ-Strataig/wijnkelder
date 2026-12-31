# Besluiten en open punten: Wijnkelder

Voor Claude Code en Codex. Kort houden: één regel per punt, met datum en pull request. Verwijder wat achterhaald is. Deze repository is openbaar: geen persoonlijke gegevens of open beveiligingspunten.

## Besluiten van Tije

- **Eigen wijnkelders** (21-12-2026, #29): alleen op uitnodiging van de hoofdbeheerder, elk volledig gescheiden, met een eigen passkey.
- **Eén ontwerp** (22-12-2026, #49): alleen Galerij, licht en donker.
- **Demo** (22-12-2026, #56): alles zichtbaar, niets te wijzigen; dicht na drie foute pincodes.
- **Genodigden** zien nergens de namen van het oorspronkelijke huishouden (23-12-2026, #57).
- **Wijn kopen** (23-12-2026, #58): eerst Hein Post, Barrel en Henri Bloem, pas daarna andere winkels.
- **Onderste menu** (23-12-2026, #60): laag en compact; hoogte via `--nav-h`.
- **AI-modellen** (23-12-2026, #62): alleen 5.6-modellen. Gebruikers standaard Sonnet, Opus tot en met effort gemiddeld; de hoofdbeheerder kiest vrij.
- **AI-kosten** (29-12-2026, #72): begrensd door een dagbudget ($ 3 samen) en een dagbedrag per persoon ($ 1), niet door aantallen per dag. Wel een uurlimiet.
- **Kelderlocatie** (23-12-2026, #67): per fles te kiezen uit *Rekken & vakken*.
- **Nieuw adres** (24-12-2026, #70): `wijnkelder.wijnproefnotities.app`; het oude adres blijft bestaan voor wie nog moet overstappen.
- **Limieten van de connector** (22-12-2026, #37): niet verhogen zolang de database op het gratis plan van Cloudflare staat (5 miljoen gelezen rijen per dag).

## Stand van de database

- Laatste migratie die Tije heeft uitgevoerd: `0018_deellinks.sql` (bevestigd 31-12-2026). Werk deze regel bij zodra Tije een nieuwe bevestigt.

## Geparkeerd

- **#64**, kurk met het aantal gedronken flessen: op verzoek van Tije gesloten zonder samenvoegen (31-12-2026). Beide ontwerpen bevielen niet. De branch `claude/project-thread-y391ud` blijft bewaard. Vraagt Tije er weer om, vraag dan eerst wat er niet beviel.

## Open punten

- De AI-testset heeft nog nooit met de echte AI gedraaid (stand 30-12-2026); daarvoor is het secret `AI_TEST_KEY` nodig.
