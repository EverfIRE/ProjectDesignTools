import {contrastRatio} from './core/theme.js';

// An authored fill can be light in a dark workspace or vice versa. Only
// choose an automatic foreground when there is no authored text color.
export function automaticCellInk(fill) {
  if (!/^#[0-9a-f]{6}$/i.test(fill || '')) return undefined;
  return contrastRatio(fill,'#000000') >= contrastRatio(fill,'#ffffff') ? '#000000' : '#ffffff';
}
