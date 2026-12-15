// Captions use the same plain text field and save path as the inspector.
// Editing only the caption keeps the surrounding video or graph mounted.
export function editInlineCaption(event, bind) {
  const caption = event.target;
  if (!caption.matches?.('figcaption[data-inline-caption]') || event.defaultPrevented ||
      event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      (event.type === 'keydown' && event.key !== 'Enter')) return false;
  event.preventDefault();
  event.stopPropagation();
  const field = caption.ownerDocument.createElement('textarea');
  field.className = 'wiki-inline-caption';
  field.rows = 1;
  field.maxLength = 2000;
  field.value = caption.textContent;
  field.setAttribute('aria-label', '说明文字');
  caption.replaceChildren(field);
  bind(field, caption);
  const grow = () => {
    field.style.height = 'auto';
    field.style.height = field.scrollHeight + 'px';
  };
  grow();
  field.addEventListener('input', grow);
  field.addEventListener('keydown', e => {
    if (e.isComposing || e.key !== 'Escape' && (e.key !== 'Enter' || e.shiftKey)) return;
    e.preventDefault();
    e.stopPropagation();
    field.blur();
    caption.focus({preventScroll: true});
  });
  field.addEventListener('focusout', () => {
    const figure = caption.parentElement;
    if (!figure || !field.isConnected) return;
    const video = figure.querySelector('video');
    if (video) video.setAttribute('aria-label', field.value || '页面视频');
    if (field.value) caption.textContent = field.value;
    else if (figure.matches('.diagram-card > .media-figure')) figure.remove();
    else caption.remove();
  }, {once: true});
  field.focus({preventScroll: true});
  field.select();
  return true;
}
