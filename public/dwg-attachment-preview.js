import { DXF_MAX_BYTES } from './core/project-asset-dxf.js';
import { renderDxfAttachment } from './dxf-attachment-preview.js';

const workerUrl = new URL('./dwg-attachment-worker.js', import.meta.url);
const previewError = '无法读取 DWG 二维图纸，请下载原件查看';

export async function renderDwgAttachment(bytes, document, { signal, check } = {}) {
  signal?.throwIfAborted();
  const win = document.defaultView;
  if (!win?.Worker) throw Error(previewError);
  const worker = new win.Worker(workerUrl, { type:'module' });
  let rejectOnAbort, timer;
  try {
    const converted = await new Promise((resolve, reject) => {
      rejectOnAbort = () => reject(signal.reason);
      signal?.addEventListener('abort', rejectOnAbort, { once:true });
      worker.addEventListener('message', ({ data }) => {
        if (data instanceof Uint8Array && data.length > 0 && data.length <= DXF_MAX_BYTES) resolve(data);
        else reject(Error(previewError));
      }, { once:true });
      worker.addEventListener('error', event => {
        event.preventDefault();
        reject(Error(previewError));
      }, { once:true });
      timer = win.setTimeout(() => reject(Error('读取 DWG 预览超时，请下载原件查看')), 15_000);
      worker.postMessage(bytes, [bytes.buffer]);
    });
    signal?.throwIfAborted();
    check?.();
    try {
      return renderDxfAttachment(converted, document, { signal, format:'DWG' });
    } catch (error) {
      signal?.throwIfAborted();
      throw Error(previewError, { cause:error });
    }
  } finally {
    win.clearTimeout(timer);
    signal?.removeEventListener('abort', rejectOnAbort);
    worker.terminate();
  }
}
