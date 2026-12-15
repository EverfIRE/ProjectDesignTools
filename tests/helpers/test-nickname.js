// Seed a browser's existing nickname only in the isolated test workspace.
// Read the actual ID so a directory switch never inherits another user's name.
export async function useTestNickname(send,name='测试') {
  await send('Page.enable');
  return send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    const request=window.fetch;
    window.fetch=async function(resource,...args) {
      const response=await request.call(this,resource,...args);
      if(resource==='/api/v1/workspace' && response.ok) {
        const {workspaceId}=await response.clone().json();
        const prefix='linkweave:workspace:'+workspaceId+':linkweave:';
        if(!localStorage.getItem(prefix+'wiki-nickname')&&!localStorage.getItem(prefix+'nickname'))
          localStorage.setItem(prefix+'nickname',${JSON.stringify(name)});
      }
      return response;
    };
  })()`});
}
