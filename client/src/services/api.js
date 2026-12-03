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

export class ApiError extends Error {
  constructor(message, status, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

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
      // Ignore a late 401 that belongs to a token we have already replaced.
      if (response.status === 401 && token && token === tokenStore.get()) onUnauthorized();
      throw new ApiError(data?.error || `Request failed (${response.status})`, response.status, data?.fields);
    }
    if (!data) throw new ApiError('The server sent an unreadable response.', response.status);
    return data;
  } catch (error) {
    if (error instanceof ApiError || signal?.aborted) throw error;
    throw new ApiError(method === 'GET'
      ? 'Cannot reach the server. Check your connection and try again.'
      : 'No response from the server. Refresh to check whether your change was saved before retrying.', 0);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export const api = {
  get: (path, options) => request('GET', path, options),
  post: (path, body) => request('POST', path, { body }),
  patch: (path, body) => request('PATCH', path, { body }),
};
