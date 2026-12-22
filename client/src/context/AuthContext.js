import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setUnauthorizedHandler, tokenStore, TOKEN_KEY } from '../services/api';

const AuthContext = createContext(null);
const SIGNED_OUT = { status: 'ready', user: null, profile: null, error: null };

export function AuthProvider({ children }) {
  const [state, setState] = useState({ ...SIGNED_OUT, status: 'loading' });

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

  const value = useMemo(() => ({
    ...state,
    logout,
    retry: restore,
    login: (body) => authenticate('/auth/login', body),
    // Registering sends a verification email; the session starts only when the link is used.
    register: (body) => api.post('/auth/register', body),
    verifyEmail: (token) => authenticate('/auth/verify-email', { token }),
    magicLogin: (token) => authenticate('/auth/magic-login', { token }),
  }), [state, logout, restore, authenticate]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
