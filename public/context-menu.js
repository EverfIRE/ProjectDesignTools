/** Scoped context menus. Resolvers supply plain source IDs and synchronous validity guards. */
// Library dialogs and smart-table menus share the owning page's save guard.
const pageRefresh = new WeakMap();
export const pageRefreshAction = doc => pageRefresh.get(doc);

const NATIVE_CONTEXT = [
  'input', 'textarea', 'select', 'option', '[role="textbox"]',
  'audio', 'video', 'iframe', 'object', 'embed',
  '[data-native-context-menu]', '[data-context-menu="native"]',
].join(',');

function sourceSnapshot(value, seen = new Set()) {
  if (value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value)) return value;
  if (typeof value !== 'object' || seen.has(value)) throw new TypeError('Context menu source must contain acyclic plain data');
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) throw new TypeError('Context menu source must contain plain data');
  seen.add(value);
  const copy = Array.isArray(value) ? value.map(item => sourceSnapshot(item, seen))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sourceSnapshot(item, seen)]));
  seen.delete(value);
  return Object.freeze(copy);
}

function elementTarget(event) {
  const target = event.target;
  return target?.closest ? target : target?.parentElement || null;
}

function preservesNativeMenu(target, doc, allowGraphCanvas) {
  if (!target || target.closest(NATIVE_CONTEXT) || (!allowGraphCanvas&&target.closest('.graph-svg')) || target.isContentEditable) return true;
  if (target.closest('canvas,.ws-editor') && (!pageRefresh.has(doc) ||
      !target.closest('.ws-editor,.board-canvas,.model-review,[data-material-canvas],[data-attachment-pdf-canvas],[data-resource-board]'))) return true;
  const editable = target.closest('[contenteditable]');
  if (editable && editable.getAttribute('contenteditable') !== 'false') return true;
  const selection = doc.getSelection?.();
  return !!selection && selection.rangeCount > 0 && !selection.isCollapsed;
}

const stop = event => { event.preventDefault(); event.stopImmediatePropagation(); };

/**
 * resolveContext(target, event) => {label, source, isCurrent(source), items} | null.
 * Items: {id, label, shortcut?, danger?, enabled?: boolean | function, run(source,event)},
 * 'divider', or {kind:'separator'}. Never put mutable application state in source.
 * Call close() on explicit navigation and destroy() when removing this integration.
 */
