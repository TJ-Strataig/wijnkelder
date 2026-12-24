// Wijnkelder API — Cloudflare Worker
// Router met authenticatie (passkeys), autorisatie (admin/member), CORS en beveiligingsheaders.
import { HttpError, json, corsHeaders, SECURITY_HEADERS } from './util.js';
import * as auth from './auth.js';
import * as wines from './wines.js';
import * as ai from './ai.js';
import * as origin from './origin.js';
import * as intake from './intake.js';
import * as insights from './insights.js';
import * as som from './sommelier.js';
import * as agent from './agent.js';
import * as producers from './producers.js';
import * as locations from './locations.js';
import * as exportData from './export.js';
import * as links from './links.js';
import * as share from './share.js';
import * as tastingSync from './tastingSync.js';
import * as mcp from './mcp.js';
import * as news from './news.js';
import * as scan from './scan.js';
import * as importer from './importer.js';
import * as demo from './demo.js';
import * as aiCost from './aiCost.js';
import * as members from './memberRequests.js';
import { tenantEnv, HouseholdDB } from './tenant.js';

export { HouseholdDB };

const routes = [];
// auth: true = sessie (passkey-login), 'link' = koppelsleutel van een gekoppelde app, false = publiek.
function route(method, pattern, handler, { auth: needsAuth = true, admin = false } = {}) {
  routes.push({ method, path: pattern, pattern: new URLPattern({ pathname: pattern }), handler, needsAuth, admin });
}

// --- publiek (alleen voor inloggen/registreren) ---
route('GET',  '/api/health', () => json({ ok: true }), { auth: false });
route('GET',  '/api/auth/status', auth.bootstrapStatus, { auth: false });
route('POST', '/api/auth/register/options', auth.registerOptions, { auth: false });
route('POST', '/api/auth/register/verify', auth.registerVerify, { auth: false });
route('POST', '/api/auth/login/options', auth.loginOptions, { auth: false });
route('POST', '/api/auth/login/verify', auth.loginVerify, { auth: false });
route('POST', '/api/auth/move', auth.startMove, { auth: false });
route('POST', '/api/auth/move/options', auth.moveOptions, { auth: false });
route('POST', '/api/auth/move/verify', auth.finishMove, { auth: false });
route('GET',  '/api/photos/:key+', wines.getPhoto, { auth: false }); // beveiligd met ondertekende, verlopende link
route('GET',  '/api/news/image', news.newsImage, { auth: false }); // idem: alleen foto's uit de nieuwsfeeds, ondertekend
route('POST', '/api/links/token', links.token, { auth: false }); // server-naar-server: eenmalige code + PKCE
route('POST', '/api/links/notes-request/claim', links.claimNotesRequest, { auth: false }); // idem: eenmalige aanvraagcode

// --- openbare deelpagina van één wijn; het token in de link is de toegang (zie share.js) ---
route('GET',  '/s/:token', share.sharePage, { auth: false });
route('GET',  '/s/:token/:side(voor|achter)', share.sharePhoto, { auth: false });

// --- openbare demo: verzonnen kelder achter een pincode, alleen-lezen (zie demo.js) ---
route('GET',  '/api/demo/status', demo.demoStatus, { auth: false });
route('POST', '/api/demo/login', demo.demoLogin, { auth: false });

