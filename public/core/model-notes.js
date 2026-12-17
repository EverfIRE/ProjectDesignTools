import {PEN_TYPES} from './pen-types.js';
import {parseBoardVideo} from './board-video.js';
import {safeUrl} from './wiki-url.js';

// Store vector strokes in the original projection, not screenshots or triangle
// indices. A file digest keeps notes valid across ZIP imports and ID remapping.
export const NOTE_LIMITS = Object.freeze({notes:80, strokes:24, points:2048, text:1000, attachments:8});
const id = {type:'string',pattern:'^[A-Za-z_][A-Za-z0-9_-]{0,63}$',maxLength:64};
const number = (minimum,maximum)=>({type:'number',minimum,maximum});
const vector = (n,min,max)=>({type:'array',minItems:n,maxItems:n,items:number(min,max)});
const object = properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)});
const stroke = object({tool:{enum:['brush','box','bubble']},width:number(.001,.5),
  points:{type:'array',minItems:1,maxItems:NOTE_LIMITS.points,items:vector(2,0,1)}});
stroke.properties.pen={enum:PEN_TYPES};
const text={type:'string',minLength:1,maxLength:NOTE_LIMITS.text};
const camera=object({eye:vector(3,-10000,10000),target:vector(3,-10000,10000),aspect:number(.001,1000)});
// Cameras created before source-axis adaptation use the identity basis.
camera.properties.axes={type:'array',minItems:3,maxItems:3,items:{enum:[1,-1,2,-2,3,-3]},
  description:'批注视图各轴对应的源文件坐标轴，1、2、3 分别表示 X、Y、Z，负数表示反向。每个轴只使用一次。'};
export const MODEL_MARK_SCHEMA=object({
  id, text, hash:{type:'string',pattern:'^[a-f0-9]{64}$'}, camera,
  strokes:{type:'array',minItems:1,maxItems:NOTE_LIMITS.strokes,items:stroke}
});
const attachments={type:'array',maxItems:NOTE_LIMITS.attachments,items:object({
  type:{enum:['image','video']},url:{type:'string',maxLength:4096},name:{type:'string',minLength:1,maxLength:255}
})};
const actor={type:'string',maxLength:48},date={type:'string',maxLength:40,format:'date-time'};
const version={type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER};
export const MODEL_NOTES_SCHEMA={type:'array',maxItems:NOTE_LIMITS.notes,items:object({
  ...MODEL_MARK_SCHEMA.properties,version,done:{type:'boolean'},author:actor,createdAt:date,updatedBy:actor,updatedAt:date
})};
// Optional on legacy notes and edits. Omitting attachments preserves them.
MODEL_MARK_SCHEMA.properties.attachments=attachments;
MODEL_NOTES_SCHEMA.items.properties.attachments=attachments;
const editNote=object({action:{const:'edit'},id,version,text});
editNote.properties.attachments=attachments;
export const MODEL_NOTE_EDIT_SCHEMA={oneOf:[
  object({action:{const:'add'},note:MODEL_MARK_SCHEMA}),
  editNote,
  object({action:{const:'resolve'},id,version,done:{type:'boolean'}}),
  object({action:{const:'remove'},id,version})
]};

const requireValue=(ok,message='模型批注格式无效。')=>{if(!ok)throw new Error(message);};
const validId=value=>typeof value==='string'&&/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(value);
const validVersion=value=>Number.isSafeInteger(value)&&value>0;
const isNumber=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
function coords(v,n,min,max){
  requireValue(Array.isArray(v)&&v.length===n&&v.every(x=>isNumber(x,min,max)),'模型批注坐标无效。');
  return v.slice();
}
function message(text){
  requireValue(typeof text==='string'&&text.trim()&&text.length<=NOTE_LIMITS.text,'请填写 1–1,000 字的修改意见。');
  return text.trim();
}
const ownedMedia=/^(?:local-asset:|\/api\/projects\/[A-Za-z_][A-Za-z0-9_-]{0,63}\/assets\/)a_[a-f0-9]{32}$/;
export function normalizeNoteAttachments(items){
  requireValue(Array.isArray(items)&&items.length<=NOTE_LIMITS.attachments,'每条批注最多添加 8 个附件。');
  return items.map(item=>{
    const {type,url,name}=item??{};
    requireValue(['image','video'].includes(type)&&typeof name==='string'&&name.trim()&&name.length<=255,'批注附件格式无效。');
    requireValue(typeof url==='string'&&url&&safeUrl(url,{image:true})===url&&
      (ownedMedia.test(url)||type==='video'&&parseBoardVideo(url)),'请使用项目图片、项目视频或受支持的视频链接。');
    return {type,url,name:name.trim()};
  });
}

export function* modelNoteMedia(block){
  if(block.type==='model')for(const note of block.modelNotes??[])yield* note.attachments??[];
}

export function* projectNoteFiles(project){
  for(const page of project.pages??[])for(const block of page.blocks??[])if(block.modelNotes)yield* modelNoteMedia(block);
  for(const module of project.home?.modules??[])if(module.block?.modelNotes)yield* modelNoteMedia(module.block);
}

