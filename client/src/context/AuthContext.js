import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore, TOKEN_KEY } from '../services/api';

const AuthContext = createContext(null);
const UNDO_KEY = 'campuscash_undo_delete';
// Kept for this tab only: the undo token is a credential for 24 hours, so it never goes in localStorage.
let undoFallback = null;
const undoStore = {
  get() {
    try {
      return sessionStorage.getItem(UNDO_KEY) || undoFallback;
    } catch {
      return undoFallback;
    }
  },
  set(token) {
    undoFallback = token;
    try {
      if (token) sessionStorage.setItem(UNDO_KEY, token);
      else sessionStorage.removeItem(UNDO_KEY);
    } catch {
      // Memory copy above still works until reload.
    }
  },
};

const SIGNED_OUT = { status: 'ready', user: null, profile: null, error: null };

export function AuthProvider({ children }) {
  const [state, setState] = useState({ ...SIGNED_OUT, status: 'loading' });
  const [undoToken, setUndoToken] = useState(() => undoStore.get());

  const logout = useCallback(() => {
    tokenStore.clear();
    setState(SIGNED_OUT);
  }, []);

  const restore = useCallback(async () => {
    const token = tokenStore.get();
    if (!token) {
      setState(SIGNED_OUT);
      return;
    }
    setState({ ...SIGNED_OUT, status: 'loading' });
    try {
      const { user, profile } = await api.get('/auth/me');
      if (token === tokenStore.get()) setState({ ...SIGNED_OUT, user, profile });
    } catch (error) {
      // A 401 has already logged out; anything else keeps the token so the user can retry.
      if (error.status !== 401 && token === tokenStore.get()) setState({ ...SIGNED_OUT, status: 'error', error });
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    restore();
    // Keeps other tabs in step after login or logout. A null key means storage was cleared.
    const sync = (event) => {
      if (event.key === TOKEN_KEY || event.key === null) restore();
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [logout, restore]);

  const authenticate = useCallback(async (path, body) => {
    const { token, user, profile } = await api.post(path, body);
    tokenStore.set(token);
    setState({ ...SIGNED_OUT, user, profile });
    return user;
  }, []);

  const deleteAccount = useCallback(async () => {
    const { undoToken: next } = await api.delete('/auth/account');
    undoStore.set(next);
    setUndoToken(next);
    logout();
  }, [logout]);

  const restoreAccount = useCallback(async () => {
    const { token, user, profile } = await api.post('/auth/account/restore', { undoToken });
    undoStore.set(null);
    setUndoToken(null);
    tokenStore.set(token);
    setState({ ...SIGNED_OUT, user, profile });
    return user;
  }, [undoToken]);

  const dismissUndo = useCallback(() => {
    undoStore.set(null);
    setUndoToken(null);
  }, []);

  const value = useMemo(() => ({
    ...state,
    undoToken,
    deleteAccount,
    restoreAccount,
    dismissUndo,
    logout,
    retry: restore,
    updateSession: (user, profile) => setState((current) => ({ ...current, user, profile })),
    login: (body) => authenticate('/auth/login', body),
    // Registering sends a verification email; the session starts only when the link is used.
    register: (body) => api.post('/auth/register', body),
    verifyEmail: (token) => authenticate('/auth/verify-email', { token }),
    magicLogin: (token) => authenticate('/auth/magic-login', { token }),
  }), [state, undoToken, deleteAccount, restoreAccount, dismissUndo, logout, restore, authenticate]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
