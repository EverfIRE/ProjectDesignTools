import { registerLocalMedia } from './local-media.js';

const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const IMAGE_TYPES = Object.freeze({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' });
const MEDIA_ID = /^a_[a-f0-9]{32}$/;

function imageType(file) {
  if (!file || !Number.isSafeInteger(file.size) || file.size <= 0 || typeof file.name !== 'string' || !file.name.trim()) {
    throw new Error('请选择有效的图片文件。');
  }
  if (file.size > MAX_IMAGE_BYTES) throw new Error('图片不能超过 100 MiB。');
  const extension = file.name.split('.').at(-1).toLowerCase();
  const type = file.type || (Object.hasOwn(IMAGE_TYPES, extension) ? IMAGE_TYPES[extension] : '');
  if (!Object.values(IMAGE_TYPES).includes(type)) throw new Error('请选择 PNG、JPEG、GIF 或 WebP 图片。');
  return type;
}

export function createSmartRichImageUploader(session, origin, assertCurrent) {
  if (!origin.projectId || (origin.shared ? !session.room?.token : !origin.localId || typeof session.putLocalAsset !== 'function')) return undefined;

  return async function uploadRichTextImage(file, assertPlacement) {
    const check = () => {
      assertCurrent();
      assertPlacement?.();
    };
    check();
    const mime = imageType(file);
    let asset, expectedUrl, localBlob;
    if (origin.shared) {
      const token = session.room?.token;
      if (!token || session.room.projectId !== origin.projectId) throw new Error('当前会话未获得此项目的媒体上传授权。');
      const assetsUrl = `/api/projects/${encodeURIComponent(origin.projectId)}/assets`;
      const response = await fetch(`${assetsUrl}?name=${encodeURIComponent(file.name)}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime }, body: file,
        redirect: 'error', signal: AbortSignal.timeout(300000),
      });
      const body = await response.json().catch(() => null);
      check();
      if (session.room?.token !== token || session.room?.projectId !== origin.projectId) throw new Error('项目会话已改变。');
      if (!response.ok) throw new Error(body?.message || body?.error || '图片上传失败。');
      asset = body?.asset;
      expectedUrl = `${assetsUrl}/${asset?.id}`;
    } else {
      localBlob = file.slice(0, file.size, mime);
      asset = await session.putLocalAsset({ blob: localBlob, name: file.name, mime }, { beforeWrite:check });
      check();
      expectedUrl = `local-asset:${asset?.id}`;
    }
    if (typeof asset?.id !== 'string' || !MEDIA_ID.test(asset.id) || asset.url !== expectedUrl) {
      throw new Error('媒体服务返回了无效的图片地址。');
    }
    if (localBlob) registerLocalMedia(origin.localId, { ...asset, blob: localBlob });
    const alt = (typeof asset.name === 'string' ? asset.name : file.name).replace(/[\u0000-\u001f\u007f-\u009f]/gu, '').slice(0, 256);
    return { src: expectedUrl, alt };
  };
}
