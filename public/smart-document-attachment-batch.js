import { SMART_DOCUMENT_LIMITS } from './core/smart-document.js';
import { newSmartAttachmentUploadId, normalizeSmartAttachments, smartAttachmentUploadLimit } from './core/smart-document-attachment.js';
import { PROJECT_ASSET_ACCEPT, projectAssetMime } from './core/project-asset-types.js';
import { esc } from './smart-document-render.js';
import { openSmartWpsCloudPicker } from './smart-document-wps-cloud-picker.js';

export function bindSmartAttachmentBatch(host, { upload, checkTarget, append, prepareWatermark, wpsCloudFiles }) {
  const document = host.ownerDocument, win = document.defaultView;
  let active;

  function close() {
    if (!active) return;
    const { controller, dialog, focus, cloudPicker } = active;
    active = undefined;
    controller?.abort();
    cloudPicker?.close();
    dialog.close();
    dialog.remove();
    focus?.();
  }

  function entryStatus(entry, state, message) {
    entry.state = state;
    entry.label.textContent = message;
    entry.label.classList.toggle('sd-error', state === 'error' || state === 'invalid');
  }

  const isRetryable = entry => entry.state === 'error' || entry.state === 'stopped';
  const selectedTarget = context => context.targets[context.target.value];

  function update(context) {
    const { controller, dialog, entries, sources, target, listHeader, confirm, cloud, retry, again } = context;
    const busy = Boolean(controller), hasEntries = entries.length > 0;
    dialog.setAttribute('aria-busy', String(busy));
    target.disabled = context.started;
    sources.hidden = context.started;
    cloud.disabled = !selectedTarget(context);
    confirm.hidden = context.started;
    confirm.disabled = !hasEntries || !selectedTarget(context) || Boolean(context.cloudPicker);
    for (const entry of entries) {
      entry.remove.hidden = context.started;
      entry.retry.hidden = entry.state !== 'error';
      entry.retry.disabled = busy;
    }
    listHeader.hidden = !hasEntries;
    retry.hidden = !entries.some(isRetryable);
    retry.textContent = entries.some(entry => entry.state === 'stopped') ? '继续未完成项' : '重试所有失败文件';
    retry.disabled = busy;
    again.hidden = busy || !context.started;
    context.dismiss.disabled = Boolean(controller?.signal.aborted);
    context.dismiss.textContent = context.dismiss.disabled ? '正在停止…' : busy ? '停止上传' : '关闭';
  }

  function dismiss(context) {
    if (context.controller) {
      context.controller.abort();
      update(context);
    } else {
      close();
    }
  }

  async function run(context, singleEntry) {
    if (context !== active || context.controller || context.cloudPicker) return;
    const entries = singleEntry ? context.entries.filter(entry => entry === singleEntry && entry.state === 'error')
      : context.entries.filter(entry => entry.state === 'queued' || isRetryable(entry));
    const target = selectedTarget(context);
    if (!entries.length || !target) return;
    const controller = new win.AbortController();
    const check = assets => {
      if (!context.dialog.open || active !== context || controller.signal.aborted) throw Error('批量上传已取消');
      return checkTarget(target, assets);
    };
    context.started = true;
    context.controller = controller;
    context.status.textContent = '';
    context.position.textContent = `上传位置 · ${target.label}`;
    update(context);
    try {
      const field = check();
      const valid = entries.filter(entry => {
        try {
          if (entry.cloudFile) {
            if (field.attachmentSettings?.cameraOnly) throw Error('此字段不支持从云文档添加附件');
            wpsCloudFiles.assertSelectionAccess?.();
            entry.preview = entry.cloudFile;
            return true;
          }
          const { name, size, type } = entry.file;
          const mime = projectAssetMime(name, type);
          if (!mime) throw Error('不支持此附件格式');
          if (field.attachmentSettings?.cameraOnly && mime.startsWith('image/')) throw Error('此字段的图片须通过移动端拍摄上传');
          if (size === 0) {
            entryStatus(entry, 'error', '附件文件为空');
            return false;
          }
          const limit = smartAttachmentUploadLimit(name, mime);
          if (size > limit.bytes) throw Error(`单个附件不能超过 ${limit.label}`);
          entry.requestId ??= newSmartAttachmentUploadId(win.crypto);
          const url = `local-asset:a_${entry.requestId}`;
          entry.preview = normalizeSmartAttachments([{ url, name, mime, size }])[0];
          return true;
        } catch (error) {
          entryStatus(entry, 'invalid', error.message);
          return false;
        }
      });
      if (!valid.length) return;
      check(valid.map(entry => entry.asset ?? entry.preview));
      const ready = [];
      for (const [index, entry] of valid.entries()) {
        check();
        context.status.textContent = `正在处理 ${index + 1} / ${valid.length}`;
        entryStatus(entry, 'working', entry.cloudFile ? '正在添加引用' : '正在上传');
        try {
          if (entry.cloudFile) {
            entry.asset = entry.cloudFile;
          } else if (!entry.asset) {
            const mime = projectAssetMime(entry.file.name, entry.file.type);
            const finishWatermark = mime.startsWith('image/') ? prepareWatermark?.(target) : undefined;
            const asset = await upload(entry.file, check, { signal:controller.signal, requestId:entry.requestId });
            entry.asset = finishWatermark ? finishWatermark(asset) : asset;
          }
          check();
          ready.push(entry);
        } catch (error) {
          if (controller.signal.aborted || context !== active) break;
          entryStatus(entry, 'error', error.message || String(error));
        }
      }
      if (ready.length && active === context && context.dialog.open) {
        try {
          checkTarget(target);
          if (ready.some(entry => entry.cloudFile)) wpsCloudFiles.assertSelectionAccess?.();
          append(target, ready.map(entry => entry.asset));
          for (const entry of ready) entryStatus(entry, 'added', '✓ 已添加到草稿');
        } catch (error) {
          for (const entry of ready) entryStatus(entry, 'error', error.message || String(error));
        }
      }
    } catch (error) {
      if (!controller.signal.aborted && active === context) {
        for (const entry of entries) if (entry.state !== 'invalid') entryStatus(entry, 'error', error.message || String(error));
      }
    } finally {
      if (active === context) {
        context.controller = undefined;
        if (controller.signal.aborted) {
          for (const entry of entries) {
            if (entry.state === 'queued' || entry.state === 'working') entryStatus(entry, 'stopped', '已停止');
          }
        }
        const added = context.entries.filter(entry => entry.state === 'added').length;
        const failed = context.entries.filter(entry => entry.state === 'error' || entry.state === 'invalid').length;
        const stopped = context.entries.filter(entry => entry.state === 'stopped').length;
        context.status.textContent = stopped || controller.signal.aborted
          ? `已停止上传，已追加 ${added} 条草稿记录，${stopped} 个文件待继续${failed ? `，${failed} 个文件失败` : ''}`
          : `当前上传成功 ${added} 个，上传失败 ${failed} 个。已追加 ${added} 条草稿记录`;
        update(context);
        const singleRetry = singleEntry?.retry;
        const nextAction = singleRetry && !singleRetry.hidden ? singleRetry : context.retry.hidden ? context.again : context.retry;
        nextAction.focus({ preventScroll: true });
      }
    }
  }

  function stageFiles(context, files, fromCloud = false) {
    if (!files?.length || context.started || context !== active) return;
    if (context.entries.length + files.length > SMART_DOCUMENT_LIMITS.operations) {
      context.status.textContent = `一次最多上传 ${SMART_DOCUMENT_LIMITS.operations} 个附件`;
      return;
    }
    context.status.textContent = '';
    for (const file of files) {
      const item = document.createElement('li'), name = document.createElement('strong'), label = document.createElement('span');
      const remove = document.createElement('button'), retry = document.createElement('button');
      name.textContent = name.title = file.name;
      remove.type = 'button';
      remove.dataset.attachmentBatchRemove = '';
      remove.textContent = '移除';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      retry.type = 'button';
      retry.textContent = '重试';
      retry.setAttribute('aria-label', '重试 ' + file.name);
      item.append(name, label, remove, retry);
      context.list.append(item);
      const entry = { ...(fromCloud ? { cloudFile: file } : { file }), label, remove, retry };
      entryStatus(entry, 'queued', fromCloud ? '等待添加引用' : '等待上传');
      context.entries.push(entry);
      retry.addEventListener('click', () => void run(context, entry));
      remove.addEventListener('click', () => {
        if (context.started || context !== active) return;
        const index = context.entries.indexOf(entry);
        context.entries.splice(index, 1);
        item.remove();
        update(context);
        (context.entries[index]?.remove ?? context.entries.at(-1)?.remove ?? context.choose).focus();
      });
    }
    update(context);
  }

  function selectCloudFiles(context) {
    if (context !== active || context.started || context.cloudPicker) return;
    const target = selectedTarget(context);
    if (!target) return;
    try {
      if (checkTarget(target).attachmentSettings?.cameraOnly) throw Error('此字段不支持从云文档添加附件');
      const limit = Math.min(20, SMART_DOCUMENT_LIMITS.operations - context.entries.length);
      if (limit < 1) throw Error('附件数量已达上限');
      context.cloudPicker = openSmartWpsCloudPicker(host, {
        provider: wpsCloudFiles, launcher: context.cloud, limit,
        canUse: () => {
          if (context !== active || context.started || selectedTarget(context) !== target) return false;
          try { return !checkTarget(target).attachmentSettings?.cameraOnly; }
          catch { return false; }
        },
        onSelect({ files }) {
          if (!Array.isArray(files) || files.length > limit || files.some(file => !/^https:\/\//i.test(file?.url))) {
            throw Error('收到无效的 WPS 云文件');
          }
          const seen = new Set(context.entries.map(entry => entry.cloudFile?.url));
          const added = [];
          for (const file of files) {
            if (seen.has(file.url)) continue;
            added.push(normalizeSmartAttachments([file])[0]);
            seen.add(file.url);
          }
          stageFiles(context, added, true);
          if (!added.length) context.status.textContent = files.length ? '所选云文件已在附件列表中' : '没有可添加的文件';
        },
        onClose() { context.cloudPicker = undefined; update(context); },
      });
      update(context);
    } catch (error) {
      context.status.textContent = error.message;
    }
  }

  function open(targets, initial, focus, createTarget) {
    if (!upload || active) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'sd-attachment-batch';
    dialog.dataset.attachmentBatch = '';
    dialog.setAttribute('aria-label', '批量上传附件');
    dialog.innerHTML = `<header><h3>批量上传附件</h3></header>
      <p>一个附件会在表格后追加一条新记录。</p>
      <label>选择附件字段<select data-attachment-batch-target>${initial ? '' : '<option value="" disabled selected>请选择附件字段</option>'}${targets.map((target, index) =>
        `<option value="${index}"${target === initial ? ' selected' : ''}>${esc(target.label)}</option>`).join('')}
        <option value="create">创建新的图片和附件字段</option></select></label>
      <div class="sd-attachment-batch-drop" data-attachment-batch-drop tabindex="0">
        <p>将文件拖拽或粘贴至此处</p>
        <input type="file" data-attachment-batch-files accept="${PROJECT_ASSET_ACCEPT}" multiple hidden>
        <button type="button" data-attachment-batch-choose>本地文件</button>
        <button type="button" data-attachment-batch-cloud${wpsCloudFiles ? '' : ' hidden'}>云文档</button>
      </div>
      <section data-attachment-batch-results hidden>
        <h4>附件列表</h4><p data-attachment-batch-position></p>
        <ul data-attachment-batch-list aria-label="附件列表"></ul>
      </section>
      <output data-attachment-batch-status role="status"></output>
      <footer>
        <button type="button" data-attachment-batch-close>关闭</button>
        <button type="button" data-attachment-batch-retry hidden>重试所有失败文件</button>
        <button type="button" data-attachment-batch-continue hidden>继续上传</button>
        <button type="button" class="sd-primary" data-attachment-batch-confirm disabled>确认上传</button></footer>`;
    const get = key => dialog.querySelector(`[data-attachment-batch-${key}]`);
    const context = {
      dialog, targets, entries: [], focus, sources: get('drop'), list: get('list'), target: get('target'), status: get('status'), started: false,
      listHeader: get('results'), position: get('position'),
      choose: get('choose'), cloud: get('cloud'), confirm: get('confirm'), dismiss: get('close'), retry: get('retry'), again: get('continue'),
    };
    const input = get('files');
    let lastTarget = context.target.value;
    context.target.addEventListener('change', () => {
      if (context.started || context.cloudPicker) return;
      context.status.textContent = '';
      if (context.target.value === 'create') {
        try {
          const target = createTarget();
          const option = new win.Option(target.label, String(targets.length));
          context.target.add(option, context.target.querySelector('[value=create]'));
          targets.push(target);
          context.target.value = option.value;
        } catch (error) {
          context.target.value = lastTarget;
          context.status.textContent = error.message;
        }
      }
      lastTarget = context.target.value;
      update(context);
    });
    context.choose.addEventListener('click', () => input.click());
    context.cloud.addEventListener('click', () => selectCloudFiles(context));
    context.confirm.addEventListener('click', () => void run(context));
    context.dismiss.addEventListener('click', () => dismiss(context));
    context.retry.addEventListener('click', () => void run(context));
    context.again.addEventListener('click', () => {
      context.entries = [];
      context.started = false;
      context.list.replaceChildren();
      context.position.textContent = '';
      context.status.textContent = '';
      update(context);
      context.sources.focus({ preventScroll: true });
    });
    input.addEventListener('change', () => { stageFiles(context, input.files); input.value = ''; });
    dialog.addEventListener('dragover', event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
    dialog.addEventListener('drop', event => { event.preventDefault(); stageFiles(context, event.dataTransfer?.files); });
    dialog.addEventListener('paste', event => {
      if (!event.clipboardData?.files.length) return;
      event.preventDefault(); event.stopPropagation(); stageFiles(context, event.clipboardData.files);
    });
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(context); });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    host.append(dialog);
    active = context;
    dialog.showModal();
    update(context);
    (initial ? context.sources : context.target).focus({ preventScroll: true });
  }

  return {
    open, close,
    isBusy: () => Boolean(active?.controller),
    containsCloudPicker: target => active?.cloudPicker?.contains(target),
    refreshAccess() {
      if (!active || !(active.cloudPicker || active.entries.some(entry => entry.cloudFile))) return;
      try { wpsCloudFiles.assertSelectionAccess?.(); }
      catch { close(); }
    },
  };
}
