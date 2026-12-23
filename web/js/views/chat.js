// Chat met de Sommelier: tekst, foto's (etiket of wijnkaart) en spraak. Alleen over wijn.
import { el, clear, toast, confirmDialog, shrinkImage, fmtDateTime, modal } from '../util.js';
import { api, photoUrl, session } from '../api.js';
import { labelPhotoPicker } from '../photos.js';
import { invalidateWines } from '../data.js';
import { zoomable } from '../lightbox.js';

const QUICK = [
  ['🍷 Wat drinken we vanavond?', 'Wat drinken we vanavond?'],
  ['⏳ Wat moet er snel op?', 'Welke wijnen moeten snel gedronken worden?'],
  ['📸 In de winkel', 'goto:/winkel'],
  ['🛒 Wijn kopen', 'Zoek een wijn om te kopen: '],
  ['📷 Etiket', null],
  ['➕ Wijn toevoegen via foto', 'stage_photo'],
  ['🔎 Hebben we nog…', 'Hebben we nog '],
  ['🗂️ Wachtrij', 'Wat staat er in de beoordelingswachtrij?'],
];

const TOOL_LABEL = { zoek_kelder: 'kelder doorzocht', wijn_details: 'wijn bekeken', herken_etiket: 'etiket herkend', lees_wijnkaart: 'wijnkaart gelezen', zet_in_wachtrij: 'in wachtrij gezet', voeg_toe_aan_kelder: 'toegevoegd', fles_afboeken: 'fles afgeboekt', kies_vanavond: 'suggesties gekozen', verlanglijst: 'verlanglijst', zoek_te_koop: 'bij wijnwinkels gezocht', drinkvensters: 'drinkvensters bekeken', wachtrij_status: 'wachtrij bekeken', onderwerpbewaking: 'onderwerp geweigerd', voorstel: 'voorstel gemaakt' };

const PROPOSAL_STATE = { bezig: 'Wordt uitgevoerd. Ververs de pagina voor de uitkomst.', geannuleerd: 'Geannuleerd, er is niets gewijzigd', vervangen: 'Vervangen door een nieuwer voorstel', verlopen: 'Verlopen. Vraag het opnieuw als je dit nog wilt.' };

const STOCK_LABEL = { op_voorraad: 'op voorraad volgens de winkel', onbekend: 'voorraad niet vermeld' };

