// A separate CSP applies to this worker only. External copies use browser
// CORS without credentials or a referrer. No server-side proxy is involved.
export async function readImageBytes(url, limit, {download = false, signal} = {}) {
  const request = await fetch(url, {
    signal, mode: 'cors', credentials: download ? 'same-origin' : 'omit',
    referrerPolicy: 'no-referrer', redirect: 'error',
  });
  if (!request.ok || !request.body || Number(request.headers.get('content-length')) > limit) {
    await request.body?.cancel();
    throw new Error('无法读取图片或图片过大');
  }
  const reader = request.body.getReader(), parts = [];
  let total = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw new Error('图片过大'); }
    parts.push(value);
  }
  return new Blob(parts, {type:request.headers.get('content-type') || ''});
}

if (typeof DedicatedWorkerGlobalScope !== 'undefined' && self instanceof DedicatedWorkerGlobalScope &&
    self.location.pathname === '/local-image-worker.js') {
  self.onmessage = async ({data}) => {
    try {
      const url = new URL(data.url);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.origin === self.location.origin)
        throw new Error();
      self.postMessage(await readImageBytes(url.href, data.limit));
    } catch { self.postMessage(null); }
  };
}
