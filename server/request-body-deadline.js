import { LARGE_REQUEST_BODY_MS, LARGE_TRANSFER_ABOVE_BYTES, STANDARD_REQUEST_BODY_MS } from '../public/core/project-transfer-deadlines.js';

export function requestBodyTimeouts({ ordinaryMs = STANDARD_REQUEST_BODY_MS, largeMs = LARGE_REQUEST_BODY_MS,
  largeAboveBytes = LARGE_TRANSFER_ABOVE_BYTES } = {}) {
  if (![ordinaryMs, largeMs, largeAboveBytes].every(value => Number.isSafeInteger(value) && value > 0)
    || largeMs < ordinaryMs || largeMs > 2 ** 31 - 1) throw Error('请求体时限设置无效');
  return { ordinaryMs, largeMs, largeAboveBytes };
}

/** Extend a declared body only after its streaming route has checked access and size. */
export function watchRequestBody(request, limits, onTimeout) {
  const { ordinaryMs, largeMs, largeAboveBytes } = limits;
  const started = performance.now();
  const socket = request.socket;
  let idleTimer;
  let deadline = setTimeout(expire, ordinaryMs).unref();
  function onSocketClose() {
    clear();
    if (!request.complete && !request.destroyed) request.destroy();
  }
  function clear() {
    clearTimeout(deadline);
    clearInterval(idleTimer);
    request.off('end', clear);
    request.off('close', clear);
    socket.off('close', onSocketClose);
  }
  function expire() {
    clear();
    if (!request.complete && !request.destroyed) onTimeout();
  }
  request.once('end', clear);
  request.once('close', clear);
  socket.once('close', onSocketClose);
  return maximumBytes => {
    const length = Number(request.headers['content-length']);
    if (!Number.isSafeInteger(length) || length <= largeAboveBytes || length > maximumBytes) return 0;
    if (!request.complete && !request.destroyed && !idleTimer) {
      clearTimeout(deadline);
      deadline = setTimeout(expire, Math.max(1, largeMs - (performance.now() - started))).unref();
      let bytesRead = request.socket.bytesRead;
      let lastProgress = performance.now();
      idleTimer = setInterval(() => {
        if (request.complete || request.destroyed) return clear();
        const bytes = request.socket.bytesRead;
        const now = performance.now();
        if (bytes !== bytesRead) { bytesRead = bytes; lastProgress = now; }
        else if (now - lastProgress >= ordinaryMs) expire();
      }, Math.max(1, Math.min(1000, ordinaryMs / 4))).unref();
    }
    return largeMs;
  };
}
