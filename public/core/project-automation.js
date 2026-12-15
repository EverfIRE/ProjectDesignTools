import { ACCESS_MODES } from './project-access-modes.js';

const object=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const text={type:'string',minLength:1,maxLength:120},id={type:'string',minLength:1,maxLength:64};
const nickname={type:'string',minLength:1,maxLength:48},password={type:'string',minLength:6,maxLength:128};
const wpsMembers={type:'array',maxItems:200,items:object({companyId:{type:'string',minLength:1,maxLength:256},userId:{type:'string',minLength:1,maxLength:256},role:{enum:['reader','editor']}},['companyId','userId','role'])};
const fields={name:text,nickname,discoverable:{type:'boolean'},accessMode:{enum:ACCESS_MODES,default:'protected'},password,readerPassword:password,wpsMembers};
const folder={description:'Writable FileSystemDirectoryHandle selected in this browser. Required when creating a local directory project.'};
export const definitions={
 'ui.projects.list':['读取当前服务和本地工程列表',object()],
 'ui.projects.create':['创建并打开本地或服务器工程，默认沿用当前工作空间昵称',object({storage:{enum:['local','server']},folder,...fields},['storage','name'])],
 'ui.projects.open':['打开已有本地工程',object({projectId:id},['projectId'])],
 'ui.projects.join':['按工程访问设置加入；免密预览默认阅读身份',object({projectId:id,nickname,password:{type:'string',minLength:1,maxLength:128},role:{enum:['editor','reader']}},['projectId'])],
 'ui.projects.demo':['打开或显式恢复示例工程',object({restore:{type:'boolean'}})],
 'ui.projects.delete':['删除当前工程',object({confirmName:text},['confirmName'])],
 'ui.projects.migrate':['完整迁移当前工程',object({target:{enum:['local','server']},folder,confirmName:text,...fields},['target','confirmName'])],
 'ui.projects.export':['导出完整工程 ZIP Blob',object()],
 'ui.projects.import':['从 ZIP Blob 导入工程',object({storage:{enum:['local','server']},folder,file:{description:'Same-page Blob or File containing a complete WenShu ZIP'},...fields},['storage','file'])],
 'ui.navigation.section.set':['展开或收起页面、图表和交互内容目录',object({section:{enum:['pages','graphs','plots','webgl']},collapsed:{type:'boolean'}},['section','collapsed'])],
 'plot.evaluate':['临时计算公式图形，不保存参数',object({pageId:id,blockId:id,parameters:{type:'object',additionalProperties:{type:'number'}}},['pageId','blockId'])],
};
export const revisionActions=new Set(['ui.projects.delete','ui.projects.migrate']);
export function getProjectAutomationCatalog(){return Object.entries(definitions).map(([name,[title,parameters]])=>({name,title,scope:'browser',requiresRevision:revisionActions.has(name),parameters:structuredClone(parameters)}));}
