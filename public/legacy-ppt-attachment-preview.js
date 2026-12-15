import { readLegacyPresentation } from './core/project-asset-ppt.js';

function renderSlide(document, paragraphs, width, height, index) {
  const stage = document.createElement('section');
  stage.className = 'attachment-legacy-ppt-slide';
  stage.setAttribute('aria-label', `第 ${index + 1} 页`);
  stage.style.aspectRatio = `${width} / ${height}`;
  const positioned = paragraphs.length > 0 && paragraphs.every(item => {
    const { left, top, width: boxWidth, height: boxHeight } = item;
    return [left, top, boxWidth, boxHeight].every(Number.isFinite) && left >= 0 && top >= 0
      && boxWidth > 0 && boxHeight > 0 && left + boxWidth <= width && top + boxHeight <= height;
  });
  stage.classList.toggle('is-positioned', positioned);
  for (const item of paragraphs) {
    const element = document.createElement(item.role === 'title' ? 'h2' : 'p');
    element.textContent = item.text;
    if (positioned) {
      Object.assign(element.style, {
        left: `${100 * item.left / width}%`, top: `${100 * item.top / height}%`,
        width: `${100 * item.width / width}%`, height: `${100 * item.height / height}%`,
      });
    }
    stage.append(element);
  }
  if (!paragraphs.length) {
    const empty = document.createElement('p');
    empty.className = 'attachment-legacy-ppt-empty';
    empty.textContent = '此页没有可预览的文字';
    stage.append(empty);
  }
  return stage;
}

export function renderLegacyPptAttachment(bytes, document, { signal } = {}) {
  const { width, height, slides } = readLegacyPresentation(bytes, { signal });
  const element = document.createElement('div');
  element.className = 'attachment-legacy-ppt-document';
  element.style.setProperty('--pptx-aspect', String(width / height));
  let current = -1, disposed = false;
  function createSlide(index) {
    if (disposed || !Number.isInteger(index) || index < 0 || index >= slides.length) return null;
    signal?.throwIfAborted();
    return renderSlide(document, slides[index].paragraphs, width, height, index);
  }
  function showSlide(index) {
    if (index === current) return false;
    const stage = createSlide(index);
    if (!stage) return false;
    element.replaceChildren(stage);
    current = index;
    return true;
  }
  function dispose() {
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    element.replaceChildren();
  }
  showSlide(0);
  signal?.addEventListener('abort', dispose, { once: true });
  return { element, dispose, slideCount: slides.length, showSlide, renderThumbnail: createSlide, slideAspectRatio: width / height };
}
