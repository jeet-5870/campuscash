const BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000/api';
export const API_BASE = BASE_URL;
const TIMEOUT_MS = 15000;
export const TOKEN_KEY = 'campuscash_token';

// Used only when the browser blocks storage; the session then lasts until reload.
let fallbackToken = null;

export const tokenStore = {
  get() {
    try {
      return localStorage.getItem(TOKEN_KEY) || fallbackToken;
    } catch {
      return fallbackToken;
    }
  },
  set(token) {
    try {
      localStorage.setItem(TOKEN_KEY, token);
      fallbackToken = null;
    } catch {
      fallbackToken = token;
    }
  },
  clear() {
    fallbackToken = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Nothing was persisted.
    }
  },
};

const MESSAGES = {
  offline: "Can't connect right now. Check your internet and try again.",
  server: 'Something went wrong on our side. Please try again in a moment.',
  session: 'Your session ended. Please sign in again.',
  denied: "You don't have access to this page.",
  missing: "We couldn't find what you're looking for.",
  limited: 'Too many tries. Please wait a minute and try again.',
};

// The server already words expected problems (wrong password, full seats) in plain language.
// Anything technical or missing is replaced here, so status codes and raw errors never reach the screen.
function friendlyMessage(status, message, keepServerMessage) {
  if (keepServerMessage) return message;
  if (status === 429) return MESSAGES.limited;
  if (status >= 500) return MESSAGES.server;
  if (message) return message;
  return { 401: MESSAGES.session, 403: MESSAGES.denied, 404: MESSAGES.missing }[status] || MESSAGES.server;
}

export class ApiError extends Error {
  constructor(message, status, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const DEFAULT_MAINTENANCE = "CampusCash is undergoing scheduled maintenance. We'll be back shortly.";
let maintenance = process.env.REACT_APP_MAINTENANCE === 'true' ? { message: DEFAULT_MAINTENANCE } : null;
const maintenanceListeners = new Set();

// Set by a 503 { maintenance: true } reply, or at build time by REACT_APP_MAINTENANCE. Cleared by a page reload.
export const maintenanceStore = {
  get: () => maintenance,
  subscribe(listener) {
    maintenanceListeners.add(listener);
    return () => maintenanceListeners.delete(listener);
  },
  set(message) {
    const next = message || DEFAULT_MAINTENANCE;
    if (maintenance?.message === next) return;
    maintenance = { message: next };
    maintenanceListeners.forEach((listener) => listener());
  },
};

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (handler) => { onUnauthorized = handler; };

async function request(method, path, { body, signal, auth = true } = {}) {
  const token = auth ? tokenStore.get() : null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, TIMEOUT_MS);
  signal?.addEventListener('abort', abort);

  try {
    const response = await fetch(`${BASE_URL}${path}`, {
      method,
      signal: controller.signal,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 503 && data?.maintenance === true) maintenanceStore.set(data.error);
      // Ignore a late 401 that belongs to a token we have already replaced.
      if (response.status === 401 && token && token === tokenStore.get()) onUnauthorized();
      const failure = new ApiError(friendlyMessage(response.status, data?.error, data?.maintenance === true), response.status, data?.fields);
      failure.needsVerification = data?.needsVerification === true;
      throw failure;
    }
    if (!data) throw new ApiError(MESSAGES.server, response.status);
    return data;
  } catch (error) {
    if (error instanceof ApiError || signal?.aborted) throw error;
    throw new ApiError(method === 'GET' ? MESSAGES.offline : `${MESSAGES.offline} Your last change may not have been saved.`, 0);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export const api = {
  get: (path, options) => request('GET', path, options),
  post: (path, body) => request('POST', path, { body }),
  patch: (path, body) => request('PATCH', path, { body }),
  delete: (path) => request('DELETE', path),
};
