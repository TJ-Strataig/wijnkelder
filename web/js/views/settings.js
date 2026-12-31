// Instellingen: eigen passkeys, uitloggen, export.
import { el, clear, field, input, select, checkbox, modal, confirmDialog, toast, fmtDateTime, download } from '../util.js';
import { api, session } from '../api.js';
import { startAddPasskey, finishAddPasskey, confirmPasskey, logout, logoutEverywhere, deviceLabel } from '../auth.js';
import { renderTabs } from '../tabs.js';
import { render as renderAdmin } from './admin.js';
import { fillEffortSelect, EFFORT_HINT, effortName, resetAiSettings, modelName } from '../aiReview.js';
import { WIJNNOTITIES_URL } from '../../config.js';

const COST_LABELS = {
  chat: 'Vraag aan de Sommelier', winkelzoeken: 'Zoeken bij wijnwinkels (per ronde)', check: 'AI-check', etiket: 'Etiket herkennen', aanvullen: 'Wijn aanvullen',
  prijs: 'Prijsindicatie', gerecht: 'Wijn bij een gerecht', gerechten: 'Gerechten bij een wijn', vanavond: 'Vanavond', etentje: 'Etentje', wijnkaart: 'Wijnkaart lezen',
  winkelscan: 'In de winkel', wijnhuis: 'Wijnhuisprofiel', import: 'Excel-import en foto\'s koppelen', nieuws: 'Wijnnieuws', test: 'Verbinding testen',
};
// Kleine bedragen met drie decimalen, anders lijkt een losse actie gratis.
const dollars = (v) => `$\u00a0${v.toFixed(v > 0 && v < 0.1 ? 3 : 2).replace('.', ',')}`;

export async function render(main, context) {
  if (context.query.get('tab') === 'admin' && session.user?.role !== 'admin') {
    toast('Alleen voor beheerders', 'error');
    return context.navigate('/instellingen');
  }
  main.append(el('h1', { text: 'Instellingen' }));
  const tabs = [{ key: 'personal', label: 'Persoonlijk & app', render: (body) => personalView(body, context) }];
  if (session.user?.role === 'admin') tabs.push({ key: 'admin', label: 'Beheer', render: renderAdmin });
  return renderTabs(main, { path: '/instellingen', query: context.query, tabs });
}

