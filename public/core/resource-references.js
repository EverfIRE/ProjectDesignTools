/** Saved resource types in library order. Only types with payload fields are independent records. */
const definitions = [
  {kind:'spreadsheet',label:'电子表格',payload:['workbook']},
  {kind:'smartTable',label:'智能表格',payload:['smartTable']},
  {kind:'visualBoard',label:'视觉白板',payload:['board']},
  {kind:'graph',label:'图表',create:true},
  {kind:'plot',label:'函数绘图',payload:['plot']},
  {kind:'webgl',label:'渲染预览',payload:['content','language']},
  {kind:'extension',label:'扩展资料',payload:['extension']},
  {kind:'image',label:'图片'},
  {kind:'video',label:'视频'},
  {kind:'markdown',label:'Markdown 文档'},
  {kind:'pdf',label:'PDF 文档'},
  {kind:'model',label:'三维模型'},
];
export const RESOURCE_TYPES = Object.freeze(definitions.map(({kind,label})=>Object.freeze({kind,label})));
export const CREATABLE_RESOURCE_TYPES = Object.freeze(RESOURCE_TYPES.filter((_,index)=>definitions[index].payload || definitions[index].create));
export const RESOURCE_PAYLOAD_FIELDS = Object.freeze(Object.fromEntries(definitions.filter(type=>type.payload)
  .map(({kind,payload})=>[kind,Object.freeze(payload)])));
export const RESOURCE_KINDS = Object.freeze(Object.keys(RESOURCE_PAYLOAD_FIELDS));

export function withResourcePayload(block,resource) {
  const fields = RESOURCE_PAYLOAD_FIELDS[resource.type];
  return {...block,...Object.fromEntries(fields.map(key=>[key,resource[key]]))};
}
