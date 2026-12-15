import { THEME_STORAGE_KEY, readThemePreference, themeCSSVariables, validateTheme } from './core/theme.js';

export function getBrowserStorage(browserWindow) {
  try { return browserWindow.localStorage; }
  catch { return null; }
}

// Only root color tokens are updated. Existing editors, graph data and DOM stay intact.
export function applyTheme(theme, document) {
  const normalized = validateTheme(theme);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(themeCSSVariables(normalized))) root.style.setProperty(name, value);
  root.dataset.wenshuTheme = '1';
  root.dataset.colorScheme = normalized.colorScheme;
  root.style.colorScheme = normalized.colorScheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', normalized.colors.background);
  const EventType = document.defaultView?.CustomEvent;
  if(EventType)document.dispatchEvent(new EventType('wenshu:themechange',{detail:normalized}));
  return normalized;
}

export function createThemeRuntime({ window, document, storage = getBrowserStorage(window), listen = true }) {
  const read = () => readThemePreference(storage);
  const refresh = () => {
    const preference = read();
    applyTheme(preference.theme, document);
    return preference;
  };
  const onStorage = event => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    if (event.storageArea && event.storageArea !== storage) return;
    refresh();
  };
  refresh();
  if (listen) window.addEventListener('storage', onStorage);
  return { read, refresh, dispose() { if (listen) window.removeEventListener('storage', onStorage); } };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  createThemeRuntime({ window, document, listen: !document.documentElement.hasAttribute('data-theme-editor') });
}
