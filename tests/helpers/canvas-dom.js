// The browser primitives are deliberately small. All graph rendering, event
// routing, coordinate conversion, draft handling and callbacks run production code.
export class Element {
  constructor(tag, ownerDocument) {
    if (ownerDocument?.metrics) ownerDocument.metrics.created++;
    this.tagName = tag; this.ownerDocument = ownerDocument; this.children = []; this.parentElement = null;
    this.attributes = new Map(); this.dataset = {}; this.style = {}; this.listeners = new Map(); this.value = '';
    this.classList = {
      contains: name => this.className.split(/\s+/).includes(name),
      toggle: (name, force) => {
        const classes = new Set(this.className.split(/\s+/).filter(Boolean));
        const enabled = force ?? !classes.has(name); enabled ? classes.add(name) : classes.delete(name);
        this.className = [...classes].join(' '); return enabled;
      },
      add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
      remove: (...names) => names.forEach(name => this.classList.toggle(name, false)),
    };
  }
  get className() { return this.attributes.get('class') || ''; }
  set className(value) { this.attributes.set('class', value); }
  setAttribute(name, value) {
    if (this.ownerDocument?.metrics) this.ownerDocument.metrics.attributes++;
    this.attributes.set(name, String(value));
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value);
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  cloneNode(deep = false) {
    const copy = new Element(this.tagName, this.ownerDocument);
    for (const [key, value] of this.attributes) copy.setAttribute(key, value);
    copy.textContent = this.textContent;
    if (deep) copy.append(...this.children.map(child => child.cloneNode(true)));
    return copy;
  }
  insertBefore(child, before) {
    child.remove(); child.parentElement = this;
    const index = this.children.indexOf(before);
    this.children.splice(index < 0 ? this.children.length : index, 0, child);
    return child;
  }
  get lastElementChild() { return this.children.at(-1); }
  append(...children) { for (const child of children) { child.remove(); child.parentElement = this; this.children.push(child); } }
  prepend(child) { child.remove(); child.parentElement = this; this.children.unshift(child); }
  replaceChildren(...children) { if (this.ownerDocument?.metrics) this.ownerDocument.metrics.replacements++; for (const child of this.children) child.parentElement = null; this.children = []; this.append(...children); }
  remove() { if (this.parentElement) { this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; } }
  contains(target) { return target === this || this.children.some(child => child.contains(target)); }
  matches(selector) {
    return selector.split(',').some(part => {
      const s = part.trim();
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      const attr = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(s);
      if (attr) return this.attributes.has(attr[1]) && (attr[2] === undefined || this.getAttribute(attr[1]) === attr[2]);
      return this.tagName === s;
    });
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, listener) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(listener); }
  emit(type, values = {}) {
    const event = { target: this, button: 0, pointerId: 1, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; }, ...values };
    for (const listener of this.listeners.get(type) || []) listener(event);
    return event;
  }
  focus() { const prior = this.ownerDocument.activeElement; this.ownerDocument.activeElement = this; if (prior !== this) prior?.emit('blur'); }
  select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  setPointerCapture(id) { this.capture = id; }
  hasPointerCapture(id) { return this.capture === id; }
  releasePointerCapture() { this.capture = null; }
  getBoundingClientRect() { return { left: 120, top: 80, width: 900, height: 600 }; }
  get clientWidth() { return 900; }
  get clientHeight() { return 600; }
}


/** Only browser primitives are simulated; callbacks execute the real canvas. */
export function installCanvasDOM() {
  const metrics = { created: 0, attributes: 0, replacements: 0 };
  const doc = { activeElement: null, hit: null, metrics,
    createElementNS: (_ns, tag) => new Element(tag, doc),
    createElement: tag => new Element(tag, doc),
    elementFromPoint: () => doc.hit,
  };
  const win = new Element('window', doc), frames = new Map();
  let frameId = 0;
  const globals = { document: doc, window: win, ResizeObserver: class { observe() {} },
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
  };
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  return { doc, win, metrics, frames,
    resetMetrics() { for (const key of Object.keys(metrics)) metrics[key] = 0; },
    flushFrames() { const pending = [...frames.values()]; frames.clear(); for (const callback of pending) callback(0); },
    restore() { frames.clear(); for (const [key, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]; },
  };
}
