// The default demo now lives on the server. These tests explicitly exercise
// IndexedDB recovery for projects that predate directory-backed workspaces.
export async function localDemoRoute(send,evaluate,app){
 await send('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/api-docs.html'});
 const id=await evaluate(`(async()=>{
  const {initializeWorkspace}=await import('/workspace-context.js');
  const {createLocalProjectRepository}=await import('/local-projects.js');
  const {createDemoProject}=await import('/wiki-demo.js');
  const {workspaceId}=await initializeWorkspace();
  const repository=await createLocalProjectRepository({workspaceId});
  try{return (await repository.ensureDemo(createDemoProject())).id;}
  finally{repository.close();}
 })()`);
 return '/?local='+encodeURIComponent(id);
}
