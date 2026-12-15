import { PROJECT_ASSET_ACCEPT, projectAssetMime } from './core/project-asset-types.js';
import { SMART_ATTACHMENT_LIMIT, smartAttachmentUploadLimit } from './core/smart-document-attachment.js';
import { captureSmartAttachmentPhoto, isSmartAttachmentMobile, startSmartAttachmentCamera } from './smart-attachment-camera.js';

const fileAccept = PROJECT_ASSET_ACCEPT.split(',').filter(extension => !projectAssetMime('file' + extension).startsWith('image/')).join(',');
const uploadType = 'application/vnd.wenshu.smart-form-submission';

export function makeSmartFormSubmission(requestId, schemaRevision, answers) {
  const values = {};
  const files = [];
  const bytes = [];
  for (const { question, value } of answers) {
    if (question.type !== 'attachment') {
      values[question.id] = value;
      continue;
    }
    for (const { file, captured } of value) {
      files.push({ questionId:question.id, name:file.name, mime:file.type, size:file.size, captured });
      bytes.push(file);
    }
  }
  const input = { requestId, schemaRevision, values };
  if (!files.length) return JSON.stringify(input);
  const metadata = new TextEncoder().encode(JSON.stringify({ ...input, files }));
  if (metadata.byteLength > 1024 * 1024) throw Error('填写内容和附件名称过多，请减少后重试');
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, metadata.byteLength);
  return new Blob([size, metadata, ...bytes], { type:uploadType });
}

export function publishedAttachmentControl(question, descriptionId) {
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function button(text, attribute) {
    const node = element('button', text);
    node.type = 'button';
    node.setAttribute(attribute, '');
    return node;
  }
  const group = element('div');
  group.dataset.formAttachment = question.id;
  group.className = 'sf-attachment';
  if (descriptionId) group.setAttribute('aria-describedby', descriptionId);
  const actions = element('div');
  actions.className = 'sf-attachment-actions';
  const choose = button('添加文件', 'data-form-attachment-add');
  const input = element('input');
  input.type = 'file';
  input.multiple = input.hidden = true;
  input.accept = question.cameraOnly ? fileAccept : PROJECT_ASSET_ACCEPT;
  actions.append(choose, input);
  if (question.cameraOnly) group.append(element('p', '图片仅可通过移动端拍摄上传。'));
  group.append(actions);
  const list = element('ul');
  const status = element('p');
  status.setAttribute('role', 'status');
  status.hidden = true;
  group.append(list, status);

  const camera = button('拍摄上传', 'data-form-attachment-camera');
  const take = button('拍照并添加', 'data-form-attachment-take');
  const close = button('关闭相机', 'data-form-attachment-close');
  const preview = element('div');
  preview.className = 'sf-attachment-preview';
  preview.hidden = true;
  const video = element('video');
  video.playsInline = video.muted = true;
  preview.append(video, take, close);
  if (isSmartAttachmentMobile(window)) {
    actions.append(camera);
    group.append(preview);
  }

  let selection = [];
  let previews = [];
  let stream;
  let cameraRun = 0;
  const editable = () => group.isConnected && !choose.matches(':disabled');
  function announce(message = '') {
    status.textContent = message;
    status.hidden = !message;
  }
  function revokePreviews() {
    previews.forEach(url => URL.revokeObjectURL(url));
    previews = [];
  }
  function renderList() {
    revokePreviews();
    list.replaceChildren(...selection.map(({ file }, index) => {
      const item = element('li');
      const remove = button('移除', 'data-form-attachment-remove');
      remove.setAttribute('aria-label', `移除 ${file.name}`);
      remove.addEventListener('click', () => {
        selection = selection.filter((_, position) => position !== index);
        announce();
        renderList();
        (list.children[index]?.lastElementChild ?? list.lastElementChild?.lastElementChild ?? choose).focus();
      });
      if (projectAssetMime(file.name, file.type).startsWith('image/')) {
        const thumbnail = element('img');
        const url = URL.createObjectURL(file);
        previews.push(url);
        thumbnail.src = url;
        thumbnail.alt = '';
        item.append(thumbnail);
      }
      item.append(element('span', file.name), remove);
      return item;
    }));
    list.hidden = !selection.length;
  }
  function addFiles(items, captured = false) {
    if (!editable() || !items.length) return;
    const message = items.length + selection.length > SMART_ATTACHMENT_LIMIT ? `最多添加 ${SMART_ATTACHMENT_LIMIT} 个附件` : '';
    if (message) return announce(message);
    for (const file of items) {
      const mime = projectAssetMime(file.name, file.type);
      if (!mime) return announce(`不支持「${file.name}」的文件格式`);
      if (question.cameraOnly && !captured && mime.startsWith('image/')) return announce('图片仅可通过移动端拍摄上传');
      const limit = smartAttachmentUploadLimit(file.name, mime);
      if (file.size === 0) return announce(`「${file.name}」为空文件`);
      if (file.size > limit.bytes) return announce(`「${file.name}」不能超过 ${limit.label}`);
    }
    selection = [...selection, ...items.map(file => ({ file, captured }))];
    announce();
    renderList();
  }
  function cancel() {
    cameraRun++;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    video.srcObject = null;
    preview.hidden = true;
    camera.disabled = take.disabled = false;
  }
  choose.addEventListener('click', () => input.click());
  input.addEventListener('change', () => { addFiles([...input.files]); input.value = ''; });
  camera.addEventListener('click', async () => {
    camera.disabled = true;
    const run = ++cameraRun;
    try {
      const started = await startSmartAttachmentCamera(window);
      if (cameraRun !== run || !editable()) {
        started.getTracks().forEach(track => track.stop());
        return;
      }
      stream = started;
      video.srcObject = stream;
      preview.hidden = false;
      announce();
      await video.play();
    } catch (error) {
      if (cameraRun === run) {
        cancel();
        announce(error.message || '无法打开相机');
      }
    }
  });
  close.addEventListener('click', () => { cancel(); camera.focus(); });
  take.addEventListener('click', async () => {
    const run = cameraRun;
    take.disabled = true;
    try {
      const file = await captureSmartAttachmentPhoto(video);
      if (run !== cameraRun || !editable()) return;
      cancel();
      addFiles([file], true);
      camera.focus();
    } catch (error) {
      if (run === cameraRun) {
        take.disabled = false;
        announce(error.message);
      }
    }
  });
  renderList();
  return {
    element:group, cancel, focus() { choose.focus(); },
    dispose() { cancel(); revokePreviews(); selection = []; list.replaceChildren(); },
    read() { return selection.length ? selection : undefined; },
    write(value) { selection = value; renderList(); },
  };
}
