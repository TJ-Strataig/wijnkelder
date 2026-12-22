// Eén regel voor de drinkstatus, gebruikt door statistieken, Sommelier, meldingen en de Claude-koppeling.
// De webapp heeft dezelfde regel in web/js/util.js (die kan niet uit api/ importeren); api/test/drink-status.test.mjs houdt ze gelijk.
//
// Volgorde: voorbij het venster → nog te jong → venster sluit dit of volgend jaar → in het hoogtepunt → anders drinkbaar.
// "Snel drinken" gaat voor "op z'n best": wat bijna afloopt, moet als eerste opvallen.
export const DRINK_STATUS_LABELS = {
  over_hoogtepunt: 'Over hoogtepunt',
  snel_drinken: 'Snel drinken',
  op_zijn_best: 'Nu op z\'n best',
  kan_nu: 'Kan nu gedronken worden',
  te_jong: 'Te jong',
  onbekend: 'Drinkvenster onbekend',
};
export const DRINK_STATUSES = Object.keys(DRINK_STATUS_LABELS);

// Het jaar in Nederland, zodat de status niet pas een uur na middernacht verspringt.
export const currentYear = (now = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Amsterdam', year: 'numeric' }).format(now));

export function drinkStatus(w, year = currentYear()) {
  const from = w.drink_from || w.peak_from, until = w.drink_until || w.peak_until;
  if (!from && !until) return 'onbekend';
  if (until && until < year) return 'over_hoogtepunt';
  if (from && from > year) return 'te_jong';
  if (until && until <= year + 1) return 'snel_drinken';
  if ((w.peak_from || w.peak_until) && (w.peak_from || from || 0) <= year && (w.peak_until || until || 9999) >= year) return 'op_zijn_best';
  return 'kan_nu';
}
