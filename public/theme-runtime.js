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

// Keep the workspace mounted, including directory handles, editor drafts and
// canvas transforms. The full-screen view isolates preview colors and shortcuts.
function installThemeNavigation() {
  let screen, frame;
  const active = () => history.state?.wenshuThemeView === location.href;
  const remember = () => history.pushState({...history.state, wenshuThemeView:location.href}, '');
  function show() {
    if (screen) return;
    screen = document.createElement('dialog');
    screen.className = 'theme-screen';
    screen.dataset.resourceLibraryDisabled = '';
    screen.setAttribute('aria-label', '主题色系');
    frame = document.createElement('iframe');
    frame.title = '主题色系';
    frame.src = '/theme.html';
    frame.addEventListener('wenshu:themeback', back);
    frame.addEventListener('load', () => {
      const control = frame?.contentDocument?.getElementById('theme-back');
      if (control) control.focus({preventScroll:true});
      else if (screen) {
        const retry = document.createElement('button');
        retry.textContent = '主题设置未能载入，返回';
        retry.onclick = back;
        screen.replaceChildren(retry);
      }
    });
    screen.append(frame);
    screen.addEventListener('cancel', event => { event.preventDefault(); back(); });
    document.body.append(screen);
    screen.showModal();
  }
  function back() {
    if (active()) history.back();
    else leave();
  }
  function leave() {
    if (!screen) return;
    if (frame.contentDocument?.documentElement.dataset.themeDirty === 'true' &&
        !confirm('主题修改尚未保存。放弃本次调色并返回？')) {
      remember();
      return;
    }
    screen.close();
    screen.remove();
    screen = frame = null;
  }
  document.addEventListener('click', event => {
    if (!event.target.closest?.('.theme-entry') || event.defaultPrevented) return;
    event.preventDefault();
    if (!screen) { remember(); show(); }
  });
  window.addEventListener('popstate', () => active() ? show() : leave());
  if (active()) show();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  createThemeRuntime({ window, document, listen: !document.documentElement.hasAttribute('data-theme-editor') });
  if (document.querySelector('#sidebar, #workspace-sidebar')) installThemeNavigation();
}
