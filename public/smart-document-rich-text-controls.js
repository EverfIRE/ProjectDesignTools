import { plainSmartRichText } from './core/smart-document-rich-text.js';
import { readSmartRichTextInput } from './smart-document-editor-state.js';
import { openSmartRichTextEditor } from './smart-document-rich-text-editor.js';

function attachTablePlacement(dialog, host, trigger) {
  const surface = host.querySelector('.sd-stage, .sd-reader-body');
  if (!surface) return;
  const document = host.ownerDocument, viewport = document.documentElement, win = document.defaultView;
  const margin = 8, minimumTable = 192, minimumEditor = 640;

  function update() {
    if (!dialog.open) return;
    const bounds = surface.getBoundingClientRect();
    const left = Math.max(0, bounds.left);
    const top = Math.max(margin, bounds.top + 2);
    const right = Math.min(viewport.clientWidth, bounds.right) - margin;
    const bottom = Math.min(viewport.clientHeight, bounds.bottom) - margin;
    const width = right - left;
    if (width < minimumTable + minimumEditor || bottom - top < 340) {
      delete dialog.dataset.richTextPlacement;
      return;
    }
    const widestTable = Math.min(width * .36, 380, width - minimumEditor);
    const requested = trigger.getBoundingClientRect().right + margin - left;
    const split = left + Math.max(minimumTable, Math.min(widestTable, requested));
    for (const [name, value] of Object.entries({ left: split, top, width: right - split, height: bottom - top })) {
      dialog.style.setProperty(`--sd-rich-text-pane-${name}`, `${value}px`);
    }
    dialog.dataset.richTextPlacement = 'table';
  }
  function followTableScroll(event) {
    if (event.target === document || event.target?.contains?.(trigger)) update();
  }

  update();
  const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(update) : undefined;
  observer?.observe(surface);
  win.addEventListener('resize', update);
  document.addEventListener('scroll', followTableScroll, { capture: true, passive: true });
  return () => {
    observer?.disconnect();
    win.removeEventListener('resize', update);
    document.removeEventListener('scroll', followTableScroll, true);
  };
}

export function bindSmartRichTextControls(host, { canEdit = () => false, onDraft, onClose, onError, onExportDraft, getAutosave, uploadImage, uploadAttachment, getMentionCandidates } = {}) {
  let dialog, stopPlacement;
  const win = host.ownerDocument.defaultView;

  function open(event) {
    const trigger = event.target.closest('[data-rich-text-open]');
    if (!trigger || dialog?.open) return;
    const cell = trigger.closest('[data-smart-rich-text-cell]');
    const input = cell.querySelector('[data-rich-text-value]');
    if (input && !canEdit()) return;
    const value = readSmartRichTextInput(input?.value ?? cell.dataset.richTextContent);
    const destination = trigger.closest('dialog[open]')?.matches('[data-record-link-create-dialog]')
      ? trigger.closest('dialog[open]') : host;
    try {
      let placement, autosaved = false;
      const saveCell = input ? getAutosave?.(input) : undefined;
      const canWrite = () => !!input?.isConnected && canEdit();
      function showCellValue(next) {
        const serialized = next == null ? '' : JSON.stringify(next);
        if (!input?.isConnected || serialized === input.value) return false;
        input.value = serialized;
        trigger.querySelector('[data-rich-text-summary]').textContent = plainSmartRichText(next).replace(/\s+/g, ' ').trim() || '待添加富文本内容';
        return true;
      }
      const opened = openSmartRichTextEditor(destination, {
        title: cell.dataset.richTextTitle,
        value,
        editable: !!input,
        canEdit: canWrite,
        autosave: saveCell ? async next => {
          if (!canWrite()) throw Error('编辑权限或输入位置已改变');
          const confirmed = await saveCell(next);
          autosaved = true;
          showCellValue(confirmed);
        } : undefined,
        onExportDraft: input ? onExportDraft : undefined,
        getMentionCandidates: input ? getMentionCandidates : undefined,
        uploadImage: input && uploadImage ? async file => {
          if (!input.isConnected || !canEdit()) throw Error('当前无法上传图片');
          return uploadImage(file);
        } : undefined,
        uploadAttachment: input && uploadAttachment ? (file, check) => uploadAttachment(file, () => {
          if (!input.isConnected || !canEdit()) throw Error('当前无法上传附件');
          check();
        }) : undefined,
        trigger,
        onApply(next) {
          if (!canWrite()) throw Error('编辑权限或输入位置已改变');
          if (showCellValue(next)) input.dispatchEvent(new win.Event('input', { bubbles: true }));
        },
        onDraft(next) { if (input && canEdit()) onDraft?.(input, next); },
        onClose() {
          placement?.();
          if (dialog === opened) { dialog = null; stopPlacement = undefined; }
          onClose?.(input, { autosaved, trigger });
        },
      });
      dialog = opened;
      placement = stopPlacement = destination === host ? attachTablePlacement(opened, host, trigger) : undefined;
    } catch (error) { onError?.(error); }
  }

  host.addEventListener('click', open);
  return () => {
    host.removeEventListener('click', open);
    stopPlacement?.();
    dialog?.close();
    dialog?.remove();
    dialog = null;
  };
}
