import { el, clear } from './util.js';

/** Zet een onderdeel van een schuivende balk in het midden. */
export function centerTab(bar, item) {
  if (item && bar.scrollWidth > bar.clientWidth) bar.scrollLeft = item.offsetLeft - (bar.clientWidth - item.offsetWidth) / 2;
}

/**
 * Toont een vervaging met pijl aan elke kant waar een balk nog onderdelen buiten beeld heeft.
 * Aanroepen nadat de onderdelen zijn toegevoegd. De pijlen zijn een extraatje voor aanraken en muis:
 * met toetsenbord of schermlezer zijn alle onderdelen al bereikbaar.
 */
export function scrollHint(bar) {
  if (typeof ResizeObserver !== 'function') return;
  const items = [...bar.children];
  const arrow = (side, direction) => el('span', { class: `tabs-more ${side}`, 'aria-hidden': 'true', onClick: () => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    bar.scrollBy({ left: direction * bar.clientWidth * 0.7, behavior: calm ? 'auto' : 'smooth' });
  } });
  const left = arrow('left', -1), right = arrow('right', 1);
  bar.prepend(left);
  bar.append(right);
  const update = () => {
    const rest = bar.scrollWidth - bar.clientWidth;
    left.classList.toggle('on', bar.scrollLeft > 4);
    right.classList.toggle('on', rest - bar.scrollLeft > 4);
  };
  bar.addEventListener('scroll', update, { passive: true });
  bar.addEventListener('click', (e) => centerTab(bar, items.find((item) => item.contains(e.target))));
  let placed = false;
  const observer = new ResizeObserver(() => {
    if (!placed && bar.clientWidth) { placed = true; centerTab(bar, items.find((item) => item.classList.contains('active'))); }
    update();
  });
  for (const node of [bar, ...items]) observer.observe(node);
}

export async function renderTabs(main, { path, query, tabs, param = 'tab' }) {
  const selected = tabs.some((tab) => tab.key === query.get(param)) ? query.get(param) : tabs[0].key;
  const bar = el('div', { class: 'tabs' });
  const body = el('div');
  const panels = new Map();
  const buttons = new Map();
  main.append(bar, body);

  for (const tab of tabs) {
    const button = el('button', { type: 'button', onClick: async () => {
      const params = new URLSearchParams(window.location.hash.split('?')[1] || '');
      params.set(param, tab.key);
      window.history.replaceState(null, '', `#${path}?${params}`);
      await show(tab);
    } }, tab.label);
    buttons.set(tab.key, button);
    bar.append(button);
  }
  scrollHint(bar);

  async function show(tab, retry = false) {
    for (const [key, button] of buttons) {
      button.classList.toggle('active', key === tab.key);
      button.setAttribute('aria-pressed', String(key === tab.key));
    }
    centerTab(bar, buttons.get(tab.key));
    clear(body);
    if (!retry && panels.has(tab.key)) {
      body.append(panels.get(tab.key));
      return;
    }
    // Keep inactive forms detached: drafts survive without duplicate datalist IDs in the page.
    const panel = el('div');
    if (tab.retain !== false) panels.set(tab.key, panel);
    const loading = el('p', { class: 'muted small', text: 'Laden...' });
    const content = el('div');
    panel.append(loading, content);
    body.append(panel);
    try {
      await tab.render(content);
      loading.remove();
    } catch (e) {
      clear(panel);
      panel.append(el('p', { class: 'muted', role: 'alert', text: `Laden mislukt: ${e.message}` }),
        el('button', { class: 'btn secondary sm', type: 'button', text: 'Opnieuw proberen', onClick: () => show(tab, true) }));
    }
  }

  await show(tabs.find((tab) => tab.key === selected));
}
