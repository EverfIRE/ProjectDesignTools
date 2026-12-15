const container=document.querySelector('#actions'),search=document.querySelector('#action-search');let catalog=[];
function render(){
  const query=search.value.toLowerCase();container.replaceChildren();
  for(const action of catalog.filter(item=>`${item.name} ${item.title} ${item.description}`.toLowerCase().includes(query))){
    const details=document.createElement('details'),summary=document.createElement('summary'),name=document.createElement('code'),title=document.createElement('span'),description=document.createElement('p'),pre=document.createElement('pre');
    name.textContent=action.name;title.textContent=action.title;summary.append(name,title);description.textContent=action.description;pre.textContent=JSON.stringify(action.parameters,null,2);details.append(summary,description,pre);container.append(details);
  }
}
search.addEventListener('input',render);
try{const response=await fetch('/api/v1/catalog');if(!response.ok)throw new Error(`HTTP ${response.status}`);const data=await response.json();catalog=[...data.actions,...(data.browserProjectActions||[]).map(item=>({...item,description:'浏览器同页操作：window.WenShu.call；不通过 HTTP /actions 执行。'}))];document.querySelector('#action-count').textContent=`${catalog.length} 项`;render();}
catch(error){container.textContent=`操作目录读取失败：${error.message}`;container.classList.add('error');}
try{const response=await fetch('/api/v1/render/status');const data=await response.json();const status=data.renderer??data;document.querySelector('#renderer-status').textContent=status.available?'截图浏览器已就绪。':status.message??status.reason??'未检测到截图浏览器，请设置 WENSHU_BROWSER_PATH。';}
catch(error){document.querySelector('#renderer-status').textContent=`截图服务状态读取失败：${error.message}`;}
