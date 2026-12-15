const identifier = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u;
const wikiIdParams = new Set(['focusBlock', 'focusModule', 'smartBlock', 'smartTable', 'smartView']);

function isResourceId(value) {
  const [kind, owner, container, block, index, ...extra] = value.split(':');
  if (index !== undefined || extra.length) {
    return kind === 'media' && ['page', 'home'].includes(owner) &&
      identifier.test(container) && identifier.test(block) && /^(0|[1-9]\d{0,5})$/u.test(index) && !extra.length;
  }
  if (!owner || !identifier.test(owner)) return false;
  if (['page', 'home'].includes(kind)) return !!container && identifier.test(container) && block === undefined;
  return ['resource', 'doc'].includes(kind) && container === undefined;
}

export function parseWikiTarget(hash) {
  if (hash === '' || hash === '#/home') return {kind: 'home'};
  const match = /^#\/(page|resource)\/([^/]+)$/u.exec(hash);
  if (!match) return null;
  try {
    const [, kind, raw] = match;
    const id = decodeURIComponent(raw);
    return (kind === 'page' ? identifier.test(id) : isResourceId(id)) ? {kind, id} : null;
  } catch {
    return null;
  }
}

/** Interpret a workspace URL as an address without following or resolving it on the network. */
export function parseProjectLink(input, {origin, sharedOnly = false} = {}) {
  if (typeof input !== 'string' || input.length > 4096 || /[\s\\\u0000-\u001f\u007f]/u.test(input)) return null;
  const absolute = /^https?:\/\/[^/?#]+/iu.exec(input);
  const suffix = absolute ? input.slice(absolute[0].length) : input;
  if (!absolute && (!origin || !suffix.startsWith('/'))) return null;
  const path = suffix.split(/[?#]/u, 1)[0] || '/';
  if (!['/', '/index.html', '/graph.html'].includes(path)) return null;
  let url;
  try {
    url = new URL(input, origin);
    if (origin && url.origin !== new URL(origin).origin) return null;
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== path) return null;
  const graph = path === '/graph.html';
  const params = url.searchParams;
  const seen = new Set();
  for (const [key, value] of params) {
    if (seen.has(key)) return null;
    seen.add(key);
    if (key === 'project' || key === 'local' || graph && (key === 'doc' || key === 'page') || !graph && wikiIdParams.has(key)) {
      if (!identifier.test(value)) return null;
    } else if (graph || key !== 'view' || value !== 'read') return null;
  }
  const project = params.get('project'), local = params.get('local');
  if (Boolean(project) === Boolean(local) || sharedOnly && !project) return null;
  const docId = params.get('doc');
  const target = graph ? docId && !url.hash && {kind: 'document', id: docId} : parseWikiTarget(url.hash);
  if (!target) return null;
  const focus = Object.fromEntries([...params].filter(([key])=>wikiIdParams.has(key) || graph && key === 'page'));
  return {origin:url.origin,projectId:project || local,storage:project ? 'shared' : 'local',target,
    ...(Object.keys(focus).length ? {focus}: {})};
}
