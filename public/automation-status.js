import {APP_VERSION} from './core/app-version.js';

export async function readVersionStatus(session){
  const room=session.room;
  if(!room)return {clientVersion:APP_VERSION,serviceVersion:null,installedVersion:null,state:'local',
    previousVersion:null,interrupted:null,controllers:[],readOnly:true};
  const result=await session.request('/api/v1/projects/'+encodeURIComponent(room.projectId)+'/version-status',
    undefined,{method:'GET',token:room.token});
  if(session.room!==room)throw Error('工程已切换，请重新读取版本。');
  return {...result.release,clientVersion:APP_VERSION};
}