export function mountContextMenu({root = globalThis.document, resolveContext, refreshPage, allowGraphCanvas = false, onError = () => {}} = {}) {
  const doc = root?.nodeType === 9 ? root : root?.ownerDocument;
  const view = doc?.defaultView;
  if (!root?.addEventListener || !doc?.body || typeof resolveContext !== 'function') throw new TypeError('A context menu requires a DOM root and resolver');
  let active = null, disposed = false, recentActivation = null;
  const cleanup = [];
  if (refreshPage && root === doc) {
    const action = {id:'refresh-page', label:'刷新页面', run:refreshPage};
    pageRefresh.set(doc, action);
    cleanup.push(() => { if (pageRefresh.get(doc) === action) pageRefresh.delete(doc); });
  }
  const report = error => { try { onError(error); } catch { /* Reporting must not leave a stranded menu. */ } };
  const listen = (target, name, handler, options) => {
    if (!target?.addEventListener) return;
    target.addEventListener(name, handler, options);
    cleanup.push(() => target.removeEventListener(name, handler, options));
  };
  const withinScope = target => target && (target === root || root.contains?.(target));
  const connected = target => !!target && (typeof target.isConnected === 'boolean' ? target.isConnected : doc.contains(target));
  const check = (predicate, source, fallback = true) => {
    try {
      const value = typeof predicate === 'function' ? predicate(source) : predicate ?? fallback;
      if (value && typeof value.then === 'function') throw new TypeError('Context menu guards must be synchronous');
      return !!value;
    } catch (error) { report(error); return false; }
  };
  const current = state => connected(state.target) && withinScope(state.target) && check(state.isCurrent, state.source, false);
  const available = state => state.rows.filter(row => !row.button.disabled);
  const focus = element => { if (connected(element)) element.focus?.({preventScroll: true}); };
  const focusRow = row => {
    if (!row) return;
    focus(row.button);
    row.button.scrollIntoView?.({block: 'nearest', inline: 'nearest'});
  };
  const observer = view?.MutationObserver ? new view.MutationObserver(() => refresh()) : null;

  function close({restoreFocus = false} = {}) {
    const previous = active;
    active = null;
    observer?.disconnect();
    if (!previous) return;
    previous.menu.remove();
    if (restoreFocus) focus(connected(previous.previousFocus) ? previous.previousFocus : previous.target);
  }

  function refresh() {
    const state = active;
    if (!state) return;
    if (!current(state)) { close(); return; }
    for (const row of state.rows) {
      row.button.disabled = !check(row.item.enabled, state.source);
      row.button.setAttribute('aria-disabled', String(row.button.disabled));
    }
    if (state.rows.some(row => row.button === doc.activeElement && row.button.disabled)) {
      const first = available(state)[0];
      if (first) focusRow(first); else focus(state.menu);
    }
  }

  // Scrolling a result into view or opening a dialog can queue a scroll or
  // visualViewport event for the next frame, after the menu is already open.
  // Dismiss only when the geometry has changed since the menu was positioned.
  function viewportKey() {
    const v = view?.visualViewport;
    return v && [v.offsetLeft, v.offsetTop, v.width, v.height, v.scale].join(',');
  }

  function position(state, point) {
    const viewport = view?.visualViewport;
    const viewportLeft = Math.max(0, viewport?.offsetLeft || 0), viewportTop = Math.max(0, viewport?.offsetTop || 0);
    const viewportRight = viewportLeft + (viewport?.width || view?.innerWidth || doc.documentElement.clientWidth || 1);
    const viewportBottom = viewportTop + (viewport?.height || view?.innerHeight || doc.documentElement.clientHeight || 1);
    const parentBounds = state.menu.parentElement?.matches('dialog') && state.menu.parentElement.getBoundingClientRect();
    const left = Math.max(viewportLeft, parentBounds ? parentBounds.left : viewportLeft);
    const top = Math.max(viewportTop, parentBounds ? parentBounds.top : viewportTop);
    const width = Math.max(1, Math.min(viewportRight, parentBounds ? parentBounds.right : viewportRight) - left);
    const height = Math.max(1, Math.min(viewportBottom, parentBounds ? parentBounds.bottom : viewportBottom) - top);
    const gap = Math.min(8, Math.floor(width / 4), Math.floor(height / 4));
    const availableWidth = width - gap * 2, availableHeight = height - gap * 2;
    // Border-box sizing cannot shrink padding or borders, even under max-width.
    const shortestSide = Math.min(availableWidth, availableHeight);
    const border = shortestSide >= 3 ? 1 : 0;
    const padding = Math.max(0, Math.min(5, (shortestSide - border * 2 - 1) / 2));
    state.menu.style.borderWidth = `${border}px`;
    state.menu.style.padding = `${padding}px`;
    state.menu.style.maxWidth = `${availableWidth}px`;
    state.menu.style.maxHeight = `${availableHeight}px`;
    const bounds = state.menu.getBoundingClientRect();
    const menuWidth = Math.min(bounds.width, availableWidth), menuHeight = Math.min(bounds.height, availableHeight);
    state.menu.style.left = `${Math.max(left + gap, Math.min(point.x, left + width - gap - menuWidth))}px`;
    state.menu.style.top = `${Math.max(top + gap, Math.min(point.y, top + height - gap - menuHeight))}px`;
  }

  function activate(state, row, event) {
    stop(event);
    if (active !== state) return;
    if (!current(state) || !check(row.item.enabled, state.source) || typeof row.item.run !== 'function') { close(); return; }
    recentActivation = {bounds: state.menu.getBoundingClientRect(), time: Date.now()};
    close({restoreFocus: true});
    // Keep invocation in this input gesture, including clipboard-write actions.
    try {
      const result = row.item.run(state.source, event);
      if (result && typeof result.then === 'function') Promise.resolve(result).catch(report);
    } catch (error) { report(error); }
  }

  function open(event, keyboard = false) {
    if (disposed || event.defaultPrevented) return;
    const target = elementTarget(event);
    close();
    if (!withinScope(target) || preservesNativeMenu(target, doc, allowGraphCanvas)) return;
    let context, source;
    try {
      context = resolveContext(target, event);
      const refresh = pageRefreshAction(doc);
      if (!context && refresh && root === doc && !target.closest('a[href], [role="menu"], dialog form')) {
        const href = view.location.href;
        context = { label:'页面操作', isCurrent:() => view.location.href === href, items:[] };
      }
      if (!context) return;
      if (refresh) context = {...context, items:[...(context.items || []), 'divider', refresh]};
      if (typeof context.isCurrent !== 'function') throw new TypeError('Context menus require an isCurrent(source) guard');
      source = sourceSnapshot(context.source ?? {});
    } catch (error) { report(error); return; }
    const menu = doc.createElement('div');
    menu.className = 'wenshu-context-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', context.label || '操作');
    menu.setAttribute('aria-orientation', 'vertical');
    menu.tabIndex = -1;
    const state = {menu, source, isCurrent: context.isCurrent, target, previousFocus: doc.activeElement, rows: []};
    if (!current(state)) return;
    for (const item of context.items || []) {
      if (item === 'divider' || item?.kind === 'separator') {
        if (!state.rows.length || menu.children[menu.children.length - 1]?.getAttribute('role') === 'separator') continue;
        const divider = doc.createElement('div'); divider.className = 'wenshu-context-menu-separator'; divider.setAttribute('role', 'separator'); menu.append(divider);
        continue;
      }
      if (!item || typeof item.label !== 'string' || typeof item.run !== 'function') continue;
      // Capture the callbacks too, so a reused caller array cannot swap the operation.
      const action = {id: item.id, label: item.label, shortcut: item.shortcut, danger: item.danger, enabled: item.enabled, run: item.run};
      const button = doc.createElement('button');
      button.type = 'button'; button.className = 'wenshu-context-menu-item'; button.tabIndex = -1;
      button.setAttribute('role', 'menuitem');
      if (action.id != null) button.setAttribute('data-context-action', String(action.id));
      if (action.danger) button.classList.add('is-danger');
      const label = doc.createElement('span'); label.className = 'wenshu-context-menu-label'; label.textContent = action.label; button.append(label);
      if (action.shortcut) {
        const shortcut = doc.createElement('span'); shortcut.className = 'wenshu-context-menu-shortcut'; shortcut.textContent = String(action.shortcut); shortcut.setAttribute('aria-hidden', 'true'); button.append(shortcut);
      }
      const row = {item: action, button}; state.rows.push(row);
      button.addEventListener('click', click => activate(state, row, click));
      menu.append(button);
    }
    const last = menu.children[menu.children.length - 1];
    if (last?.getAttribute('role') === 'separator') last.remove();
    if (!state.rows.length) return;
    stop(event);
    recentActivation = null;
    active = state;
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) menu.addEventListener(type, inner => {
      if (type === 'contextmenu' || type === 'dblclick') inner.preventDefault();
      inner.stopPropagation();
    });
    (target.closest('dialog[open]') || doc.body).append(menu);
    refresh();
    if (active !== state) return;
    const bounds = target.getBoundingClientRect?.() || {left: 0, bottom: 0};
    const hasCoordinates = Number.isFinite(event.clientX) && Number.isFinite(event.clientY);
    position(state, keyboard || !hasCoordinates ? {x: bounds.left, y: bounds.bottom} : {x: event.clientX, y: event.clientY});
    state.viewport = viewportKey();
    state.scroll = new Map();
    for (let el = target; el; el = el.parentElement) {
      if (Number.isFinite(el.scrollTop)) state.scroll.set(el, [el.scrollLeft, el.scrollTop]);
    }
    focusRow(available(state)[0]);
    if (!available(state).length) focus(menu);
    observer?.observe(root, {childList: true, subtree: true});
  }

  function menuKey(event) {
    const state = active;
    if (!state) return;
    if (event.key === 'Escape') { stop(event); close({restoreFocus: true}); return; }
    if (!state.menu.contains(event.target)) { close(); return; }
    if (event.key === 'Tab') { event.stopImmediatePropagation(); close({restoreFocus: true}); return; }
    // Suppress editor shortcuts while the menu owns keyboard focus.
    event.stopImmediatePropagation();
    if (!current(state)) { event.preventDefault(); close(); return; }
    refresh();
    const rows = available(state), selected = rows.findIndex(row => row.button === doc.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      if (!rows.length) return;
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
        : event.key === 'ArrowDown' ? (selected + 1) % rows.length : selected < 0 ? rows.length - 1 : (selected - 1 + rows.length) % rows.length;
      focusRow(rows[index]);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (selected >= 0 && !event.repeat) activate(state, rows[selected], event);
    }
  }

  function preventTrailingDoubleClick(event) {
    if (event.type === 'click' && event.detail === 1) recentActivation = null;
    if (!recentActivation || Date.now() - recentActivation.time > 500 || (event.type !== 'dblclick' && !(event.detail > 1))) return;
    const {left, top, right, bottom} = recentActivation.bounds;
    if (Number.isFinite(event.clientX) && Number.isFinite(event.clientY) && event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) stop(event);
  }

  listen(root, 'contextmenu', event => open(event));
  listen(root, 'keydown', event => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey)) open(event, true);
  });
  listen(doc, 'keydown', menuKey, true);
  listen(doc, 'pointerdown', event => { if (active && !active.menu.contains(event.target)) close(); }, true);
  listen(doc, 'wheel', event => { if (active && !active.menu.contains(event.target)) close(); }, {capture: true, passive: true});
  listen(doc, 'scroll', event => {
    if (!active || active.menu.contains(event.target)) return;
    const el = event.target === doc ? doc.scrollingElement : event.target;
    const before = active.scroll?.get(el);
    if (!before || before[0] !== el.scrollLeft || before[1] !== el.scrollTop) close();
  }, true);
  listen(doc, 'click', preventTrailingDoubleClick, true);
  listen(doc, 'dblclick', preventTrailingDoubleClick, true);
  listen(doc, 'visibilitychange', () => { if (doc.hidden) close(); });
  for (const type of ['hashchange', 'popstate', 'pagehide', 'resize', 'blur']) listen(view, type, () => close());
  for (const type of ['resize', 'scroll']) listen(view?.visualViewport, type, () => {
    if (active && active.viewport !== viewportKey()) close();
  });
  return {
    close,
    refresh,
    get isOpen() { return !!active; },
    destroy() {
      if (disposed) return;
      disposed = true; close(); recentActivation = null;
      for (const remove of cleanup.splice(0)) remove();
    },
  };
}