// --- gekoppelde app (Wijnnotities), alleen met een koppelsleutel ---
route('GET',  '/api/link/me', links.linkMe, { auth: 'link' });
route('GET',  '/api/link/wines', links.linkWines, { auth: 'link' });
route('GET',  '/api/link/wines/:id', links.linkWineDetail, { auth: 'link' });
route('GET',  '/api/link/wines/:id/photo', links.linkPhoto, { auth: 'link' });
route('GET',  '/api/link/wines/:id/back-photo', links.linkPhoto, { auth: 'link' });
route('GET',  '/api/link/wines/:id/bottles', links.linkBottles, { auth: 'link' });
route('POST', '/api/link/wines/:id/consume', links.linkConsume, { auth: 'link' });
route('GET',  '/api/link/tastings', links.linkTastings, { auth: 'link' });
route('POST', '/api/link/tastings/sync', tastingSync.linkSyncTastings, { auth: 'link' }); // notities uit Wijnnotities
route('POST', '/api/link/revoke', links.linkRevokeSelf, { auth: 'link' });
route('POST', '/api/link/admin/invites', links.linkCreateInvite, { auth: 'link' }); // alleen hoofdbeheerder (in de handler)
route('GET',  '/api/link/admin/invites', links.linkInviteStatus, { auth: 'link' });
route('POST', '/api/link/admin/notes-requests', links.linkDecideNotesRequest, { auth: 'link' }); // alleen hoofdbeheerder

// --- ingelogd ---
route('GET',    '/api/auth/me', auth.me);
route('POST',   '/api/auth/logout', auth.logout);
route('POST',   '/api/auth/logout-everywhere', auth.logoutEverywhere);
route('GET',    '/api/links', links.listLinks);
route('POST',   '/api/links/authorize', links.authorize);
route('GET',    '/api/links/notes-request', links.notesRequestStatus);
route('POST',   '/api/links/notes-request', links.createNotesRequest);
route('POST',   '/api/links/claude', links.createClaudeLink);
route('POST',   '/api/links/:id/claude-write', links.setClaudeWrite);
route('DELETE', '/api/links/:id', links.revokeLink);
route('POST',   '/api/auth/confirm/options', auth.confirmOptions);
route('GET',    '/api/auth/passkeys', auth.listMyPasskeys);
route('POST',   '/api/auth/passkeys/options', auth.addPasskeyOptions);
route('POST',   '/api/auth/passkeys/verify', auth.addPasskeyVerify);
route('DELETE', '/api/auth/passkeys/:id', auth.deleteMyPasskey);

route('POST',   '/api/sommelier/scan', scan.scanBottle);
route('GET',    '/api/news', news.listNews);
route('POST',   '/api/news/translate', news.translateNews);
route('POST',   '/api/news/digest', news.digestNews);
route('GET',    '/api/wines', wines.listWines);
route('GET',    '/api/locations', locations.listLocations);
route('POST',   '/api/locations', locations.createLocation);
route('PUT',    '/api/locations/:id', locations.updateLocation);
route('DELETE', '/api/locations/:id', locations.deleteLocation);
route('POST',   '/api/locations/:locationId/racks', locations.createRack);
route('PUT',    '/api/racks/:id', locations.updateRack);
route('DELETE', '/api/racks/:id', locations.deleteRack);
route('POST',   '/api/racks/:rackId/slots', locations.createSlot);
route('PUT',    '/api/slots/:id', locations.updateSlot);
route('DELETE', '/api/slots/:id', locations.deleteSlot);
route('GET',    '/api/occupancy', locations.occupancy);
route('GET',    '/api/locations/legacy', locations.legacyLocations);
route('POST',   '/api/wines', wines.createWine);
route('POST',   '/api/wines/check-duplicate', wines.checkDuplicate);
route('GET',    '/api/wines/:id', wines.getWine);
route('PUT',    '/api/wines/:id', wines.updateWine);
route('DELETE', '/api/wines/:id', wines.deleteWine);
route('POST',   '/api/wines/:id/favorite', wines.toggleFavorite);
route('POST',   '/api/wines/:id/check', wines.setChecked);
route('POST',   '/api/wines/:id/window', wines.confirmWindow);
route('GET',    '/api/wines/:id/share', share.getShare);
route('POST',   '/api/wines/:id/share', share.setShare);
route('DELETE', '/api/wines/:id/share', share.deleteShare);
route('POST',   '/api/wines/:id/photos', importer.setWinePhotos);
route('POST',   '/api/wines/:id/bottles', wines.addBottles);
route('PUT',    '/api/wines/:id/bottles/:bottleId', wines.updateBottle);
route('POST',   '/api/wines/:id/bottles/:bottleId/remove', wines.removeBottle);
route('POST',   '/api/wines/:id/bottles/:bottleId/restore', wines.restoreBottle);
route('POST',   '/api/wines/:id/tastings', links.removedTastingEndpoint); // proefnotities maak je in Wijnnotities
route('DELETE', '/api/wines/:id/tastings/:tastingId', wines.deleteTasting);
route('GET',    '/api/tastings', wines.listTastings);
route('GET',    '/api/history', wines.history);
route('GET',    '/api/stats', wines.stats);
route('GET',    '/api/wishlist', wines.listWishlist);
route('POST',   '/api/wishlist', wines.addWishlist);
route('DELETE', '/api/wishlist/:id', wines.deleteWishlist);
route('GET',    '/api/export.json', exportData.exportAll);
route('GET',    '/api/export.csv', exportData.exportCsv);
route('POST',   '/api/photos', wines.uploadPhoto);
route('DELETE', '/api/photos/:key+', wines.deletePhoto);
route('POST',   '/api/thumbs/:key+', wines.uploadThumb);

