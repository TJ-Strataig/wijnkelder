// Beheer (alleen admin): huishoudleden uitnodigen, rollen, uitschakelen; eigen wijnkelders (alleen hoofdbeheerder).
import { el, clear, field, input, select, modal, confirmDialog, toast, fmtDate, fmtDateTime } from '../util.js';
import { api, session } from '../api.js';
import { confirmPasskey } from '../auth.js';
import { demoCard } from './demoAdmin.js';

export async function render(main) {
  const intro = el('p', { class: 'muted' });
  main.append(el('h2', { text: 'Beheer van het huishouden' }), intro);
  const root = el('div', { class: 'stack' });
  main.append(root);

  async function load() {
    clear(root);
    const { users, invites, households, can_invite: canInvite } = await api.get('/api/admin/users');
    intro.textContent = canInvite
      ? 'Alleen jij kunt mensen uitnodigen. Een nieuw lid of een nieuwe eigen wijnkelder krijgt een uitnodigingslink (48 uur geldig, eenmalig te gebruiken) en maakt daarmee een eigen passkey aan.'
      : 'Dit is je eigen wijnkelder. Nieuwe mensen kunnen alleen worden uitgenodigd door de hoofdbeheerder.';
    const uCard = el('div', { class: 'card' });
    uCard.append(el('div', { class: 'row between' }, el('h2', { style: { margin: 0 }, text: 'Leden' }),
      canInvite ? el('button', { class: 'btn gold sm', type: 'button', text: '＋ Uitnodigen', onClick: () => inviteDialog(load) }) : null));
    const tbl = el('table', { class: 'table' });
    tbl.append(el('thead', {}, el('tr', {}, ['Naam', 'Rol', 'Passkeys', 'Laatst ingelogd', 'Status', ''].map((h) => el('th', { text: h })))));
    const tb = el('tbody');
    for (const u of users) {
      const me = u.id === session.user?.id;
      tb.append(el('tr', {},
        el('td', {}, el('strong', { text: u.name }), me ? el('span', { class: 'muted small', text: ' (jij)' }) : null),
        el('td', { text: u.role === 'admin' ? 'Beheerder' : 'Lid' }),
        el('td', { text: String(u.passkeys) }),
        el('td', { class: 'small muted', text: u.last_login ? fmtDateTime(u.last_login) : '—' }),
        el('td', {}, el('span', { class: `badge ${u.disabled ? 'bad' : 'ok'}`, text: u.disabled ? 'Uitgeschakeld' : 'Actief' })),
        el('td', {}, me ? null : el('div', { class: 'row' },
          el('button', { class: 'btn ghost sm', type: 'button', text: '✎', title: 'Bewerken', onClick: () => editUserDialog(u, load) }),
          el('button', { class: 'btn ghost sm', type: 'button', text: '✕', title: 'Verwijderen', onClick: async () => {
            if (!(await confirmDialog('Lid verwijderen', `${u.name} verwijderen? De passkeys worden gewist en het account uitgeschakeld; de historie (wie wat toevoegde) blijft bewaard.`, { okLabel: 'Verwijderen', danger: true }))) return;
            try { await api.del(`/api/admin/users/${u.id}`); toast('Lid verwijderd'); load(); } catch (e) { toast(e.message, 'error'); }
          } })))));
    }
    tbl.append(tb);
    uCard.append(el('div', { class: 'table-wrap' }, tbl));
    root.append(uCard);
    if (!canInvite) return;

    const iCard = el('div', { class: 'card' });
    iCard.append(el('h2', { style: { marginTop: 0 }, text: 'Open uitnodigingen' }));
    if (!invites.length) iCard.append(el('p', { class: 'muted small', text: 'Geen openstaande uitnodigingen.' }));
    for (const inv of invites) {
      iCard.append(el('div', { class: 'row between', style: { padding: '0.4rem 0', borderBottom: '1px solid var(--line)' } },
        el('div', {}, el('strong', { text: inv.name }), el('span', { class: 'muted small', text: ` · ${inv.new_household ? 'eigen wijnkelder' : inv.role === 'admin' ? 'beheerder' : 'lid'} · verloopt ${fmtDateTime(inv.expires_at)}` })),
        el('button', { class: 'btn ghost sm', type: 'button', text: 'Intrekken', onClick: async () => { await api.del(`/api/admin/invites/${inv.id}`); load(); } })));
    }
    root.append(iCard);
    root.append(householdsCard(households || [], load), demoCard());
  }
  await load();
}

