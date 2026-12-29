import { Marked } from '../vendor/markdown/marked.esm.js';

export const mathLanguages = new Set(['math','tex','latex','katex','asciimath']);
// Keep math opaque to Markdown, including during link lookup, import and backup.
// Only the reader needs the typesetter.
export const mathSyntax = [
  {
    name: 'displayMath',
    level: 'block',
    start: source => source.search(/^ {0,3}(?:\$\$|\\\[)/m),
    tokenizer(source) {
      const open = /^ {0,3}(\$\$|\\\[)/.exec(source);
      if (!open) return;
      const end = open[1] === '$$' ? '$$' : '\\]';
      const offset = open[0].length;
      const close = source.indexOf(end, offset);
      if (close < 0 || !/^[ \t]*(?:\n|$)/.test(source.slice(close + 2))) return;
      const text = source.slice(offset, close).trim();
      if (text) return { type: 'displayMath', raw: source.slice(0, close + 2), text };
    },
  },
  {
    name: 'inlineMath',
    level: 'inline',
    start: source => source.search(/\$|\\(?:\(|\[)/),
    tokenizer(source) {
      // No whitespace just inside dollar delimiters, or digit after a closing
      // dollar. Prices such as "$5 and $10" and escaped dollars stay literal.
      let match;
      if (source.startsWith('\\(')) match = /^\\\((.+?)\\\)/.exec(source);
      else if (source.startsWith('\\[')) match = /^\\\[(.+?)\\\]/.exec(source);
      else if (source.startsWith('$$')) match = /^\$\$([^$\n]+?)\$\$/.exec(source);
      else match = /^\$(?![\s$]|\d+(?:[.,]\d+)?[，。；、])((?:\\[^\n]|[^\\$\n\x60])+?)(?<!\s)\$(?!\d)/.exec(source);
      if (match && match[1].trim()) return { type: 'inlineMath', raw: match[0], text: match[1] };
    },
  },
];

// Resolve positions only on edit. Consume sibling ranges in order so repeated
// formulas and literal examples in code never point at the first text match.
export function equationRanges(source, extensions=[]) {
  const parser=new Marked({gfm:true,extensions:[...extensions,...mathSyntax]});
  const ranges=[];
  // Marked normalizes line endings before tokenizing. Map its offsets back to
  // the original Markdown so even a CRLF paste can be edited without rewriting it.
  const offsets=[];
  if(source.includes('\r')){
    for(let i=0;i<source.length;i++){
      offsets.push(i);
      if(source[i]==='\r'&&source[i+1]==='\n')i++;
    }
    offsets.push(source.length);
    source=source.replace(/\r\n?/g,'\n');
  }
  const original=pos=>offsets[pos]??pos;
  function walk(tokens, offset, limit) {
    for (const token of tokens) {
      const raw=token.raw||'';
      const start=offset<0?-1:source.indexOf(raw,offset);
      const found=start>=0&&start+raw.length<=limit;
      if(found)offset=start+raw.length;
      if (token.type==='inlineMath'||token.type==='displayMath'||
          (token.type==='code'&&mathLanguages.has(token.lang?.trim().toLowerCase()))) {
        ranges.push(found?{start:original(start+raw.length-raw.trimStart().length),end:original(start+raw.trimEnd().length)}:null);
      } else if (token.type==='table') {
        walk([...token.header,...token.rows.flat()].flatMap(cell=>cell.tokens),found?start:-1,offset);
      } else if (token.type!=='image' && (token.tokens||token.items)) {
        walk(token.tokens||token.items,found?start:-1,offset);
      }
    }
  }
  walk(parser.lexer(source),0,source.length);
  return ranges;
}
