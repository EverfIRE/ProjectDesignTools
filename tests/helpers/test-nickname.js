// Complete the same required first-visit form a new browser user sees.
// Existing workspace profiles are intentionally left untouched.
export async function useTestNickname(send,name='测试') {
  await send('Page.enable');
  return send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
    const watcher=new MutationObserver(()=>{
      const form=document.querySelector('#first-nickname');
      if(!form)return;
      watcher.disconnect();
      form.elements.nickname.value=${JSON.stringify(name)};
      form.requestSubmit();
    });
    watcher.observe(document,{childList:true,subtree:true});
    window.addEventListener('pagehide',()=>watcher.disconnect(),{once:true});
  })()`});
}