// Eigen wijnkelders: elk met een volledig eigen database. Hier alleen namen en status, nooit de inhoud.
function householdsCard(households, reload) {
  const card = el('div', { class: 'card' });
  card.append(el('h2', { style: { marginTop: 0 }, text: 'Eigen wijnkelders' }),
    el('p', { class: 'small muted', text: 'Mensen die je hebt uitgenodigd voor een eigen wijnkelder. Hun wijnen, flessen en notities staan in een eigen database; jij ziet die niet en zij zien de jouwe niet. Uitnodigen kan ook vanuit Wijnproefnotities (Profiel → Beheer).' }));
  if (!households.length) card.append(el('p', { class: 'muted small', text: 'Nog geen eigen wijnkelders.' }));
  for (const h of households) {
    const names = h.members.map((m) => `${m.name}${m.disabled ? ' (uitgeschakeld)' : ''}`).join(', ') || '—';
    const last = h.members.map((m) => m.last_login).filter(Boolean).sort().pop();
    card.append(el('div', { class: 'row between', style: { padding: '0.4rem 0', borderBottom: '1px solid var(--line)' } },
      el('div', {}, el('strong', { text: h.name }),
        el('span', { class: 'muted small', text: ` · ${names}${h.members.some((m) => m.linked_account) ? ' · via Wijnproefnotities' : ''}${last ? ` · laatst ingelogd ${fmtDateTime(last)}` : ''}` }),
        h.disabled ? el('span', { class: 'badge bad', text: ' Uitgeschakeld' }) : null),
      el('button', { class: 'btn ghost sm', type: 'button', text: h.disabled ? 'Inschakelen' : 'Uitschakelen', onClick: async () => {
        if (!h.disabled && !(await confirmDialog('Wijnkelder uitschakelen', `${h.name} uitschakelen? Alle leden worden direct uitgelogd en gekoppelde apps stoppen. De gegevens blijven bewaard; je kunt later weer inschakelen.`, { okLabel: 'Uitschakelen', danger: true }))) return;
        try { await api.patch(`/api/admin/households/${h.id}`, { disabled: !h.disabled }); toast('Opgeslagen', 'ok'); reload(); } catch (e) { toast(e.message, 'error'); }
      } })));
  }
  return card;
}

function inviteDialog(reload) {
  const name = input({ placeholder: 'Bijv. Angela', maxlength: 60 });
  const kind = select([['own', 'Eigen wijnkelder (volledig eigen omgeving, zelf beheerder)'], ['member', 'Lid van dit huishouden (kan alles in de kelder aanpassen)'], ['admin', 'Beheerder van dit huishouden']]);
  modal({
    title: 'Uitnodigen',
    body: el('div', {}, field('Naam', name), field('Soort', kind), el('p', { class: 'small muted', text: 'Je krijgt een link die je persoonlijk doorgeeft (bijv. via een berichtje). De link is 48 uur geldig en werkt één keer. Een eigen wijnkelder begint leeg en deelt niets met jullie kelder. Je bevestigt met je passkey.' })),
    actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Uitnodiging maken', class: 'gold', onClick: async () => {
      if (!name.value.trim()) { toast('Vul een naam in', 'error'); return true; }
      const confirm = await confirmPasskey();
      const inv = await api.post('/api/admin/invites', { name: name.value, confirm, ...(kind.value === 'own' ? { own_cellar: true } : { role: kind.value }) });
      const link = `${location.origin}${location.pathname}#/registreren?invite=${encodeURIComponent(inv.token)}`;
      showLink(inv.name, link, reload);
    } }],
  });
}

function showLink(name, link, reload) {
  const ta = el('textarea', { readonly: true, style: { minHeight: '90px', fontSize: '0.8rem' } });
  ta.value = link;
  modal({
    title: `Uitnodiging voor ${name}`,
    body: el('div', {}, el('p', { text: 'Deel deze link alleen met de genodigde. Hij wordt maar één keer getoond.' }), ta),
    onClose: reload,
    actions: [
      { label: 'Kopiëren', class: 'secondary', onClick: async () => { await navigator.clipboard.writeText(link); toast('Link gekopieerd', 'ok'); return true; } },
      navigator.share ? { label: 'Delen…', class: 'secondary', onClick: async () => { await navigator.share({ title: 'Uitnodiging Wijnkelder', text: `Uitnodiging voor de wijnkelder`, url: link }).catch(() => {}); return true; } } : null,
      { label: 'Sluiten' },
    ].filter(Boolean),
  });
}

function editUserDialog(u, reload) {
  const name = input({ value: u.name, maxlength: 60 });
  const role = select([['member', 'Lid'], ['admin', 'Beheerder']], { value: u.role });
  const disabled = select([['0', 'Actief'], ['1', 'Uitgeschakeld (kan niet inloggen)']], { value: String(u.disabled) });
  modal({
    title: `${u.name} bewerken`,
    body: el('div', {}, field('Naam', name), field('Rol', role), field('Status', disabled)),
    actions: [{ label: 'Annuleren', class: 'ghost' }, { label: 'Opslaan', onClick: async () => { await api.patch(`/api/admin/users/${u.id}`, { name: name.value, role: role.value, disabled: disabled.value === '1' }); toast('Opgeslagen', 'ok'); reload(); } }],
  });
}
