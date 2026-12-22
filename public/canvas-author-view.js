// Locate an item in the part of the canvas still visible beside the author list.
// A narrow viewport needs the full canvas after the reader chooses a paragraph.
export function visibleCanvasWidth(stage, panel) {
  const canvas = stage.getBoundingClientRect();
  const list = document.querySelector('.author-panel:not([hidden])')?.getBoundingClientRect();
  if (!list || list.bottom <= canvas.top || list.top >= canvas.bottom || list.left >= canvas.right)
    return stage.clientWidth;
  const available = list.left - canvas.left;
  if (available >= 340) return available;
  panel.close();
  return stage.clientWidth;
}
