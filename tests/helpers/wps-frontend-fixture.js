import http from 'node:http';
import path from 'node:path';
import {readFile} from 'node:fs/promises';

export async function hostWpsFrontend({available=true}={}){
 const root=path.resolve('public'),identity={appId:'fixture-app',companyId:'fixture-company',userId:'fixture-user',name:'测试 WPS 账号'};let authenticated=false;
 const html=`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/wiki.css"><div style="padding:20px;max-width:600px"><div id="fixture-root"></div></div><script type="module">
import{projectAccessFields,bindProjectAccessFields,projectAccessValues}from'/project-access-fields.js';import{bindJoinAccess}from'/project-access-ui.js';
window.session={workspace:{workspaceId:'workspace_one'},project:{id:'LOCAL'},nickname:'本机昵称'};window.accepted=[];
window.showForm=(kind='create')=>{window.binding?.dispose();const root=document.querySelector('#fixture-root');root.innerHTML=kind==='join'?'<form><label class="field"><span>项目编号</span><input name="projectId" value="PTEST"></label><label class="field"><span>昵称</span><input name="nickname" value="访客" required></label><label class="field"><span>身份</span><select name="role"><option value="editor">编辑者</option><option value="reader">阅读者</option></select></label><label class="field" data-password-field><span>密码</span><input name="password" type="password" required></label><p data-access-status></p><p data-project-error></p><button type="submit">加入项目</button></form>':'<form><label class="field"><span>工程名称</span><input name="name" value="未保存项目名" required></label><label class="field"><span>昵称</span><input name="nickname" value="本机昵称" required></label>'+projectAccessFields()+'<p data-project-error></p><button type="submit">创建项目</button></form>';const form=root.querySelector('form');window.binding=kind==='join'?bindJoinAccess(form,{session:window.session}):bindProjectAccessFields(form,{session:window.session});form.addEventListener('submit',event=>{event.preventDefault();const values=Object.fromEntries(new FormData(form));window.accepted.push(kind==='join'?values:{name:values.name,nickname:values.nickname,...projectAccessValues(values)});});return form;};window.showForm();window.ready=true;</script>`;
 const popup=`<!doctype html><meta charset="utf-8"><button id="fixture-authorize">授权测试账号</button><script src="/fixture-popup.js"></script>`;
 const server=http.createServer(async(request,response)=>{try{const url=new URL(request.url,'http://localhost');const json=value=>{response.setHeader('content-type','application/json');response.end(JSON.stringify(value));};
  if(url.pathname==='/') {response.setHeader('content-type','text/html;charset=utf-8');response.end(html);return;}
  if(url.pathname==='/api/auth/wps/status'){json({available,authenticated:available&&authenticated,...(authenticated?{identity}:{}),...(!available?{message:'尚未配置 WPS 应用'}:{})});return;}
  if(url.pathname==='/api/projects/PTEST/access'){json({access:{mode:'wps',hasEditorPassword:false,hasReaderPassword:false}});return;}
  if(url.pathname==='/api/auth/wps/start'){response.setHeader('content-type','text/html;charset=utf-8');response.end(popup);return;}
  if(url.pathname==='/fixture-popup.js'){response.setHeader('content-type','text/javascript');response.end("document.querySelector('#fixture-authorize').onclick=async()=>{await fetch('/fixture-authorized',{method:'POST'});location.replace('/wps-auth-complete.html');};");return;}
  if(url.pathname==='/fixture-authorized'&&request.method==='POST'){authenticated=true;json({ok:true});return;}
  const file=path.resolve(root,`.${decodeURIComponent(url.pathname)}`);if(!file.startsWith(root+path.sep)){response.writeHead(403);response.end();return;}const content=await readFile(file);response.setHeader('content-type',file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html;charset=utf-8':'text/javascript;charset=utf-8');response.end(content);
 }catch{response.writeHead(404);response.end();}});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return {url:`http://127.0.0.1:${server.address().port}/`,close:()=>new Promise(resolve=>server.close(resolve))};
}