route('POST',   '/api/ai/recognize', ai.recognize);
route('POST',   '/api/ai/enrich', ai.enrich);
route('POST',   '/api/ai/review', ai.reviewWine);
route('POST',   '/api/ai/price', ai.priceEstimate);
route('POST',   '/api/ai/pair', ai.pairFromCellar);
route('POST',   '/api/ai/dishes', ai.dishesForWine);
route('GET',    '/api/ai/settings', ai.getAiSettings);
route('GET',    '/api/ai/costs', aiCost.getCosts); // eigen kosten; de hoofdbeheerder ziet iedereen

route('POST',   '/api/import/recognize', importer.recognizeRows); // Excel/CSV: rijen herkennen (max 25 per AI-actie)
route('GET',    '/api/import/photo-candidates', importer.listPhotoCandidates);
route('POST',   '/api/import/match-photo', importer.matchPhoto);

route('GET',    '/api/intake', intake.listIntake);
route('POST',   '/api/intake', intake.addIntake);
route('POST',   '/api/intake/cleanup', intake.cleanupIntake);
route('PATCH',  '/api/intake/:id', intake.updateIntake);
route('POST',   '/api/intake/:id/approve', intake.approveIntake);
route('DELETE', '/api/intake/:id', intake.deleteIntake);

route('GET',    '/api/insights/taste', insights.tasteProfiles);
route('GET',    '/api/insights/price-quality', insights.priceQuality);
route('GET',    '/api/insights/year', insights.yearReview);
route('GET',    '/api/insights/values', insights.valueOverview);
route('GET',    '/api/targets', insights.listTargets);
route('POST',   '/api/targets', insights.createTarget);
route('DELETE', '/api/targets/:id', insights.deleteTarget);
route('POST',   '/api/inventory/start', insights.startInventory);
route('POST',   '/api/inventory/:id/finish', insights.finishInventory);
route('GET',    '/api/inventory', insights.inventoryHistory);
route('GET',    '/api/gifts', insights.gifts);
route('PATCH',  '/api/gifts/:bottleId', insights.updateGift);
route('GET',    '/api/map/consumed', insights.mapConsumed);
route('GET',    '/api/notifications', insights.listNotifications);
route('POST',   '/api/notifications/read', insights.markNotificationsRead);
route('GET',    '/api/notifications/prefs', som.getNotificationPrefs);
route('PUT',    '/api/notifications/prefs', som.setNotificationPrefs);
route('POST',   '/api/notifications/subscribe', som.subscribePush);
route('DELETE', '/api/notifications/subscribe/:id', som.unsubscribePush);
route('POST',   '/api/notifications/test', som.testPush);
route('POST',   '/api/sommelier/tonight', som.tonight);
route('POST',   '/api/sommelier/dinner', som.dinner);
route('POST',   '/api/sommelier/chat', agent.chat);
route('POST',   '/api/sommelier/chat/voorstel', agent.decideProposal);
route('GET',    '/api/sommelier/chat', agent.history);
route('DELETE', '/api/sommelier/chat', agent.clearHistory);
route('POST',   '/api/sommelier/restaurant', som.restaurant);

