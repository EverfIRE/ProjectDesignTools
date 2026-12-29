// Match searchPages. The normalized key is never written back to a page.
export const tagKey = value => String(value ?? '').normalize('NFKC').toLowerCase().trim();
const collator = new Intl.Collator('zh-CN',{numeric:true});
export const compareTagNames = (a,b) => collator.compare(a.name,b.name);

export function pageTagIndex(pages) {
  const byKey=new Map();
  let untagged=0;
  for(const page of pages){
    if(page.archived||page.vault)continue;
    const seen=new Set();
    for(const value of page.tags??[]){
      const key=tagKey(value);
      if(!key||seen.has(key))continue;
      seen.add(key);
      if(!byKey.has(key))byKey.set(key,{key,name:value.trim(),count:0});
      byKey.get(key).count++;
    }
    if(!seen.size)untagged++;
  }
  const tags=[...byKey.values()].sort((a,b)=>b.count-a.count||compareTagNames(a,b));
  return {tags,byKey,untagged};
}

export function matchPageTags(tags,query,alphabetical=false) {
  const key=tagKey(query);
  let matches=key?tags.filter(item=>item.key.includes(key)):tags;
  if(alphabetical)matches=[...matches].sort(compareTagNames);
  if(key){
    const priority=value=>value===key?0:value.startsWith(key)?1:2;
    matches.sort((a,b)=>priority(a.key)-priority(b.key));
  }
  return matches;
}

export const TAG_QUERY_SCHEMA={type:'object',additionalProperties:false,properties:{
  query:{type:'string',maxLength:160},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100},
}};
export function listPageTags(project,{query='',offset=0,limit=30}={}){
  if(typeof query!=='string'||query.length>160||!Number.isSafeInteger(offset)||offset<0||
    !Number.isSafeInteger(limit)||limit<1||limit>100)throw Object.assign(Error('标签查询参数无效'),{code:'INVALID_ARGUMENT'});
  const {tags,untagged}=pageTagIndex(project.pages);
  const matches=matchPageTags(tags,query);
  const items=matches.slice(offset,offset+limit).map(({name,count})=>({name,count}));
  return {items,untagged,total:matches.length,nextOffset:offset+items.length<matches.length?offset+items.length:null};
}
