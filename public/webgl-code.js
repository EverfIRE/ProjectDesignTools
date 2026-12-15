import {esc} from './wiki-ui.js';

const words=new Set('attribute binding bool break case cbuffer class const continue default discard do else enable export extern false fn for fragment group highp if import in inout let location lowp mediump namespace out override precision private register return sampler static struct switch template true typedef uniform using var varying void while'.split(' '));
const types=/^(?:[iubd]?vec[234][fihu]?|[d]?mat[234](?:x[234])?f?|float[1-4]?(?:x[1-4])?|(?:u?int|bool|double)[1-4]?|(?:[fiu](?:16|32|64))|(?:u?int|size_t|char|long|short)|[iu]?sampler\w*|Texture\w*|texture_\w*|SamplerState)$/;
const commonTokens=/<!--[\s\S]*?(?:-->|$)|\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?|\x60(?:\\[\s\S]|[^\x60\\])*\x60?|#[a-zA-Z_][^\n]*|@[A-Za-z_]\w*|\b(?:0[xX][\da-fA-F]+|\d+(?:\.\d*)?)(?:[eE][+-]?\d+)?[fFuUhH]?\b|\.\d+(?:[eE][+-]?\d+)?[fF]?\b|[A-Za-z_]\w*/g;
const htmlTokens=/<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z!][^>\n]*>/g;

function highlightCode(source,language){
 const tokens=language==='html'?htmlTokens:commonTokens;
 const chunks=[];
 let end=0;
 for(const token of source.matchAll(tokens)){
  const text=token[0];
  const kind=text.startsWith('<!--')||text.startsWith('//')||text.startsWith('/*')?'comment':
   language==='html'||/^[#@]/.test(text)||words.has(text)?'keyword':
   /^["'\x60]/.test(text)?'string':/^[\d.]/.test(text)?'number':types.test(text)?'type':
   /^i(?:Resolution|Channel\w*|Time(?:Delta)?|Mouse|Frame(?:Rate)?|Date|SampleRate|Cpp)$/.test(text)?'builtin':'';
  chunks.push(esc(source.slice(end,token.index)),kind?'<span class="webgl-syntax-'+kind+'">'+esc(text)+'</span>':esc(text));
  end=token.index+text.length;
 }
 chunks.push(esc(source.slice(end)));
 return chunks.join('');
}

export function mountWebGLCode(source,highlight,language){
 const synchronize=()=>{highlight.scrollTop=source.scrollTop;};
 function paint(){
  const code=highlightCode(source.value,language());
  highlight.innerHTML=code+(source.value.endsWith('\n')?'\u200b':'');
  synchronize();
 }
 source.addEventListener('scroll',synchronize);
 source.addEventListener('compositionstart',()=>source.parentElement.classList.add('is-composing'));
 source.addEventListener('compositionend',()=>{source.parentElement.classList.remove('is-composing');paint();});
 return paint;
}
