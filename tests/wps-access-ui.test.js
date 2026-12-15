import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeProjectAccess} from '../public/project-access.js';
import {passwordRequired,readProjectAccess} from '../public/project-access-ui.js';
import {projectAccessValues} from '../public/project-access-fields.js';
import {validateImportFields} from '../public/project-import.js';

test('WPS access never presents a password or upgrades a member into an access manager',()=>{
 assert.deepEqual(normalizeProjectAccess({mode:'wps',hasEditorPassword:true,canManageAccess:false}),{mode:'wps',hasEditorPassword:false,hasReaderPassword:false,canManageAccess:false});
 assert.equal(passwordRequired({mode:'wps'},'editor'),false);
 assert.equal(normalizeProjectAccess({mode:'wps'}).canManageAccess,false);
});
test('WPS form extraction strips stale passwords and validates distinct scoped account members',()=>{
 const result=projectAccessValues({accessMode:'wps',password:'stale-secret',readerPassword:'stale-secret',wpsMembers:'company_1,user_1,reader\ncompany_1,user_2,editor'});
 assert.deepEqual(result,{accessMode:'wps',wpsMembers:[{companyId:'company_1',userId:'user_1',role:'reader'},{companyId:'company_1',userId:'user_2',role:'editor'}]});
 assert.throws(()=>projectAccessValues({accessMode:'wps',wpsMembers:'company,user,owner'}),/身份|角色|reader|editor|格式/);
 assert.throws(()=>projectAccessValues({accessMode:'wps',wpsMembers:'company,user,reader\ncompany,user,editor'}),/重复/);
});
test('private WPS membership metadata is requested with the owner capability and never trusted as a password',async()=>{
 let headers;
 const access=await readProjectAccess('project_1',{token:'owner-capability',fetchImpl:async(url,options)=>{headers=options.headers;return {ok:true,json:async()=>({access:{mode:'wps',hasEditorPassword:false,hasReaderPassword:false,canManageAccess:true,wpsOwner:{companyId:'c',userId:'owner'},wpsMembers:[{companyId:'c',userId:'reader',role:'reader'}]}})};}});
 assert.equal(headers.Authorization,'Bearer owner-capability');assert.equal(access.canManageAccess,true);assert.equal(access.wpsMembers[0].role,'reader');
});
test('new server restore accepts WPS identity mode while retaining explicit member scope and no passwords',()=>{
 const result=validateImportFields({name:'恢复项目',nickname:'测试昵称',accessMode:'wps',password:'ignored-password',confirmPassword:'different',wpsMembers:[{companyId:'c',userId:'r',role:'reader'}]});
 assert.deepEqual(result,{name:'恢复项目',nickname:'测试昵称',accessMode:'wps',wpsMembers:[{companyId:'c',userId:'r',role:'reader'}]});
});
test('WPS restore does not require a local nickname because the server supplies verified identity',()=>{
 assert.deepEqual(validateImportFields({name:'WPS恢复',accessMode:'wps',wpsMembers:[]}),{name:'WPS恢复',accessMode:'wps',wpsMembers:[]});
});
