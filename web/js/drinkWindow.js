// Bron en zekerheid van het drinkvenster (window_source, window_confidence, window_at, window_confirmed_at/by).
import { fmtDate } from './util.js';

export const WINDOW_FIELDS = ['drink_from', 'peak_from', 'peak_until', 'drink_until'];
export const windowYears = (w) => WINDOW_FIELDS.map((f) => w[f] ?? null);

const SOURCES = { ai: 'AI', manual: 'zelf ingevuld', producer: 'wijnhuis' };

/** Korte bronvermelding, bijv. "AI · zekerheid middel"; null zonder drinkvenster of zonder de kolommen in de database. */
export function windowSourceShort(w) {
  if (w.window_source === undefined || windowYears(w).every((y) => y === null)) return null;
  return [SOURCES[w.window_source] || 'bron onbekend', w.window_confidence && `${w.window_source ? '' : 'AI-'}zekerheid ${w.window_confidence}`, w.window_confirmed_at && w.window_source !== 'manual' ? 'bevestigd' : null].filter(Boolean).join(' · ');
}

/** Volledige regel voor de wijnpagina. */
export function windowSourceText(w) {
  const short = windowSourceShort(w);
  if (!short) return null;
  const by = w.window_confirmed_by_name ? ` door ${w.window_confirmed_by_name}` : '';
  const source = [SOURCES[w.window_source] || 'onbekend', w.window_confidence && `${w.window_source ? '' : 'AI-'}zekerheid ${w.window_confidence}`, w.window_source && w.window_at && fmtDate(w.window_at)].filter(Boolean).join(' · ');
  return `Bron: ${source}${w.window_confirmed_at ? ` · bevestigd${by} op ${fmtDate(w.window_confirmed_at)}` : ''}`;
}
