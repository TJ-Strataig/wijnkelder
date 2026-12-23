// Koppelen met Wijnnotities: het ingelogde lid geeft met de eigen passkey-sessie toestemming.
// De wijnkelder-API controleert app, terugkeeradres en PKCE; deze pagina toont alleen wat er gedeeld wordt.
import { el, toast } from '../util.js';
import { api, session } from '../api.js';
import { confirmPasskey } from '../auth.js';

const APPS = { wijnnotities: 'Wijnnotities' };
const B64URL = /^[A-Za-z0-9_-]+$/;

export async function render(main, { query, navigate }) {
  main.append(el('h1', { text: 'App koppelen' }));
  const params = {
    client: query.get('client'), redirect_uri: query.get('redirect_uri') || '', state: query.get('state') || '',
    code_challenge: query.get('code_challenge') || '', code_challenge_method: query.get('code_challenge_method') || '',
  };
  const app = Object.hasOwn(APPS, params.client) ? APPS[params.client] : null;
  let host = null;
  try { host = new URL(params.redirect_uri).host; } catch { host = null; }
  if (!app || !host || !B64URL.test(params.state) || !B64URL.test(params.code_challenge)) {
    main.append(el('div', { class: 'card' }, el('p', { text: 'Deze koppellink is onvolledig of ongeldig. Start het koppelen opnieuw vanuit Wijnnotities (Profiel → Koppel met wijnkelder).' })));
    return;
  }
  const allow = el('button', { class: 'btn gold', type: 'button', text: `${app} toestaan` });
  const deny = el('button', { class: 'btn ghost', type: 'button', text: 'Niet koppelen' });
  main.append(el('div', { class: 'card stack' },
    el('h2', { style: { marginTop: 0 }, text: `${app} wil koppelen met de wijnkelder` }),
    el('p', { text: `Je bent ingelogd als ${session.user?.name || 'onbekend'}. Na toestemming kan ${app} namens jou:` }),
    el('ul', {},
      el('li', { text: 'de wijnen in de kelder bekijken (naam, wijnhuis, jaargang, herkomst, druiven, aantal flessen) met hun etiketfoto;' }),
      el('li', { text: 'je eigen proefnotities uit de wijnkelder overzetten;' }),
      el('li', { text: 'na het proeven, als jij dat bevestigt, flessen van een wijn naar de historie verplaatsen. Daarbij zie je per fles de plek in de kelder.' })),
    el('p', { class: 'small muted', text: `Aankoopprijzen, geschatte waarde, eigen notities en beheer gaan niet mee. Je kunt de koppeling altijd intrekken onder Instellingen → Gekoppelde apps. Je bevestigt met je passkey en gaat daarna terug naar ${host}.` }),
    el('div', { class: 'row' }, allow, deny)));
  allow.addEventListener('click', async () => {
    allow.disabled = true; deny.disabled = true;
    try {
      const { redirect_url: url } = await api.post('/api/links/authorize', { ...params, confirm: await confirmPasskey() });
      location.href = url;
    } catch (e) {
      toast(e.message, 'error');
      allow.disabled = false; deny.disabled = false;
    }
  });
  deny.addEventListener('click', () => { toast('Niet gekoppeld'); navigate('/kelder'); });
}
