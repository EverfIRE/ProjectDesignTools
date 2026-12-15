import {CREATABLE_RESOURCE_TYPES} from './core/resource-references.js';

export const INITIAL_ACTIONS=Object.freeze(['new-page','new-spreadsheet-page','new-smart-table-page','new-board-page',
 ...CREATABLE_RESOURCE_TYPES.map(({kind})=>'new-'+kind),'profile','import']);

export function readInitialAction(params){
 const action=params.get('action');
 return INITIAL_ACTIONS.includes(action)?{action,projectId:params.get('project')||'',localId:params.get('local')||''}:null;
}

/** A new tab may temporarily show the demo while joining its requested server. */
export function initialActionReadiness(intent,session){
 if(!intent)return 'none';
 if(intent.projectId){
  if(!session.isShared||session.room?.projectId!==intent.projectId)return 'authenticate';
  if(session.blocked)return 'authenticate';
  if(!session.ready||session.project?.id!==intent.projectId)return 'waiting';
  if(intent.action!=='profile'&&session.role==='reader')return 'authenticate';
 }else if(intent.localId&&(session.isShared||session.project?.id!==intent.localId||session.activeLocalProjectId!==intent.localId))return 'waiting';
 if(!session.project||session.isShared&&!session.ready)return 'waiting';
 return intent.action==='profile'||session.writable?'ready':'waiting';
}