// Een wijn die te koop is. De server heeft gecontroleerd dat de pagina bestaat en dat prijs en voorraad daar staan.
function shopCard(w) {
  const price = w.price === null ? 'prijs niet gevonden' : `€ ${w.price.toFixed(2).replace('.', ',')}`;
  const name = [w.producer && !w.name.toLowerCase().includes(w.producer.toLowerCase()) && w.producer, w.name, w.vintage && !w.name.includes(w.vintage) && w.vintage].filter(Boolean).join(' ');
  return el('div', { class: 'chat-shop' },
    el('strong', { text: name }),
    el('div', { class: 'small', text: [price, w.region, STOCK_LABEL[w.stock]].filter(Boolean).join(' · ') }),
    w.why && el('div', { class: 'small muted', text: w.why }),
    /^https:\/\//.test(w.url) && el('a', { class: 'btn ghost sm', href: w.url, target: '_blank', rel: 'noopener noreferrer', text: `Bekijk bij ${w.shop} ↗` }));
}

export async function render(main) {
  main.classList.add('chat-main');
  document.body.classList.add('chat-active');
  const head = el('div', { class: 'row between chat-head' },
    el('div', {}, el('h1', { style: { margin: 0 }, text: 'De Sommelier' }), el('div', { class: 'small muted', text: 'Praat alleen over wijn. Stuur een etiket, een wijnkaart of een vraag.' })),
    el('button', { class: 'btn ghost sm', type: 'button', text: 'Gesprek wissen', onClick: async () => { if (await confirmDialog('Gesprek wissen', 'Alle berichten in deze chat verwijderen? Je kelder blijft ongemoeid.', { okLabel: 'Wissen', danger: true })) { await api.del('/api/sommelier/chat'); load(); } } }));
  const log = el('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite' });
  const quick = el('div', { class: 'chips chat-quick' });
  const preview = el('div', { class: 'chat-preview', hidden: true });
  const input = el('textarea', { class: 'chat-input', placeholder: 'Vraag de Sommelier… (bijv. "past deze Rioja bij lamsrack?")', rows: 1, maxlength: 2000, enterkeyhint: 'send' });
  const fileInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
  const camInput = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const photoBtn = el('button', { class: 'icon-btn chat-btn', type: 'button', title: 'Foto kiezen', 'aria-label': 'Foto kiezen', text: '🖼️' });
  const camBtn = el('button', { class: 'icon-btn chat-btn', type: 'button', title: 'Foto maken', 'aria-label': 'Foto maken', text: '📷' });
  const micBtn = el('button', { class: 'icon-btn chat-btn', type: 'button', title: 'Spreek je vraag in', 'aria-label': 'Spreek in', text: '🎤' });
  const sendBtn = el('button', { class: 'btn gold chat-send', type: 'button', text: '➤', 'aria-label': 'Versturen' });
  const composer = el('div', { class: 'chat-composer' }, preview, el('div', { class: 'chat-row' }, photoBtn, camBtn, input, micBtn, sendBtn), fileInput, camInput);
  main.append(head, log, quick, composer);

  let pending = []; // maximaal 2 foto's: [voorkant, achterkant], elk { dataUrl, blob }
  let addingBack = false;
  let busy = false;

  for (const [label, text] of QUICK) {
    const c = el('button', { class: 'chip', type: 'button', text: label });
    c.addEventListener('click', () => {
      if (text?.startsWith('goto:')) location.hash = `#${text.slice(5)}`;
      else if (text === 'stage_photo') stageDialog();
      else if (text === null) { addingBack = false; camInput.click(); }
      else if (text.endsWith(' ')) { input.value = text; input.focus(); }
      else send(text);
    });
    quick.append(c);
  }

  function bubble(m) {
    const me = m.role === 'user';
    const b = el('div', { class: `chat-msg ${me ? 'me' : 'som'}`, 'data-zoom-group': '' });
    if (m.image_url) b.append(zoomable(el('img', { class: 'chat-img', src: photoUrl(m.image_url), alt: 'Voorkant', loading: 'lazy' })));
    else if (m.local_image) b.append(zoomable(el('img', { class: 'chat-img', src: m.local_image, alt: 'Voorkant' })));
    if (m.back_image_url) b.append(zoomable(el('img', { class: 'chat-img', src: photoUrl(m.back_image_url), alt: 'Achterkant', loading: 'lazy' })));
    else if (m.local_back_image) b.append(zoomable(el('img', { class: 'chat-img', src: m.local_back_image, alt: 'Achterkant' })));
    if (m.content && !['📷 (foto)', '📷 (voor- en achterkant)'].includes(m.content)) b.append(...renderText(m.content));
    if (m.actions?.length) b.append(el('div', { class: 'chat-actions', text: m.actions.map((a) => a.staged_intake_id ? 'etiket herkend · klaar om toe te voegen' : TOOL_LABEL[a.tool] || a.tool).filter((v, i, a) => a.indexOf(v) === i).join(' · ') }));
    if (m.actions?.some((a) => a.staged_intake_id)) b.append(el('a', { class: 'btn ghost sm', href: '#/toevoegen?tab=bulk&bulkTab=queue', text: 'Controleer en voeg toe →' }));
    for (const a of m.actions || []) if (a.shop_wines) b.append(...a.shop_wines.map(shopCard));
    for (const a of m.actions || []) if (a.proposal) b.append(proposalCard(a.proposal));
    if (m.created_at) b.append(el('div', { class: 'chat-time', text: fmtDateTime(m.created_at) }));
    return b;
  }

  // Voorstel van de Sommelier: toont precies wat er verandert. Pas de knop Bevestigen voert het uit (op de server).
  function proposalCard(proposal) {
    const card = el('div', { class: 'chat-proposal', role: 'group', 'aria-label': 'Voorstel' });
    const draw = (p) => {
      clear(card);
      card.append(el('strong', { text: p.title }), ...p.lines.map((line) => el('div', { class: 'small', text: line })));
      if (p.state !== 'open') {
        const text = p.state === 'uitgevoerd' ? `✓ ${p.result}` : p.state === 'mislukt' ? `Niet gelukt: ${p.result}` : PROPOSAL_STATE[p.state] || p.state;
        card.append(el('div', { class: `small chat-proposal-state ${p.state === 'uitgevoerd' ? 'ok' : ''}`, role: 'status', text }));
        if (p.state === 'uitgevoerd' && p.wine_id) card.append(el('a', { class: 'small', href: `#/wijn/${p.wine_id}`, text: 'Bekijk de wijn →' }));
        return;
      }
      const yes = el('button', { class: 'btn gold sm', type: 'button', text: 'Bevestigen' });
      const no = el('button', { class: 'btn ghost sm', type: 'button', text: 'Annuleren' });
      const decide = async (akkoord) => {
        yes.disabled = no.disabled = true;
        try {
          const r = await api.post('/api/sommelier/chat/voorstel', { id: p.id, akkoord });
          if (akkoord) invalidateWines();
          draw(r.proposal);
        } catch (e) { toast(e.message, 'error'); yes.disabled = no.disabled = false; }
      };
      yes.addEventListener('click', () => decide(true));
      no.addEventListener('click', () => decide(false));
      card.append(el('div', { class: 'small muted', text: 'Nog niet uitgevoerd' }), el('div', { class: 'row' }, yes, no));
    };
    draw(proposal);
    return card;
  }

  // Eenvoudige opmaak: regels, opsommingen en **vet**; alles via textContent (geen HTML-injectie mogelijk)
  function renderText(text) {
    const out = [];
    for (const line of String(text).split('\n')) {
      const p = el('p', { class: 'chat-p' });
      const bullet = /^\s*[-•*]\s+/.test(line);
      const parts = (bullet ? '• ' + line.replace(/^\s*[-•*]\s+/, '') : line).split(/(\*\*[^*]+\*\*)/g);
      for (const part of parts) { if (/^\*\*[^*]+\*\*$/.test(part)) p.append(el('strong', { text: part.slice(2, -2) })); else if (part) p.append(part); }
      out.push(p);
    }
    return out;
  }

  function scroll() {
    // Wacht op de flex-layout zodat nieuwe berichten ook na een viewport-resize
    // (bijvoorbeeld wanneer het mobiele toetsenbord opent) volledig zichtbaar zijn.
    requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  }

  async function load() {
    clear(log);
    try {
      const { messages } = await api.get('/api/sommelier/chat');
      if (!messages.length) log.append(el('div', { class: 'chat-msg som' }, ...renderText(`Goedendag ${session.user?.name || ''}! Ik ben jullie huissommelier. Ik ken de kelder en help met:\n- **wat je vanavond opent** (evt. bij een gerecht)\n- **etiketten toevoegen**: kies "Wijn toevoegen via foto" om een wijn te herkennen en als concept klaar te zetten\n- **wijnkaarten** in een restaurant: foto + wat je eet\n- **een wijn om te kopen** als de kelder niets passends heeft: eerst bij Hein Post, Barrel en Henri Bloem, anders verder. Dat kan een paar minuten duren\n- **voorraad, drinkvensters, verlanglijst** en het toevoegen of afboeken van flessen: ik doe een voorstel, jij bevestigt met een knop\n\nIk praat alleen over wijn. Waarmee kan ik helpen? 🍷`)));
      for (const m of messages) log.append(bubble(m));
    } catch (e) { log.append(el('p', { class: 'badge bad', text: e.message })); }
    scroll();
  }

  function drawPreview() {
    clear(preview);
    pending.forEach((p, i) => preview.append(el('span', { class: 'chat-preview-item' },
      el('img', { src: p.dataUrl, alt: i ? 'Achterkant' : 'Voorkant', title: i ? 'Achterkant' : 'Voorkant' }),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': `${i ? 'Achterkant' : 'Voorkant'} verwijderen`, text: '✕', onClick: () => { pending.splice(i, 1); drawPreview(); } }))));
    if (pending.length === 1) preview.append(el('button', { class: 'btn ghost sm', type: 'button', text: '＋ Achterkant', title: 'Foto van het achteretiket toevoegen (helpt de herkenning)', onClick: () => { addingBack = true; fileInput.click(); } }));
    preview.hidden = !pending.length;
  }

  async function setPhoto(file) {
    try {
      const photo = await shrinkImage(file, 1600, 0.86);
      if (addingBack && pending.length === 1) pending = [pending[0], photo];
      else pending = [photo];
      addingBack = false;
      drawPreview();
      input.focus();
    }
    catch (e) { toast(e.message, 'error'); }
  }

  // "Wijn toevoegen via foto": voorkant en optioneel achterkant, dan herkennen en als concept klaarzetten.
  function stageDialog() {
    let picker;
    const note = el('p', { class: 'small muted', text: 'Voorkant verplicht, achterkant optioneel. De herkende wijn komt als concept in Toevoegen → Beoordelen; pas na jouw goedkeuring staat hij in de kelder.' });
    picker = labelPhotoPicker();
    modal({
      title: 'Wijn toevoegen via foto',
      body: el('div', { class: 'stack' }, note, picker.node),
      actions: [{ label: 'Annuleren', class: 'ghost' }, { label: '✨ Herkennen en klaarzetten', class: 'gold', onClick: async () => {
        const { front, back } = picker.current();
        if (!front) throw new Error('Maak eerst een foto van de voorkant');
        pending = [front, back].filter(Boolean);
        drawPreview();
        setTimeout(() => send('Herken dit wijnetiket en zet de wijn klaar om toe te voegen aan mijn kelder.', true), 0);
      } }],
    });
  }
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) setPhoto(fileInput.files[0]); else addingBack = false; fileInput.value = ''; });
  camInput.addEventListener('change', () => { if (camInput.files[0]) setPhoto(camInput.files[0]); camInput.value = ''; });
  photoBtn.addEventListener('click', () => { addingBack = false; fileInput.click(); });
  camBtn.addEventListener('click', () => { addingBack = false; camInput.click(); });

  async function send(forcedText, stageForCellar = false) {
    if (busy) return;
    const text = (forcedText ?? input.value).trim();
    if (!text && !pending.length) return;
    busy = true; sendBtn.disabled = true; input.value = ''; autosize();
    const mine = { role: 'user', content: text || '📷 (foto)', local_image: pending[0]?.dataUrl, local_back_image: pending[1]?.dataUrl };
    log.append(bubble(mine));
    const typing = el('div', { class: 'chat-msg som typing' }, el('span'), el('span'), el('span'));
    log.append(typing); scroll();
    const img = pending[0]?.dataUrl; const backImg = pending[1]?.dataUrl; pending = []; drawPreview();
    try {
      const r = await api.post('/api/sommelier/chat', { text, image: img || undefined, back_image: backImg || undefined, stage_for_cellar: stageForCellar });
      typing.remove();
      log.append(bubble({ role: 'assistant', content: r.reply, actions: r.actions, created_at: new Date().toISOString() }));
      if (r.actions?.some((a) => a.tool === 'zet_in_wachtrij')) invalidateWines();
    } catch (e) { typing.remove(); log.append(el('div', { class: 'chat-msg som' }, el('p', { class: 'chat-p', text: `Sorry, dat ging mis: ${e.message}` }))); }
    busy = false; sendBtn.disabled = false; scroll(); input.focus();
  }
  sendBtn.addEventListener('click', () => send());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(min-width: 900px)').matches) { e.preventDefault(); send(); } });
  function autosize() { input.style.height = 'auto'; input.style.height = Math.min(120, input.scrollHeight) + 'px'; }
  input.addEventListener('input', autosize);

  // Spraak: Web Speech API (iPhone Safari, Chrome). Zet gesproken tekst in het invoerveld; versturen doet de gebruiker zelf.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) micBtn.hidden = true;
  else {
    let rec = null;
    micBtn.addEventListener('click', () => {
      if (rec) { rec.stop(); return; }
      rec = new SR(); rec.lang = 'nl-NL'; rec.interimResults = true; rec.continuous = false;
      micBtn.classList.add('recording'); micBtn.textContent = '⏹';
      const typed = input.value.trim();
      // e.results bevat steeds alles van deze opname, dus telkens opnieuw opbouwen in plaats van aanvullen.
      rec.onresult = (e) => { input.value = [typed, ...Array.from(e.results, (r) => r[0].transcript.trim())].filter(Boolean).join(' '); autosize(); };
      rec.onerror = (e) => { toast(e.error === 'not-allowed' ? 'Geen toestemming voor de microfoon' : 'Spraakherkenning mislukt', 'error'); };
      rec.onend = () => { micBtn.classList.remove('recording'); micBtn.textContent = '🎤'; rec = null; input.focus(); };
      try { rec.start(); } catch { rec = null; micBtn.classList.remove('recording'); micBtn.textContent = '🎤'; }
    });
  }

  await load();
  return { destroy() { main.classList.remove('chat-main'); document.body.classList.remove('chat-active'); } };
}
