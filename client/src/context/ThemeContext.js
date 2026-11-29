import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';

// public/index.html reads the same key before the app loads.
const THEME_KEY = 'campuscash_theme';
const ThemeContext = createContext(null);

function initialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Storage is blocked, so follow the system setting.
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(initialTheme);

  // Layout effect, so the page never paints one frame in the previous theme.
  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Follows changes made in other tabs. A null key means storage was cleared.
  useEffect(() => {
    const sync = (event) => {
      if (event.key === THEME_KEY || event.key === null) setTheme(initialTheme());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  // Saved only on an explicit choice, so everyone else keeps following their system setting.
  const toggleTheme = useCallback(() => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // The choice then lasts until reload.
    }
  }, [theme]);

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
