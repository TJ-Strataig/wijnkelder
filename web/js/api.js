// Communicatie met de backend. Het sessietoken staat alleen in localStorage van deze app en wordt als Bearer-header meegestuurd.
import { API_BASE } from '../config.js';

const TOKEN_KEY = 'wijnkelder.session';
const USER_KEY = 'wijnkelder.user';
// Een demobezoek geldt alleen in dit tabblad en laat de eigen login op dit apparaat staan.
const DEMO_KEY = 'wijnkelder.demo';
function demoSession() { try { return JSON.parse(sessionStorage.getItem(DEMO_KEY) || 'null'); } catch { return null; } }

export const session = {
  get demo() { return !!demoSession(); },
  setDemo({ token, user }) { sessionStorage.setItem(DEMO_KEY, JSON.stringify({ token, user })); },
  get token() { const demo = demoSession(); if (demo) return demo.token; try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  get user() { const demo = demoSession(); if (demo) return demo.user; try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch { return null; } },
  set({ token, user }) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() {
    if (demoSession()) return sessionStorage.removeItem(DEMO_KEY);
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
};

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data || null; }
}

export function photoUrl(path) {
  return path ? `${API_BASE}${path}` : null;
}

async function request(method, path, body, { raw = false, contentType } = {}) {
  const headers = {};
  if (session.token) headers['Authorization'] = `Bearer ${session.token}`;
  let payload = body;
  if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  } else if (contentType) {
    headers['Content-Type'] = contentType;
  }
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, { method, headers, body: payload, credentials: 'omit', mode: 'cors' });
  } catch {
    throw new ApiError(0, 'Geen verbinding met de server.');
  }
  if (res.status === 401) {
    const demo = session.demo;
    session.clear();
    window.dispatchEvent(new CustomEvent('wk:logout', { detail: { demo } }));
    throw new ApiError(401, demo ? 'De demo is gesloten.' : 'Je bent uitgelogd. Log opnieuw in.');
  }
  if (raw) {
    if (!res.ok) throw new ApiError(res.status, 'Downloaden mislukt.');
    return res;
  }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (data.demo && !res.ok) window.dispatchEvent(new CustomEvent('wk:readonly', { detail: data.error }));
  if (data.late_status) throw new ApiError(data.late_status, data.error, data); // fout in een antwoord dat al begonnen was (keepAlive op de server)
  if (!res.ok) throw new ApiError(res.status, data.error || `Fout ${res.status}`, data);
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b ?? {}),
  put: (p, b) => request('PUT', p, b),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
  upload: (blob) => request('POST', '/api/photos', blob, { contentType: blob.type || 'image/jpeg' }),
  uploadThumb: (key, blob) => request('POST', `/api/thumbs/${encodeURIComponent(key)}`, blob, { contentType: 'image/jpeg' }),
  download: (p) => request('GET', p, undefined, { raw: true }),
};