function mark(raw){
  requireValue(validId(raw?.id)&&typeof raw.hash==='string'&&/^[a-f0-9]{64}$/.test(raw.hash));
  const {eye,target,aspect}=raw.camera??{};
  const camera={eye:coords(eye,3,-10000,10000),target:coords(target,3,-10000,10000),aspect};
  if(raw.camera.axes!==undefined){
    const axes=coords(raw.camera.axes,3,-3,3);
    requireValue(axes.every(n=>Number.isInteger(n)&&n!==0)&&new Set(axes.map(Math.abs)).size===3,'模型批注的坐标轴无效。');
    camera.axes=axes;
  }
  const distance=Math.hypot(...eye.map((x,i)=>x-target[i]));
  requireValue(isNumber(aspect,.001,1000)&&isNumber(distance,.0001,101),'模型批注视角无效。');
  requireValue(Array.isArray(raw.strokes)&&raw.strokes.length>0&&raw.strokes.length<=NOTE_LIMITS.strokes,'每条意见可标注 1–24 笔。');
  let total=0;
  const strokes=raw.strokes.map(line=>{
    requireValue(['brush','box','bubble'].includes(line?.tool)&&isNumber(line.width,.001,.5));
    requireValue(Array.isArray(line.points)&&line.points.length>0);
    total+=line.points.length;
    requireValue(total<=NOTE_LIMITS.points,'单条批注的轨迹过长，请拆分提交。');
    const points=line.points.map(p=>coords(p,2,0,1));
    if(line.tool==='bubble')requireValue(points.length===1,'气泡需要一个锚点。');
    if(line.tool==='box')requireValue(points.length===2&&points[0][0]!==points[1][0]&&points[0][1]!==points[1][1],'请拖动框选出需要修改的区域。');
    if (line.pen !== undefined) requireValue(line.tool==='brush' && PEN_TYPES.includes(line.pen),'笔型无效。');
    return {tool:line.tool,width:line.width,points,...(line.pen && {pen:line.pen})};
  });
  const files=raw.attachments===undefined?[]:normalizeNoteAttachments(raw.attachments);
  return {id:raw.id,text:message(raw.text),hash:raw.hash,camera,strokes,...(files.length&&{attachments:files})};
}
export function normalizeModelNotes(list){
  requireValue(Array.isArray(list)&&list.length<=NOTE_LIMITS.notes,'每个模型组件最多保存 80 条批注。');
  const ids=new Set();
  return list.map(item=>{
    const note=mark(item);
    requireValue(!ids.has(note.id),'同一模型的批注编号重复。');ids.add(note.id);
    const {version,done,author,createdAt,updatedBy,updatedAt}=item;
    requireValue(validVersion(version)&&typeof done==='boolean');
    requireValue([author,updatedBy].every(v=>typeof v==='string'&&v.length<=48));
    requireValue([createdAt,updatedAt].every(v=>typeof v==='string'&&v.length<=40&&Number.isFinite(Date.parse(v))));
    return {...note,version,done,author,createdAt,updatedBy,updatedAt};
  });
}

function conflict(message){throw Object.assign(new Error(message),{code:'CONFLICT'});}
// Only the targeted note participates in the version check. Two simultaneous
// additions and edits to unrelated notes can commit against the same baseline.
export function applyModelNote(project,operation,actor='',now){
  const {pageId,moduleId,blockId,assetId,edit}=operation;
  requireValue((pageId===undefined&&validId(moduleId)||moduleId===undefined&&validId(pageId))&&validId(blockId)&&
    typeof assetId==='string'&&/^a_[a-f0-9]{32}$/.test(assetId),'请指定模型组件所在的页面或首页模块和附件。');
  const block=pageId?project.pages.find(p=>p.id===pageId&&!p.archived)?.blocks.find(b=>b.id===blockId)
    :project.home.modules.find(m=>m.id===moduleId)?.block;
  if(!block||block.id!==blockId||block.type!=='model'||!block.url||block.assetId!==assetId)
    conflict('模型已移除或更换，请重新核对后标注。');
  const notes=block.modelNotes??[];
  if(edit?.action==='add'){
    const fresh=mark(edit.note);
    if(notes.some(n=>n.id===fresh.id))conflict('此批注已存在，请核对后再提交。');
    requireValue(notes.length<NOTE_LIMITS.notes,'每个模型组件最多保存 80 条批注。');
    block.modelNotes=[...notes,{...fresh,version:1,done:false,author:actor,createdAt:now,updatedBy:actor,updatedAt:now}];
    return;
  }
  requireValue(validId(edit?.id)&&validVersion(edit.version));
  const index=notes.findIndex(n=>n.id===edit.id),old=notes[index];
  if(!old||old.version!==edit.version)conflict('此批注已被其他成员修改或移除，请核对最新内容。');
  if(edit.action==='remove'){
    if(notes.length===1)delete block.modelNotes;
    else block.modelNotes=notes.filter(n=>n!==old);
    return;
  }
  requireValue(edit.action==='edit'||edit.action==='resolve'&&typeof edit.done==='boolean');
  const text=edit.action==='edit'?message(edit.text):old.text;
  const done=edit.action==='resolve'?edit.done:old.done;
  const files=edit.action==='edit'&&edit.attachments!==undefined?normalizeNoteAttachments(edit.attachments):old.attachments??[];
  if(text!==old.text||done!==old.done||JSON.stringify(files)!==JSON.stringify(old.attachments??[])){
    const next={...old,text,done,version:old.version+1,updatedBy:actor,updatedAt:now};
    if(files.length)next.attachments=files;
    else delete next.attachments;
    notes[index]=next;
  }
}
