// Top-level pages may survive a server restart or return from the back/forward cache.
// Reload through the original server so its navigation policy handles the new
// origin. Never construct a destination from cookies, old WPS settings or hashes.
if(window.top===window){
  let pending=false,last=0,watch;
  const check=async()=>{
    if(pending||document.hidden||Date.now()-last<1200)return;
    pending=true;
    last=Date.now();
    try{
      const response=await fetch('/api/access-origin',{cache:'no-store',credentials:'omit',redirect:'error',
        signal:AbortSignal.timeout(5000)});
      if(!response.ok)return;
      const {entryMode,origin}=await response.json();
      if(!entryMode){clearInterval(watch);return;}
      if(origin&&origin!==location.origin){
        clearInterval(watch);
        location.reload();
      }
    }catch{/* Retry on resume or after the service restarts. */}
    finally{pending=false;}
  };
  for(const event of ['pageshow','focus','hashchange'])window.addEventListener(event,check);
  document.addEventListener('visibilitychange',check);
  watch=setInterval(check,20000);
}
