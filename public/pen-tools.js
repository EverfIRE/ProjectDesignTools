import {PEN_TYPES} from './core/pen-types.js';

export const pens = {
  pencil:{label:'铅笔', widths:[2,4,8], size:6, opacity:1},
  marker:{label:'马克笔', widths:[6,12,20], size:24, opacity:.9},
  highlighter:{label:'荧光笔', widths:[12,24,40], size:42, opacity:.38},
};

export const penOptions = PEN_TYPES.map(id=>'<option value="'+id+'">'+pens[id].label+'</option>').join('');
