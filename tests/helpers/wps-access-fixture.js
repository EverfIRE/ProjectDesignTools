import http from 'node:http';
import https from 'node:https';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';

// Existing-project fixtures need a roster at revision zero. Seed it from
// test setup, never through the public API or a browser credential.
export function fixtureGrants(){
  const monitorKey=randomBytes(32).toString('hex');
  let roster=[];
  const options={monitorKey,initialWpsMembers(){const members=roster;roster=[];return members;}};
  function seed(body){
    if(body?.accessMode!=='wps'||!body.name||!Array.isArray(body.wpsMembers))return body;
    const {wpsMembers,...input}=body;
    roster=wpsMembers;
    return input;
  }
  async function request(app,route='',body,extra={}){
    const secure=app.protocol==='https',ca=secure?await readFile(app.caPath):undefined;
    return new Promise((resolve,reject)=>{
      const req=(secure?https:http).request({hostname:'127.0.0.1',port:app.port,ca,
        path:'/api/local-admin/wps-projects'+route,method:body?'PUT':'GET',
        headers:{'X-Luojian-Local-Monitor':'1','X-Luojian-Monitor-Key':monitorKey,'Content-Type':'application/json',...extra}},
        res=>{
          const chunks=[];
          res.on('data',data=>chunks.push(data)).on('error',reject).on('end',()=>{
            try{resolve({status:res.statusCode,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}
            catch(e){reject(e);}
          });
        });
      req.on('error',reject);req.end(body?JSON.stringify(body):undefined);
    });
  }
  async function update(app,projectId,wpsMembers,wpsGroups=[]){
    const route='/'+projectId;
    const current=await request(app,route);
    if(current.status!==200)return current;
    return request(app,route,{wpsMembers,wpsGroups,expectedAccessRevision:current.data.accessRevision});
  }
  return {options,seed,request,update};
}