async function personalView(main, { navigate }) {
  const user = session.user;
  const who = el('p', { class: 'muted', text: `Ingelogd als ${user?.name} (${session.demo ? 'bezoeker, alleen kijken' : user?.role === 'admin' ? 'beheerder' : 'lid'})` });
  main.append(who);
  api.get('/api/auth/me').then(({ user: me }) => { if (me?.household) who.textContent += ` · ${me.household}`; }).catch(() => {});

  // Passkeys
  const pk = el('div', { class: 'card', id: 'passkeys-card' });
  main.append(pk);
  async function loadPasskeys() {
    clear(pk);
    pk.append(el('div', { class: 'row between' }, el('h2', { style: { margin: 0 }, text: 'Mijn passkeys' }),
      el('button', { class: 'btn secondary sm', type: 'button', text: '＋ Passkey voor dit apparaat', onClick: () => {
        const label = input({ value: deviceLabel(), maxlength: 60 });
        modal({ title: 'Passkey toevoegen', body: el('div', {}, el('p', { class: 'small muted', text: 'Voeg een passkey toe voor het apparaat waarop je nu werkt, zodat je hier ook kunt inloggen. Bevestig eerst met een passkey die je al hebt (bijvoorbeeld op je telefoon, via de QR-code).' }), field('Naam van het apparaat', label)),
          actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Bevestigen', class: 'gold', onClick: async () => {
            const started = await startAddPasskey();
            modal({ title: 'Nieuwe passkey maken', body: el('p', { text: `Bevestigd. Maak nu de passkey voor "${label.value || deviceLabel()}".` }),
              actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Passkey maken', class: 'gold', onClick: async () => { await finishAddPasskey(started, label.value); toast('Passkey toegevoegd', 'ok'); loadPasskeys(); } }] });
          } }] });
      } })));
    pk.append(el('p', { class: 'small muted', text: 'Passkeys zijn gekoppeld aan je apparaat (of gesynchroniseerd via iCloud-sleutelhanger / Google Wachtwoordmanager). Voeg op elk apparaat waarop je wilt inloggen een passkey toe, of log in via je telefoon met een QR-code.' }));
    const { passkeys } = await api.get('/api/auth/passkeys');
    for (const p of passkeys) {
      pk.append(el('div', { class: 'row between', style: { padding: '0.4rem 0', borderBottom: '1px solid var(--line)' } },
        el('div', {}, el('strong', { text: p.label || 'Passkey' }), el('div', { class: 'small muted', text: `${p.backed_up ? 'Gesynchroniseerd' : 'Alleen dit apparaat'} · aangemaakt ${fmtDateTime(p.created_at)}${p.last_used_at ? ` · laatst gebruikt ${fmtDateTime(p.last_used_at)}` : ''}` })),
        el('button', { class: 'btn ghost sm', type: 'button', text: 'Verwijderen', disabled: passkeys.length <= 1, onClick: async () => {
          if (!(await confirmDialog('Passkey verwijderen', `"${p.label}" verwijderen? Je kunt daarmee niet meer inloggen op dat apparaat.`, { okLabel: 'Verwijderen', danger: true }))) return;
          try { await api.del(`/api/auth/passkeys/${encodeURIComponent(p.id)}`); toast('Passkey verwijderd'); loadPasskeys(); } catch (e) { toast(e.message, 'error'); }
        } })));
    }
  }
  loadPasskeys();

  // Gekoppelde apps (Wijnnotities)
  const lk = el('div', { class: 'card', id: 'links-card' });
  main.append(lk);
  async function loadLinks() {
    clear(lk);
    lk.append(el('h2', { style: { marginTop: 0 }, text: 'Gekoppelde apps' }),
      el('p', { class: 'small muted', text: 'Wijnnotities kan met jouw toestemming de kelderlijst en etiketfoto\'s lezen, je eigen oude proefnotities overzetten en na het proeven flessen naar de historie verplaatsen. Koppelen start je in Wijnnotities via Profiel → Koppel met wijnkelder.' }));
    lk.append(notesRequestBlock());
    let links = [];
    try { ({ links } = await api.get('/api/links')); } catch (e) { lk.append(el('p', { class: 'small muted', text: e.message })); return; }
    if (!links.length) lk.append(el('p', { class: 'small', text: 'Geen gekoppelde apps.' }));
    for (const l of links) {
      lk.append(el('div', { class: 'row between', style: { padding: '0.4rem 0', borderBottom: '1px solid var(--line)' } },
        el('div', {}, el('strong', { text: l.app }), el('div', { class: 'small muted', text: `Gekoppeld ${fmtDateTime(l.created_at)}${l.last_used_at ? ` · laatst gebruikt ${fmtDateTime(l.last_used_at)}` : ''}` })),
        el('div', { class: 'row', style: { gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' } },
          (l.client === 'claude' || l.client === 'claude-rw') ? claudeWriteButton(l) : null,
          el('button', { class: 'btn ghost sm', type: 'button', text: 'Intrekken', onClick: async () => {
            if (!(await confirmDialog('Koppeling intrekken', `${l.app} heeft daarna geen toegang meer tot de wijnkelder.`, { okLabel: 'Intrekken', danger: true }))) return;
            try { await api.del(`/api/links/${encodeURIComponent(l.id)}`); toast('Koppeling ingetrokken'); loadLinks(); } catch (e) { toast(e.message, 'error'); }
          } }))));
    }
    lk.append(el('h3', { text: 'Claude (connector)' }),
      el('p', { class: 'small muted', text: 'Praat in de Claude-app over jullie kelder: Claude kan wijnen zoeken, details en proefnotities lezen en de historie bekijken. Met een sleutel "lezen en wijzigen" kan Claude ook wijnen toevoegen (tot 50 tegelijk), flessen afboeken en terugzetten, en wijngegevens bewerken; verwijderen kan niet. Je maakt hier een persoonlijke sleutel die je in Claude invult; zonder die sleutel heeft niemand toegang.' }),
      el('div', { class: 'row', style: { gap: '0.5rem', flexWrap: 'wrap' } },
        el('button', { class: 'btn secondary sm', type: 'button', text: '🔗 Koppel met Claude (alleen lezen)', onClick: () => createClaudeKey(false) }),
        el('button', { class: 'btn secondary sm', type: 'button', text: '✏️ Koppel met Claude (lezen en wijzigen)', onClick: () => createClaudeKey(true) })));
  }
  loadLinks();

  // Eigen wijnkelder zonder proefnotitie-account: aanvragen, wachten op goedkeuring, of nog koppelen.
  function notesRequestBlock() {
    const box = el('div', { id: 'notes-request', class: 'stack', style: { marginBottom: '0.8rem' } });
    const request = (label, cls) => el('button', { class: cls, type: 'button', text: label, onClick: async (e) => {
      const btn = e.currentTarget;
      if (!(await confirmDialog('Proefnotitieomgeving aanvragen',
        'Je gaat naar Wijnproefnotities en maakt daar een account aan. De beheerder beoordeelt je aanvraag; bij goedkeuring krijg je een mail. Wijnproefnotities krijgt nu alleen je naam in de wijnkelder te zien, niet je wijnen.',
        { okLabel: 'Naar Wijnproefnotities' }))) return;
      btn.disabled = true;
      try { location.href = (await api.post('/api/links/notes-request')).url; } catch (err) { toast(err.message, 'error'); }
      btn.disabled = false;
    } });
    api.get('/api/links/notes-request').then(({ status }) => {
      if (status === 'none') {
        box.append(el('p', { class: 'small', text: 'Nog geen toegang tot Wijnproefnotities? Vraag een eigen proefnotitieomgeving aan, gekoppeld aan jouw wijnkelder.' }),
          el('div', {}, request('Proefnotitieomgeving aanvragen', 'btn gold sm')));
      } else if (status === 'pending') {
        box.append(el('p', { class: 'small' }, el('span', { class: 'badge warn', text: 'Aangevraagd' }), ' Bevestig je e-mailadres en stel de extra inlogstap (2FA) in als je dat nog niet deed. Daarna beoordeelt de beheerder je aanvraag; bij goedkeuring krijg je een mail.'),
          el('div', {}, request('Opnieuw aanvragen', 'btn ghost sm')));
      } else if (status === 'approved') {
        box.append(el('p', { class: 'small' }, el('span', { class: 'badge ok', text: 'Account gereed' }), ' Log in bij Wijnproefnotities en kies Profiel → Koppel met wijnkelder.'),
          el('div', { class: 'row', style: { gap: '0.4rem', flexWrap: 'wrap' } },
            el('a', { class: 'btn gold sm', href: `${WIJNNOTITIES_URL}#/profiel`, target: '_blank', rel: 'noopener', text: 'Wijnproefnotities openen ↗' }),
            request('Account verwijderd? Opnieuw aanvragen', 'btn ghost sm')));
      }
    }).catch(() => {}); // zonder status geen blok; de rest van de kaart werkt gewoon
    return box;
  }

  // Bestaande Claude-sleutel: wijzigen toestaan of terug naar alleen lezen. De sleutel in Claude blijft dezelfde.
  function claudeWriteButton(l) {
    const write = l.client === 'claude';
    return el('button', { class: 'btn ghost sm', type: 'button', text: write ? '✏️ Wijzigen toestaan' : '👁 Alleen lezen maken', onClick: async () => {
      const ok = await confirmDialog(write ? 'Wijzigen toestaan' : 'Alleen lezen maken', write
        ? 'Claude kan met deze sleutel dan ook wijnen toevoegen (tot 50 tegelijk), flessen afboeken, een afboeking terugdraaien en wijngegevens bewerken, op jouw naam; elke wijziging staat in het activiteitenlog met "via Claude". Verwijderen kan niet. De sleutel in Claude blijft dezelfde. In Claude kun je per tool instellen of Claude eerst om toestemming vraagt.'
        : 'Claude kan met deze sleutel daarna alleen nog lezen. De sleutel in Claude blijft dezelfde.',
      { okLabel: write ? 'Wijzigen toestaan' : 'Alleen lezen maken' });
      if (!ok) return;
      try { await api.post(`/api/links/${encodeURIComponent(l.id)}/claude-write`, { write, ...(write ? { confirm: await confirmPasskey() } : {}) }); toast(write ? 'Claude mag nu ook wijzigen' : 'Claude mag nu alleen lezen', 'ok'); loadLinks(); } catch (e) { toast(e.message, 'error'); }
    } });
  }

  async function createClaudeKey(write) {
    const ok = await confirmDialog(write ? 'Koppelen met Claude (lezen en wijzigen)' : 'Koppelen met Claude (alleen lezen)',
      'Er wordt een sleutel gemaakt waarmee Claude de kelder kan lezen: wijnen, flessen (met prijs en locatie), proefnotities, historie en wijnhuizen. '
      + (write ? 'Claude kan daarnaast wijnen toevoegen (tot 50 tegelijk), flessen afboeken, een afboeking terugdraaien en wijngegevens bewerken, op jouw naam; elke wijziging staat in het activiteitenlog met "via Claude". In Claude kun je per tool instellen of Claude eerst om toestemming vraagt. ' : '')
      + 'Wat Claude opvraagt, gaat naar Anthropic, net als de rest van je gesprek. Inloggegevens, gebruikers en AI-sleutels worden nooit gedeeld. Je kunt de sleutel hier altijd intrekken. Je bevestigt met je passkey.',
      { okLabel: 'Sleutel maken' });
    if (!ok) return;
    let r;
    try { r = await api.post('/api/links/claude', { write, confirm: await confirmPasskey() }); } catch (e) { toast(e.message, 'error'); return; }
    const copyField = (label, value) => {
      const inp = el('input', { readonly: true, value, 'aria-label': label, style: { fontFamily: 'ui-monospace, monospace', fontSize: '0.85rem' } });
      const btn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Kopiëren', onClick: async () => {
        try { await navigator.clipboard.writeText(value); toast(`${label} gekopieerd`, 'ok'); } catch { inp.select(); toast('Selecteer en kopieer de tekst handmatig', 'error'); }
      } });
      return el('div', { class: 'field' }, el('label', { text: label }), el('div', { class: 'row', style: { gap: '0.4rem', flexWrap: 'nowrap' } }, inp, btn));
    };
    modal({
      title: r.write ? 'Koppel met Claude (lezen en wijzigen)' : 'Koppel met Claude (alleen lezen)',
      body: el('div', { class: 'stack' },
        el('p', { class: 'badge warn', text: `De sleutel wordt maar één keer getoond. Deel hem met niemand: wie hem heeft, kan de kelder ${r.write ? 'lezen en wijzigen' : 'lezen'}.` }),
        copyField('Adres (URL)', r.mcp_url),
        copyField('Sleutel', r.token),
        el('ol', { class: 'small', style: { paddingLeft: '1.2rem', margin: 0 } },
          el('li', { text: 'Open claude.ai (of de Claude-app op de computer) → Customize → Connectors → + Add → Add custom connector.' }),
          el('li', { text: 'Naam: Wijnkelder. Plak het adres hierboven bij de URL.' }),
          el('li', { text: 'Kies bij Authentication "No sign-in" (niet "Sign in now").' }),
          el('li', { text: 'Bij Request headers → + Add header: naam X-API-Key, waarde: de sleutel. Opslaan.' }),
          el('li', { text: 'Zet de connector in een gesprek aan via de + knop → Connectors, en vraag bijvoorbeeld: "Welke rode wijn moet ik dit jaar opdrinken?"' })),
        el('p', { class: 'small muted', text: `Geldig tot ${fmtDateTime(r.expires_at)}. Intrekken kan onder Gekoppelde apps.` })),
      onClose: () => loadLinks(),
      actions: [{ label: 'Klaar', class: 'gold' }],
    });
  }

  // AI-sommelier (aanbieder, sleutel, model)
  const ai = el('div', { class: 'card' });
  main.append(ai);
  async function loadAi() {
    clear(ai);
    ai.append(el('h2', { style: { marginTop: 0 }, text: 'AI-sommelier' }));
    let data;
    try { data = await api.get('/api/ai/settings'); } catch (e) { ai.append(el('p', { class: 'badge bad', text: e.message })); return; }
    // Alleen de hoofdbeheerder beheert de AI-sleutel; die geldt voor alle wijnkelders.
    const canEdit = data.can_edit === true;
    const providers = data.providers;

    if (data.active) {
      const pv = providers[data.active.provider];
      const model = pv?.models.find((m) => m.id === data.active.model);
      ai.append(el('p', {}, el('span', { class: 'badge ok', text: 'Actief' }), ` ${pv?.label || data.active.provider} · `, el('code', { text: data.active.model }), data.active.effort ? ` · effort ${effortName(data.active.effort)}` : '', model ? el('span', { class: 'muted small', text: ` — ${model.label.split(' — ')[1] || ''}` }) : null));
      if (data.managed) {
        ai.append(el('p', { class: 'small muted', text: 'De AI wordt voor je verzorgd door de beheerder.' }));
      } else {
        ai.append(el('p', { class: 'small muted', text: data.active.source === 'settings'
          ? `Sleutel ${data.active.key_hint || ''} · ingesteld door ${data.active.updated_by || 'beheerder'} op ${fmtDateTime(data.active.updated_at)}`
          : 'Gebruikt de sleutel die op de server is geconfigureerd. De hoofdbeheerder kan hieronder een eigen sleutel instellen; die krijgt voorrang.' }));
      }
      ai.append(el('p', { class: 'small muted', text: canEdit
        ? 'Het model en de effort hieronder gelden alleen voor jou als hoofdbeheerder. Alle andere gebruikers werken met Sonnet 5.6 en kunnen bij de AI-check ook Opus 5.6 kiezen, met effort laag of gemiddeld.'
        : 'De app gebruikt voor jou Sonnet 5.6. Bij de AI-check kun je ook Opus 5.6 kiezen, met effort laag of gemiddeld.' }));
      if (canEdit) ai.append(el('p', { class: 'small muted', text: 'Deze sleutel geldt ook voor de eigen wijnkelders van genodigden (zij zien hem nooit). De kosten begrens je met het dagbudget en het bedrag per persoon bij AI-kosten.' }));
    } else {
      ai.append(el('p', {}, el('span', { class: 'badge warn', text: 'Niet ingesteld' }), ' Zonder AI-sleutel werken etiketherkenning, prijsindicaties en de AI-sommelier niet.'));
    }

    if (!canEdit) { ai.append(el('p', { class: 'small muted', text: 'Alleen de hoofdbeheerder kan de AI-instellingen wijzigen.' })); return; }

    const providerSel = select(Object.entries(providers).map(([k, v]) => [k, v.label]), { value: data.active?.provider || 'anthropic' });
    const modelSel = select([]);
    const effortSel = select([], { 'aria-label': 'Effort' });
    // Effort per model: bij wisselen van model toont de lijst de opgeslagen keuze voor dát model.
    function syncEffort() {
      const pv = providers[providerSel.value];
      const m = modelSel.value === '__custom' ? null : pv.models.find((x) => x.id === modelSel.value);
      const saved = data.active?.provider === providerSel.value ? data.active.efforts || {} : {};
      fillEffortSelect(effortSel, m, saved, { markDefault: false });
      const own = m?.default_effort && [...effortSel.options].find((o) => o.value === m.default_effort);
      if (own) own.textContent += ' · standaard van het model';
    }
    const customModel = input({ placeholder: 'Of typ een modelnaam, bijv. claude-sonnet-5-6', maxlength: 80 });
    const keyInput = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: data.active?.source === 'settings' && data.active.provider === providerSel.value ? 'Leeg laten = huidige sleutel behouden' : 'sk-ant-… of sk-…', maxlength: 300 });
    const showKey = el('button', { class: 'btn ghost sm', type: 'button', text: '👁', title: 'Sleutel tonen/verbergen', onClick: () => { keyInput.type = keyInput.type === 'password' ? 'text' : 'password'; } });
    const keyHelp = el('small', { class: 'muted' });

    function fillModels() {
      const pv = providers[providerSel.value];
      clear(modelSel);
      for (const m of pv.models) modelSel.append(el('option', { value: m.id, text: m.label }));
      modelSel.append(el('option', { value: '__custom', text: 'Anders (zelf invullen)…' }));
      const current = data.active?.provider === providerSel.value ? data.active.model : null;
      if (current && pv.models.some((m) => m.id === current)) modelSel.value = current;
      else if (current) { modelSel.value = '__custom'; customModel.value = current; }
      else modelSel.value = pv.models[0].id;
      customModel.hidden = modelSel.value !== '__custom';
      syncEffort();
      keyInput.placeholder = data.active?.source === 'settings' && data.active.provider === providerSel.value ? 'Leeg laten = huidige sleutel behouden' : (providerSel.value === 'anthropic' ? 'sk-ant-api03-…' : 'sk-…');
      keyHelp.textContent = providerSel.value === 'anthropic'
        ? 'Maak een sleutel aan op console.anthropic.com → API Keys. De sleutel wordt versleuteld op de server bewaard en is daarna niet meer uit te lezen.'
        : 'Maak een sleutel aan op platform.openai.com → API keys. De sleutel wordt versleuteld op de server bewaard.';
    }
    providerSel.addEventListener('change', fillModels);
    modelSel.addEventListener('change', () => { customModel.hidden = modelSel.value !== '__custom'; syncEffort(); if (!customModel.hidden) customModel.focus(); });
    fillModels();

    const saveBtn = el('button', { class: 'btn gold sm', type: 'button', text: 'Opslaan' });
    const testBtn = el('button', { class: 'btn secondary sm', type: 'button', text: 'Verbinding testen', disabled: !data.active });
    const removeBtn = el('button', { class: 'btn ghost sm', type: 'button', text: 'Sleutel verwijderen', hidden: data.active?.source !== 'settings' });
    const status = el('div', { class: 'small', style: { marginTop: '0.5rem' } });

    saveBtn.addEventListener('click', async () => {
      const model = modelSel.value === '__custom' ? customModel.value.trim() : modelSel.value;
      if (!model) return toast('Kies of typ een model', 'error');
      saveBtn.disabled = true;
      try {
        const m = providers[providerSel.value].models.find((x) => x.id === model);
        // Gelijk aan de standaard van het model = niets vastleggen (de API gebruikt dan zelf die standaard).
        const effort = effortSel.disabled || effortSel.value === m?.default_effort ? '' : effortSel.value;
        await api.put('/api/ai/settings', { provider: providerSel.value, model, effort, api_key: keyInput.value.trim() || null });
        resetAiSettings();
        toast('AI-instellingen opgeslagen', 'ok');
        await loadAi();
      } catch (e) { toast(e.message, 'error'); saveBtn.disabled = false; }
    });
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true; status.textContent = 'Testen…';
      try {
        const r = await api.post('/api/ai/test');
        status.textContent = `✅ Verbinding werkt: ${r.model} antwoordde in ${r.ms} ms${r.sample ? ` ("${r.sample}")` : ''}.`;
      } catch (e) { status.textContent = `❌ ${e.message}`; } finally { testBtn.disabled = false; }
    });
    removeBtn.addEventListener('click', async () => {
      if (!(await confirmDialog('Sleutel verwijderen', 'De opgeslagen AI-sleutel wordt gewist. AI-functies werken daarna alleen nog als er een sleutel op de server staat.', { okLabel: 'Verwijderen', danger: true }))) return;
      try { await api.del('/api/ai/settings'); toast('Sleutel verwijderd'); loadAi(); } catch (e) { toast(e.message, 'error'); }
    });

    ai.append(
      el('div', { class: 'form-grid', style: { marginTop: '0.8rem' } },
        field('Aanbieder', providerSel),
        field('Model', modelSel, { hint: 'Vision (foto-herkenning) vereist een model dat afbeeldingen begrijpt; alle bovenstaande modellen kunnen dat.' }),
        field('Effort', effortSel, { hint: `${EFFORT_HINT} Wordt per model bewaard en geldt voor al jouw AI-functies; bij de AI-check kies je hem per keer.` }),
        el('div', { class: 'full' }, customModel),
        el('div', { class: 'full' }, el('label', { class: 'field' }, el('span', { text: 'API-sleutel' }), el('div', { class: 'row' }, el('div', { class: 'grow' }, keyInput), showKey), keyHelp))),
      el('div', { class: 'row' }, saveBtn, testBtn, removeBtn),
      status,
      el('p', { class: 'small muted', style: { marginTop: '0.8rem' }, text: 'Tip: Claude Sonnet 5.6 is een goede balans tussen kwaliteit en kosten. Opus is krachtiger en duurder. Alle gebruikers gebruiken dezelfde sleutel; AI-gebruik is begrensd op 60 verzoeken per uur per persoon.' }));
  }

  // AI-kosten: ieder ziet de eigen kosten; de hoofdbeheerder ziet alle gebruikers en stelt het dagbudget in.
  const costs = el('div', { class: 'card ai-costs' });
  if (!session.demo) {
    main.append(costs);
    api.get('/api/ai/costs').then(drawCosts, (e) => costs.append(el('h2', { style: { marginTop: 0 }, text: 'AI-kosten' }), el('p', { class: 'badge bad', text: e.message })));
  }
  function costItems(items) {
    if (!items.length) return el('p', { class: 'small muted', text: 'Nog geen kosten gemeten.' });
    return el('div', { class: 'g-log' }, items.map((i) => el('div', { class: 'g-log-row' },
      el('div', {}, el('strong', { text: COST_LABELS[i.action] || i.action }), el('div', { class: 'small muted', text: `${modelName(i.model)} · ${i.times} keer${i.times ? `, gemiddeld ${dollars(i.usd / i.times)}` : ''}` })),
      el('span', { style: { whiteSpace: 'nowrap' }, text: dollars(i.usd) }))));
  }
  function drawCosts({ days, own, own_budget: ownBudget, all }) {
    clear(costs);
    costs.append(el('h2', { style: { marginTop: 0 }, text: all ? 'AI-kosten' : 'Mijn AI-kosten' }));
    if (all) {
      const budget = input({ type: 'number', min: all.budget_min, max: all.budget_max, step: '0.5', inputmode: 'decimal', value: String(all.budget) });
      const person = input({ type: 'number', min: all.person_min, max: all.budget_max, step: '0.1', inputmode: 'decimal', value: String(all.person) });
      const save = el('button', { class: 'btn sm', type: 'button', text: 'Budget opslaan', onClick: async () => {
        save.disabled = true;
        try { drawCosts(await api.put('/api/ai/budget', { usd: Number(budget.value), person: Number(person.value) })); toast('Budget opgeslagen', 'ok'); }
        catch (e) { toast(e.message, 'error'); save.disabled = false; }
      } });
      costs.append(
        el('p', {}, el('strong', { text: `Vandaag ${dollars(all.today)}` }), ` van ${dollars(all.budget)} · laatste ${days} dagen ${dollars(all.total)}`),
        el('h3', { text: 'Per gebruiker' }),
        ...all.users.map((u) => el('details', { style: { padding: '0.4rem 0' } },
          el('summary', {}, el('strong', { text: u.name }), ` · ${dollars(u.total)}`,
            el('div', { class: 'small muted', text: [u.household, u.disabled ? 'geblokkeerd' : null, `vandaag ${dollars(u.today)}`].filter(Boolean).join(' · ') })),
          costItems(u.items))),
        el('div', { class: 'form-grid' }, field('Dagbudget in dollars, iedereen samen', budget, { hint: 'Is het op, dan start er tot middernacht geen nieuwe AI-actie; een lopende actie wordt nog afgemaakt.' }),
          field('Dagbedrag in dollars per persoon', person, { hint: 'Zo kan niemand het hele budget opmaken. Geldt voor iedereen behalve jou.' })),
        el('div', { class: 'row' }, save));
    } else {
      costs.append(el('p', {}, el('strong', { text: `Vandaag ${dollars(own.today)}` }), `${ownBudget ? ` van ${dollars(ownBudget)}` : ''} · laatste ${days} dagen ${dollars(own.total)}`), costItems(own.items));
    }
    costs.append(el('p', { class: 'small muted', text: `Berekend uit het verbruik dat Anthropic bij elk antwoord meldt, tegen de prijzen van 23 december 2026.${all ? ' De Claude Console is leidend.' : ' Alleen jij en de hoofdbeheerder zien deze bedragen.'} Wijnproefnotities telt hier niet mee.` }));
  }
  loadAi();

  // Meldingen
  const nt = el('div', { class: 'card' });
  main.append(nt);
  async function loadNotif() {
    clear(nt);
    nt.append(el('h2', { style: { marginTop: 0 }, text: 'Meldingen' }));
    let d; try { d = await api.get('/api/notifications/prefs'); } catch (e) { nt.append(el('p', { class: 'badge bad', text: e.message })); return; }
    const p = d.prefs;
    const day = select([['', 'Uit'], ['5', 'Vrijdag'], ['6', 'Zaterdag'], ['4', 'Donderdag'], ['0', 'Zondag'], ['1', 'Maandag'], ['2', 'Dinsdag'], ['3', 'Woensdag']], { value: p.weekly_day === null || p.weekly_day === undefined ? '' : String(p.weekly_day) });
    const hour = select(Array.from({ length: 24 }, (_, h) => [String(h), `${String(h).padStart(2, '0')}:00`]), { value: String(p.weekly_hour ?? 17) });
    const win = checkbox('Drinkvenster-meldingen (maandagochtend: wat dit jaar aan de beurt is en wat snel op moet)', { checked: !!p.drink_window });
    const low = checkbox('Voorraadtekorten (zaterdagochtend, op basis van de aankooplijst)', { checked: !!p.low_stock });
    const save = el('button', { class: 'btn sm', type: 'button', text: 'Voorkeuren opslaan', onClick: async () => { await api.put('/api/notifications/prefs', { weekly_day: day.value === '' ? null : Number(day.value), weekly_hour: Number(hour.value), drink_window: win.input.checked, low_stock: low.input.checked }); toast('Opgeslagen', 'ok'); } });
    nt.append(el('div', { class: 'form-grid' }, field('Wekelijkse sommelier-tip', day, { hint: 'Een fles-suggestie voor het weekend uit jullie eigen kelder' }), field('Tijdstip', hour)), win.wrap, low.wrap, el('div', { style: { marginTop: '0.5rem' } }, save));
    nt.append(el('h3', { text: 'Pushmeldingen op dit apparaat' }));
    if (!d.push_available) nt.append(el('p', { class: 'small muted', text: 'Pushmeldingen zijn nog niet ingesteld op de server (VAPID-sleutels ontbreken). Meldingen verschijnen wel in de app onder 🔔. Zie de README voor het inschakelen van push.' }));
    else if (!('serviceWorker' in navigator) || !('PushManager' in window)) nt.append(el('p', { class: 'small muted', text: 'Deze browser ondersteunt geen pushmeldingen. Op de iPhone: zet de app op het beginscherm en open hem daarvandaan.' }));
    else {
      const reg = await navigator.serviceWorker.ready;
      const current = await reg.pushManager.getSubscription();
      const isOn = !!current;
      nt.append(el('p', { class: 'small muted', text: isOn ? 'Dit apparaat ontvangt pushmeldingen.' : 'Schakel pushmeldingen in om de sommelier-tip en waarschuwingen ook buiten de app te ontvangen.' }));
      nt.append(el('div', { class: 'row' },
        el('button', { class: `btn ${isOn ? 'ghost' : 'gold'} sm`, type: 'button', text: isOn ? 'Uitschakelen op dit apparaat' : '🔔 Pushmeldingen inschakelen', onClick: async () => {
          try {
            if (isOn) { const mine = d.subscriptions.filter((s) => s.endpoint_hash === hashEndpoint(current.endpoint)); await current.unsubscribe(); for (const s of mine) await api.del(`/api/notifications/subscribe/${s.id}`).catch(() => {}); toast('Uitgeschakeld op dit apparaat'); }
            else {
              const perm = await Notification.requestPermission(); if (perm !== 'granted') return toast('Geen toestemming voor meldingen', 'error');
              const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(d.vapid_public_key) });
              await api.post('/api/notifications/subscribe', { subscription: sub.toJSON(), label: deviceLabel() }); toast('Pushmeldingen ingeschakeld', 'ok');
            }
            loadNotif();
          } catch (e) { toast(e.message, 'error'); }
        } }),
        isOn ? el('button', { class: 'btn secondary sm', type: 'button', text: 'Testmelding sturen', onClick: async () => { const r = await api.post('/api/notifications/test'); toast(r.sent ? 'Testmelding verstuurd' : 'Geen apparaat bereikt', r.sent ? 'ok' : 'error'); } }) : null));
    }
  }
  loadNotif();

  // Export
  const ex = el('div', { class: 'card' });
  ex.append(el('h2', { style: { marginTop: 0 }, text: 'Gegevens exporteren' }), el('p', { class: 'small muted', text: 'Jullie data is van jullie. Kies minimaal één onderdeel. Een export is geen volledige back-up. Persoonsgegevens worden standaard weggelaten; alleen beheerders kunnen gebruikersgegevens exporteren.' }));
  const exportKinds = [
    ['wines', 'Wijnen'], ['bottles', 'Flessen'], ['tasting_notes', 'Proefnotities'], ['wishlist', 'Wensenlijst'],
    ['cellar_locations', 'Rekken en vakken'], ['occupancy', 'Bezetting'],
  ];
  const checks = exportKinds.map(([value, label]) => checkbox(label, { value, checked: true }));
  const locationId = input({ placeholder: 'Optioneel locatie-ID', maxlength: 80 });
  ex.append(el('div', { class: 'row', style: { gap: '0.5rem', flexWrap: 'wrap' } }, ...checks.map((c) => c.wrap)));
  ex.append(el('div', { class: 'row', style: { gap: '0.5rem', flexWrap: 'wrap' } },
    field('Filter locatie', locationId)));
  const selected = () => checks.filter((c) => c.input.checked).map((c) => c.input.value);
  const buttons = ['csv', 'json'].map((format) => el('button', {
    class: 'btn secondary sm', type: 'button', text: 'Download ' + format.toUpperCase(),
    onClick: async () => {
      const parts = selected();
      if (!parts.length) return;
      const q = new URLSearchParams({ include: parts.join(',') });
      if (locationId.value) q.set('location_id', locationId.value);
      try {
        const r = await api.download(`/api/export.${format}?${q}`);
        const name = format === 'csv' ? 'wijnkelder.csv' : `wijnkelder-backup-${new Date().toISOString().slice(0, 10)}.json`;
        download(name, await r.blob());
      } catch (e) { toast(e.message, 'error'); }
    },
  }));
  function refreshExport() {
    const empty = !selected().length;
    for (const button of buttons) button.disabled = empty;
  }
  for (const c of checks) c.input.addEventListener('change', refreshExport);
  refreshExport();
  ex.append(el('div', { class: 'row' }, ...buttons));
  main.append(ex);

  // Sessie
  const se = el('div', { class: 'card' });
  se.append(el('h2', { style: { marginTop: 0 }, text: 'Sessie' }));
  se.append(el('div', { class: 'row' },
    el('button', { class: 'btn ghost', type: 'button', text: 'Uitloggen', onClick: async () => { await logout(); navigate('/login'); } }),
    el('button', { class: 'btn ghost', type: 'button', text: 'Uitloggen op alle apparaten', onClick: () => {
      const links = checkbox('Trek ook mijn koppelingen in (Claude en Wijnnotities)', { checked: true });
      modal({ title: 'Overal uitloggen', body: el('div', { class: 'stack' },
        el('p', { text: 'Alle actieve sessies van jouw account worden beëindigd. Ingetrokken koppelingen moet je daarna opnieuw maken.' }), links.wrap,
        el('p', { class: 'small muted', text: 'Je passkeys blijven werken. Vertrouw je iets niet? Verwijder hierboven eerst elke passkey die je niet herkent.' })),
      actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Overal uitloggen', class: 'danger', onClick: async () => { await logoutEverywhere({ links: links.input.checked }); navigate('/login'); } }] });
    } })));
  main.append(se);
}


function urlB64ToUint8Array(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// Zelfde vingerafdruk als de server gebruikt om dit apparaat te herkennen
function hashEndpoint(ep) { let h = 0; for (const c of ep || '') h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(36); }
