/** Node.js >=22 client. Uses native fetch; keeps credentials only in this instance. */
export class WenShuClient {
  constructor(baseURL='https://localhost:3210') {
    const url=new URL(baseURL);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('Use an HTTP(S) server URL without embedded credentials');
    this.baseURL=url.href.replace(/\/$/,'');this.token=null;this.projectId=null;this.revision=null;
  }
  async request(path,{method='GET',body,rawBody,contentType,token=this.token,timeoutMs=120000,binary=false}={}) {
    if(!path.startsWith('/api/'))throw new Error('Expected a WenShu /api/ route');
    const headers={};if(token)headers.Authorization=`Bearer ${token}`;
    if(body!==undefined)headers['Content-Type']='application/json';else if(contentType)headers['Content-Type']=contentType;
    const requestBody=body===undefined?rawBody:JSON.stringify(body);
    const response=await fetch(this.baseURL+path,{method,headers,body:requestBody,signal:AbortSignal.timeout(timeoutMs),...(rawBody&&typeof rawBody.pipe==='function'?{duplex:'half'}:{})});
    if(!response.ok){
      const text=await response.text();let payload;try{payload=JSON.parse(text);}catch{payload={message:text};}
      const error=new Error(payload.message||`HTTP ${response.status}`);error.status=response.status;error.code=payload.code;error.details=payload;throw error;
    }
    if(binary)return {bytes:new Uint8Array(await response.arrayBuffer()),contentType:response.headers.get('content-type'),revision:Number(response.headers.get('x-wenshu-revision')??this.revision)};
    return response.headers.get('content-type')?.includes('json')?response.json():response.text();
  }
  acceptSession(value){this.token=value.token;this.projectId=value.project.id;this.revision=value.project.revision;return value.project;}
  async createProject({name,password,nickname='自动化编辑员',readerPassword,...content}) {
    return this.acceptSession(await this.request('/api/v1/projects',{method:'POST',token:null,body:{name,password,nickname,...(readerPassword?{readerPassword}:{}),...content}}));
  }
  async joinProject({projectId,password,nickname='自动化编辑员',role='editor'}) {
    return this.acceptSession(await this.request(`/api/v1/projects/${encodeURIComponent(projectId)}/join`,{method:'POST',token:null,body:{password,nickname,role}}));
  }
  path(suffix=''){if(!this.projectId||!this.token)throw new Error('Join or create a server project first');return `/api/v1/projects/${encodeURIComponent(this.projectId)}${suffix}`;}
  async snapshot(){const value=await this.request(this.path());this.revision=value.revision;return value.project;}
  catalog(){return this.request('/api/v1/catalog',{token:null});}
  workspace(){return this.request('/api/v1/workspace',{token:null});}
  parseMindmap(filename,bytes){return this.request(this.path(`/mindmaps/parse?filename=${encodeURIComponent(filename)}`),{method:'POST',rawBody:bytes,contentType:'application/octet-stream'});}
  rendererStatus(){return this.request('/api/v1/render/status',{token:null});}
  search(query,tag){return this.request(this.path(`/search?q=${encodeURIComponent(query)}${tag?`&tag=${encodeURIComponent(tag)}`:''}`));}
  layoutStructure(){return this.request(this.path('/layout'));}
  async action(action,args={},options={}) {
    return this.mutate('/actions',{action,args},options);
  }
  batch(steps,options={}){return this.action('project.batch',{steps},options);}
  querySmartTable(args){return this.request(this.path('/smart-tables/query'),{method:'POST',body:args});}
  async operations(ops,options={}) {return this.mutate('/operations',{ops},options);}
  async mutate(endpoint,payload,{expectedRevision=this.revision,requestId=`ai_${crypto.randomUUID().replaceAll('-','')}`,dryRun=false}={}){
    const body={requestId,expectedRevision,...payload,...(dryRun?{dryRun:true}:{})};
    try{const value=await this.request(this.path(endpoint),{method:'POST',body});if(!dryRun)this.revision=value.revision;return value;}
    catch(error){error.retryRequest={endpoint,body};throw error;}
  }
  // For a transport failure, reuse the original requestId/body; never blindly retry a 409 with a newer revision.
  async retry({endpoint,body}){const value=await this.request(this.path(endpoint),{method:'POST',body});if(!body.dryRun)this.revision=value.revision;return value;}
  render(target,{viewport={width:1440,height:1000},fullPage=true,expectedRevision=this.revision}={}) {
    return this.request(this.path('/render/screenshot'),{method:'POST',body:{target,viewport,fullPage,expectedRevision}});
  }
  renderedLayout(target,{viewport={width:1440,height:1000},fullPage=false,expectedRevision=this.revision}={}) {
    return this.request(this.path('/render/layout'),{method:'POST',body:{target,viewport,fullPage,expectedRevision}});
  }
  screenshotPNG(target,{viewport={width:1440,height:1000},fullPage=true,expectedRevision=this.revision}={}) {
    return this.request(this.path('/render/screenshot.png'),{method:'POST',body:{target,viewport,fullPage,expectedRevision},binary:true});
  }
  uploadMedia(name,bytes,contentType){return this.request(this.path(`/assets?name=${encodeURIComponent(name)}`),{method:'POST',rawBody:bytes,contentType,timeoutMs:300000});}
  downloadZIP(){return this.request(this.path('/export'),{binary:true,timeoutMs:300000});}
  prepareZIP(bytes){return this.request('/api/v1/project-imports',{method:'POST',rawBody:bytes,contentType:'application/zip',token:null,timeoutMs:300000});}
  commitZIP(ticket,{name,nickname='自动化编辑员',password,readerPassword}){return this.request(`/api/v1/project-imports/${ticket.importId}/commit`,{method:'POST',token:ticket.token,body:{name,nickname,password,...(readerPassword?{readerPassword}:{})},timeoutMs:300000});}
  importStatus(ticket){return this.request(`/api/v1/project-imports/${ticket.importId}`,{token:ticket.token});}
  cancelImport(ticket){return this.request(`/api/v1/project-imports/${ticket.importId}`,{method:'DELETE',token:ticket.token});}
}
