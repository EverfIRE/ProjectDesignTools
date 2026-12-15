export function isSmartAttachmentMobile(win) {
  return win.navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(win.navigator.userAgent);
}

export async function startSmartAttachmentCamera(win) {
  if (!isSmartAttachmentMobile(win) || !win.isSecureContext || !win.navigator.mediaDevices?.getUserMedia) {
    throw Error('拍摄上传需要使用移动端，并通过 HTTPS 打开');
  }
  return win.navigator.mediaDevices.getUserMedia({ video:{ facingMode:{ ideal:'environment' } }, audio:false });
}

export async function captureSmartAttachmentPhoto(video) {
  const doc = video.ownerDocument;
  if (!video.videoWidth || !video.videoHeight) throw Error('相机尚未就绪');
  const canvas = doc.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .9));
  if (!blob) throw Error('无法生成图片');
  return new doc.defaultView.File([blob], '拍摄-' + Date.now() + '.jpg', { type:'image/jpeg' });
}
