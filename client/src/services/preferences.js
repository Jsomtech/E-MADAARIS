const THEME_KEY = 'emadaaris.theme';

let mediaQuery = null;
let systemListener = null;

export function getStoredTheme() {
  try {
    const val = localStorage.getItem(THEME_KEY);
    return val === 'light' || val === 'dark' || val === 'auto' ? val : 'auto';
  } catch {
    return 'auto';
  }
}

export function resolveTheme(theme) {
  if (theme === 'dark' || theme === 'light') return theme;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function applyTheme(theme = getStoredTheme(), { persist = true } = {}) {
  const mode = theme === 'light' || theme === 'dark' ? theme : 'auto';
  if (persist) {
    try { localStorage.setItem(THEME_KEY, mode); } catch { /* ignore storage failure */ }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', resolveTheme(mode));
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    if (!mediaQuery) mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    if (systemListener) {
      mediaQuery.removeEventListener?.('change', systemListener);
      systemListener = null;
    }
    if (mode === 'auto') {
      systemListener = () => {
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('data-theme', mediaQuery.matches ? 'dark' : 'light');
        }
      };
      mediaQuery.addEventListener?.('change', systemListener);
    }
  }
  return mode;
}

export function initPreferences() {
  applyTheme(getStoredTheme(), { persist: false });
}