route('GET',    '/api/map', origin.mapData);
route('POST',   '/api/map/geocode', origin.geocode);
route('PUT',    '/api/wines/:id/location', origin.setWineLocation);
route('GET',    '/api/producers', origin.listProducers);
route('GET',    '/api/producers/by-name', origin.getProducer);
route('GET',    '/api/producers/varianten', producers.listVariants);
route('GET',    '/api/producers/suggest', producers.suggest);
route('POST',   '/api/producers/merge', producers.mergeProducers);
route('POST',   '/api/producers/distinct', producers.markDistinct);
route('DELETE', '/api/producers/distinct', producers.resetDistinct);
route('POST',   '/api/producers/profile', origin.buildProducerProfile);
route('PATCH',  '/api/producers/:id', origin.updateProducer);

// --- alleen beheerder ---
route('GET',    '/api/admin/users', auth.listUsers, { admin: true });
route('POST',   '/api/admin/invites', auth.createInvite, { admin: true });
route('DELETE', '/api/admin/invites/:id', auth.revokeInvite, { admin: true });
// Leden aanvragen vanuit een eigen wijnkelder; beoordelen kan alleen de hoofdbeheerder (in de handler).
route('GET',    '/api/admin/member-requests', members.listMemberRequests, { admin: true });
route('POST',   '/api/admin/member-requests', members.createMemberRequest, { admin: true });
route('PATCH',  '/api/admin/member-requests/:id', members.decideMemberRequest, { admin: true });
route('POST',   '/api/admin/member-requests/:id/link', members.createMemberLink, { admin: true });
route('DELETE', '/api/admin/member-requests/:id', members.withdrawMemberRequest, { admin: true });
route('PATCH',  '/api/admin/users/:id', auth.updateUser, { admin: true });
route('DELETE', '/api/admin/users/:id', auth.deleteUser, { admin: true });
route('GET',    '/api/admin/households', auth.listHouseholds, { admin: true }); // alleen hoofdbeheerder (in de handler)
route('PATCH',  '/api/admin/households/:id', auth.updateHousehold, { admin: true });
route('GET',    '/api/admin/demo', demo.getDemo, { admin: true }); // alleen hoofdbeheerder (in de handler)
route('POST',   '/api/admin/demo', demo.openDemo, { admin: true });
route('DELETE', '/api/admin/demo', demo.closeDemo, { admin: true });
route('PUT',    '/api/ai/budget', aiCost.saveBudget, { admin: true });
route('PUT',    '/api/ai/settings', ai.saveAiSettings, { admin: true });
route('DELETE', '/api/ai/settings', ai.deleteAiSettings, { admin: true });
route('POST',   '/api/ai/test', ai.testAi, { admin: true });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // Claude-connector (MCP): eigen sleutel en eigen regels (geen sessie, geen CORS, geen browserverzoeken).
    if (url.pathname === '/mcp') {
      try { return await mcp.handleMcp(req, env); } catch (e) {
        const status = e instanceof HttpError ? e.status : 500;
        if (status >= 500) console.error(e);
        return json({ error: e instanceof HttpError ? e.message : 'Er ging iets mis op de server.' }, status);
      }
    }
    const cors = corsHeaders(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, ...SECURITY_HEADERS } });

    try {
      // CORS-afdwinging: verzoeken met een Origin-header moeten van de webapp komen.
      const origin = req.headers.get('Origin');
      if (origin && !cors['Access-Control-Allow-Origin'] && !url.pathname.startsWith('/api/photos/') && url.pathname !== '/api/news/image') {
        throw new HttpError(403, 'Oorsprong niet toegestaan.');
      }
      if (origin) env = { ...env, SITE_ORIGIN: origin }; // bepaalt bij welk adres een passkey hoort (auth.js)

      let match = null;
      let methodMismatch = false;
      for (const r of routes) {
        const m = r.pattern.exec(url);
        if (!m) continue;
        if (r.method !== req.method) { methodMismatch = true; continue; }
        match = { r, params: m.pathname.groups };
        break;
      }
      if (!match) throw new HttpError(methodMismatch ? 405 : 404, methodMismatch ? 'Methode niet toegestaan.' : 'Niet gevonden.');

      // Een demobezoeker komt nooit bij de gewone afhandeling: demo.js kent alleen de demokelder en weigert elke wijziging.
      if (match.r.needsAuth === true && demo.isDemoRequest(req)) {
        const res = await demo.handleDemo(req, env, match);
        const headers = new Headers(res.headers);
        for (const [k, v] of Object.entries(cors)) headers.set(k, v);
        return new Response(res.body, { status: res.status, headers });
      }

      let user = null;
      if (match.r.needsAuth === 'link') {
        user = await links.authenticateLink(env, req);
        if (!user) throw new HttpError(401, 'Koppeling ongeldig of ingetrokken.');
      } else if (match.r.needsAuth) {
        user = await auth.authenticate(env, req);
        if (!user) throw new HttpError(401, 'Niet ingelogd.');
        if (match.r.admin && user.role !== 'admin') throw new HttpError(403, 'Alleen voor beheerders.');
      }

      // Ingelogd of gekoppeld: env.DB wijst vanaf hier naar de database van het eigen huishouden.
      const handlerEnv = user ? tenantEnv(env, user.household_id, user.id, auth.isOwner(user)) : env;
      const res = await match.r.handler(req, handlerEnv, { params: match.params, user, ctx });
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status >= 500) console.error(e);
      const message = e instanceof HttpError ? e.message : 'Er ging iets mis op de server.';
      return json({ error: message, ...(e instanceof HttpError && e.extra ? e.extra : {}) }, status, cors);
    }
  },

  // Elk uur: meldingen (wekelijkse sommelier-push, drinkvensters, voorraad), wijnnieuws verversen; dagelijks opruimen.
  async scheduled(event, env, ctx) {
    try { await som.runScheduledNotifications(tenantEnv(env, null)); } catch (e) { console.error('notifications', e); }
    // Eigen wijnkelders: elk met zijn eigen meldingen (alleen huishoudens met meldingsvoorkeuren).
    try {
      const hs = (await env.DB.prepare(
        `SELECT DISTINCT h.id FROM households h JOIN users u ON u.household_id = h.id JOIN notification_prefs p ON p.user_id = u.id
         WHERE h.disabled = 0 AND u.disabled = 0`
      ).all()).results;
      for (const h of hs) {
        try { await som.runScheduledNotifications(tenantEnv(env, h.id)); } catch (e) { console.error('notifications', h.id, e); }
      }
    } catch (e) { console.error('notifications huishoudens', e); }
    try { await news.refreshNews(tenantEnv(env, null), { limit: 2 }); } catch (e) { console.error('nieuws', e); }
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at < ? OR absolute_expires_at < ?').bind(now, now),
      env.DB.prepare('DELETE FROM challenges WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM app_link_codes WHERE expires_at < ?').bind(now),
      env.DB.prepare('DELETE FROM invites WHERE used_at IS NULL AND expires_at < ?').bind(now),
      // Tellers: gewone limieten een dag, weeklimieten (q:) 9 dagen, AI-kosten (k:) wat het overzicht nodig heeft.
      env.DB.prepare("DELETE FROM rate_limits WHERE window_start < CASE WHEN key LIKE 'k:%' THEN ? WHEN key LIKE 'q:%' THEN ? ELSE ? END")
        .bind(...[aiCost.COST_KEEP_DAYS, 9, 1].map((days) => Math.floor(Date.now() / 1000) - days * 86400)),
    ]);
  },
};
