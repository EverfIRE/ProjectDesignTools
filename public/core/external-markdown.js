import {createBlock} from './wiki.js';

const alertTones = {NOTE:'info',TIP:'success',IMPORTANT:'info',WARNING:'warning',CAUTION:'warning'};

// Keep ordinary Markdown intact within a section. In particular, lists, tables,
// quotes, literal fences and their indentation belong to the Markdown parser.
// Reference definitions are scoped to a single rendering pass, so avoid
// splitting sections if a definition might be referenced across the boundary.
export function importExternalMarkdown(source, blocks, fresh, diagrams, {topTokens,fencedDiagram,declaredDiagram}) {
  const tokens = topTokens(source);
  const canGroup = !/^ {0,3}\[[^\]\n]+\]:/m.test(source) &&
    tokens.filter(({token}) => ['heading','blockquote','hr'].includes(token.type)).length < 100;
  const add = (type,props) => blocks.push(createBlock(type,{id:fresh('block'),...props}));
  if(declaredDiagram(source)&&!tokens.some(({token})=>['code','heading','blockquote','list'].includes(token.type))){
    add('diagram',{docId:diagrams.create(source.trim())});
    return;
  }
  let cursor = 0;
  function flush(end) {
    const content = source.slice(cursor,end).replace(/^\n+|\n+$/g,'');
    if (content.trim()) add('markdown',{content});
    cursor = end;
  }
  for (const entry of tokens) {
    const {token,start,end} = entry;
    const diagram=fencedDiagram(entry);
    if (diagram) {
      flush(start);
      add('diagram',{docId:diagrams.create(diagram)});
      cursor = end;
    } else if (canGroup && token.type === 'heading' && token.depth <= 3) {
      flush(start);
    } else if (canGroup && token.type === 'hr' && start > 0) {
      flush(start);
      add('divider');
      cursor = end;
    } else if (canGroup && token.type === 'blockquote') {
      const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n([\s\S]+)$/i.exec(token.text);
      if (!alert || !alert[2].trim()) continue;
      flush(start);
      add('callout',{tone:alertTones[alert[1].toUpperCase()],content:alert[2]});
      cursor = end;
    }
  }
  flush(source.length);
}
