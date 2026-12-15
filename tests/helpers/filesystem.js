import { symlink } from 'node:fs/promises';

// Windows directory junctions are reparse points too, and do not need the
// Developer Mode/admin privilege required to create file symbolic links.
export async function fixtureLink(t,target,filename,{directory=false,label='file symbolic-link fixture'}={}){
 try{
  await symlink(target,filename,directory?(process.platform==='win32'?'junction':'dir'):'file');
  return true;
 }catch(error){
  if(process.platform!=='win32'||!['EPERM','EACCES'].includes(error.code))throw error;
  await t.test(label,{skip:`Windows denied creation of this symbolic-link fixture (${error.code}); enable Developer Mode or use a privileged test account to run it.`},()=>{});
  return false;
 }
}
