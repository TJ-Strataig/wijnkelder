// Drinkplan voor 3, 6 of 12 maanden. Het plan wordt steeds opnieuw berekend uit de actuele voorraad en nergens opgeslagen.
import { scrollHint } from '../tabs.js';
import { el, clear } from '../util.js';
import { api } from '../api.js';
import { loadWines, invalidateWines } from '../data.js';
import { PLAN_MONTHS, buildPlan, usualPace } from '../drinkPlan.js';
import { drinkRow } from '../drinkRow.js';

const KEY = 'wijnkelder.plan';
const MAX_PACE = 30;
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
const save = (value) => { try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* optioneel */ } };
const clamp = (n) => Math.min(MAX_PACE, Math.max(1, Math.round(n) || 1));
const monthName = ({ year, month }) => new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
const bottles = (n) => `${n} ${n === 1 ? 'fles' : 'flessen'}`;

export async function render(main) {
  main.append(el('h1', { text: 'Drinkplan' }));
  const choice = saved();
  let months = PLAN_MONTHS.includes(choice.months) ? choice.months : 3;
  // Altijd verse voorraad: een plan met een fles die er niet meer ligt is niets waard.
  const [first, stats] = await Promise.all([loadWines({ force: true }), api.get('/api/stats').catch(() => null)]);
  let wines = first;
  const usual = usualPace(stats?.consumedPerMonth);
  let pace = clamp(choice.pace || usual || 4);

  const tabs = el('div', { class: 'tabs', role: 'group', 'aria-label': 'Periode' });
  const paceText = el('strong', { 'aria-live': 'polite' });
  const step = (by, label, text) => el('button', { class: 'btn ghost sm', type: 'button', 'aria-label': label, text, onClick: () => { pace = clamp(pace + by); changed(); } });
  const out = el('div');
  const buttons = PLAN_MONTHS.map((n) => {
    const b = el('button', { type: 'button', text: `${n} maanden`, onClick: () => { months = n; changed(); } });
    tabs.append(b);
    return [n, b];
  });
  scrollHint(tabs);
  main.append(tabs, el('div', { class: 'row plan-pace' }, step(-1, 'Minder flessen per maand', '−'), paceText, step(1, 'Meer flessen per maand', '+'),
    usual ? el('span', { class: 'muted small', text: `Jullie dronken de laatste drie maanden gemiddeld ${usual} per maand.` }) : null), out);

  function changed() { save({ months, pace }); draw(); }
  async function reload() { invalidateWines(); wines = await loadWines({ force: true }); draw(); }
  function draw() {
    for (const [n, b] of buttons) { b.classList.toggle('active', n === months); b.setAttribute('aria-pressed', String(n === months)); }
    paceText.textContent = `${bottles(pace)} per maand`;
    clear(out);
    const plan = buildPlan(wines, { months, perMonth: pace });
    if (!plan.months.some((m) => m.wines.length)) {
      out.append(el('p', { class: 'muted', text: 'Er liggen geen flessen met een drinkvenster dat in deze periode past.' }));
    } else {
      const over = plan.due - plan.duePlanned;
      out.append(el('p', { text: !plan.due ? 'In deze periode loopt geen enkel drinkvenster af. Het plan toont wat nu op dronk is.'
        : over > 0 ? `${bottles(plan.due)} ${plan.due === 1 ? 'is' : 'zijn'} al over het drinkvenster of ${plan.due === 1 ? 'gaat' : 'gaan'} er in deze periode overheen. In dit tempo ${over === 1 ? 'blijft er 1' : `blijven er ${over}`} liggen; met ${bottles(plan.neededPace)} per maand komt alles aan de beurt.`
          : `Alle ${bottles(plan.due)} waarvan het drinkvenster al voorbij is of in deze periode afloopt, staan in het plan.` }));
      plan.months.forEach((m, i) => {
        if (!m.wines.length) return;
        out.append(el('section', { class: 'plan-month' }, el('h2', { text: monthName(m) }),
          el('div', { class: 'now-list' }, m.wines.map((w) => drinkRow(w, { open: i === 0 ? reload : null, now: new Date(m.year, m.month, 1) })))));
      });
    }
    if (plan.withoutWindow) out.append(el('p', { class: 'muted small', text: `${plan.withoutWindow} ${plan.withoutWindow === 1 ? 'wijn heeft' : 'wijnen hebben'} geen drinkvenster en ${plan.withoutWindow === 1 ? 'doet' : 'doen'} niet mee.` }));
    out.append(el('p', { class: 'muted small', text: 'Het plan rekent met voorraad en drinkvensters, zonder AI, en past zich aan zodra je een fles opent.' }));
  }
  draw();
}
