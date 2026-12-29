import {AI_RULE_KINDS, AI_RULES_FILE, AI_INTERVALS, aiRulesFileText, normalizeAiRules} from './core/ai-rules.js';
import {commitAutomation} from './automation-session.js';
import {pageTagIndex,tagKey} from './core/page-tags.js';
import {esc} from './wiki-ui.js';

function download(name,value) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([aiRulesFileText(value)],{type:'application/json'}));
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
const kinds=Object.entries(AI_RULE_KINDS).map(([id,label])=>`<option value="${id}">${label}</option>`).join('');
const intervals=Object.entries(AI_INTERVALS).map(([minutes,label])=>`<option value="${minutes}">${label}</option>`).join('');
function addPlacement(target,entry={kind:'document',path:'',prefix:''}) {
  const row=document.createElement('div');
  row.className='ai-rule-row';
  row.innerHTML=`<select aria-label="内容类型">${kinds}</select>
    <input aria-label="归入目录" placeholder="归入目录，如 设计/交付" maxlength="640">
    <input aria-label="名称前缀" placeholder="名称前缀" maxlength="80">
    <button type="button" class="button quiet small" aria-label="移除归档要求">移除</button>`;
  row.querySelector('select').value=entry.kind;
  const [path,prefix]=row.querySelectorAll('input');
  path.value=entry.path;prefix.value=entry.prefix;
  row.querySelector('button').onclick=()=>{
    row.remove();
    target.dispatchEvent(new Event('input',{bubbles:true}));
  };
  target.append(row);
}

export function openProjectAiRules({session,show,close,getDialog,assertCurrent,checks}){
  const source=session.authoritative;
  const existing=pageTagIndex(source.pages).tags.filter(t=>!/[\r\n\t]/.test(t.name));
  let saved=source.aiRules??null;
  show('AI 写入规则',source.name,`<section class="ai-rules" data-resource-library-disabled>
    <div class="ai-rule-bar ai-rule-toolbar">
      <nav class="ai-rule-tabs" aria-label="规则设置">
        <button type="button" aria-pressed="true" data-ai-edit data-ai-section="text">项目规范</button>
        <button type="button" aria-pressed="false" data-ai-section="paths">页面目录</button>
        <button type="button" aria-pressed="false" data-ai-section="naming">分类与命名 <span data-ai-count></span></button>
        <button type="button" aria-pressed="false" data-ai-section="limits">正文与标签</button>
        <button type="button" aria-pressed="false" data-ai-section="checks">检查设置</button>
        <button type="button" aria-pressed="false" data-ai-section="results" data-ai-results>检查结果</button>
      </nav>
      <div data-ai-files><button class="button quiet small" data-ai-import>导入规则</button><input type="file" accept=".json,application/json" hidden data-ai-input>
      <button class="button outline small" data-ai-export>导出规则</button></div>
    </div>
    <form data-ai-form>
      <section data-ai-pane="text">
        <div class="ai-rule-bar"><label for="ai-rule-instructions">项目写入规范</label>
          <div><span data-ai-length class="ai-rule-note"></span>
          <button class="button outline small" type="button" data-ai-expand aria-pressed="false">放大编辑</button></div>
        </div>
        <textarea id="ai-rule-instructions" name="instructions" maxlength="6000" placeholder="例如，按任务归档，正文先写结论，再列验收记录。"></textarea>
        <div class="ai-rule-bar ai-rule-note"><span>项目规范优先于通用模板和历史写法。填写后，AI 须先预演，再对照原文复核。</span><button type="button" class="button quiet small" data-ai-limits></button></div>
      </section>
      <section data-ai-pane="paths" hidden>
        <div class="ai-rule-bar ai-rule-options">
          <label>最多层级 <input type="number" name="maxDepth" min="1" max="32" placeholder="不限"></label>
          <label><input type="checkbox" name="uniqueTitles"> 同级标题不重复</label>
          <label><input type="checkbox" name="requireSummary"> 内容页需摘要</label>
        </div>
        <div class="ai-rule-pair">
          <label class="ai-rule-field">允许的顶层页面<span class="ai-rule-note">每行一个，留空不限</span><textarea name="rootTitles" placeholder="例如，工作记录"></textarea></label>
          <label class="ai-rule-field">必备目录<span class="ai-rule-note">每行一条路径，缺失时列入检查结果</span><textarea name="requiredPaths" placeholder="例如，设计/交付"></textarea></label>
        </div>
        <label class="ai-strict-paths"><input type="checkbox" name="requirePaths"> 缺少必备目录时拦截 AI 写入，可在同一批操作中补齐</label>
      </section>
      <section data-ai-pane="naming" hidden>
        <div class="ai-rule-bar"><label>筛选类型 <select data-ai-filter><option value="">全部类型</option>${kinds}</select></label>
          <button type="button" class="button outline small" data-ai-add>＋ 添加要求</button></div>
        <div class="ai-rule-scroll">
          <div class="ai-rule-row ai-rule-columns" aria-hidden="true"><span>内容类型</span><span>归入目录</span><span>名称前缀</span><span></span></div>
          <div data-ai-rows></div>
          <p class="ai-rule-note" data-ai-empty></p>
        </div>
      </section>
      <section data-ai-pane="limits" hidden>
        <div class="ai-rule-pair">
          <label class="ai-rule-field">必备章节<span class="ai-rule-note">每行一个标题，正文页使用标题块或 Markdown 标题</span><textarea name="requiredHeadings" rows="5" placeholder="结论&#10;验收记录"></textarea></label>
          <label class="ai-rule-field">禁用词<span class="ai-rule-note">每行一个，检查标题、摘要、标签、正文和图注</span><textarea name="blockedTerms" rows="5" placeholder="例如，待补充"></textarea></label>
        </div>
        <div class="ai-rule-bar ai-rule-options">
          <label>每页最多 <input type="number" name="maxTags" min="1" max="12" placeholder="不限"> 个标签</label>
          <label>标签来源 <select name="tagMode">
            <option value="open">允许新增</option>
            <option value="existing">只复用项目已有标签</option>
            <option value="list">仅限指定清单</option>
          </select></label>
        </div>
        <div data-ai-allowed hidden>
          <label class="ai-rule-field">允许的标签<span class="ai-rule-note">每行一个，最多 64 个</span><textarea name="allowedTags" rows="3" placeholder="例如，角色设计"></textarea></label>
          <div data-ai-tag-picks class="tag-suggestions"></div>
        </div>
        <span class="ai-rule-note" data-ai-tag-note></span>
        <span class="ai-rule-note">保存后拦截不符合规则的自动化写入。人工修改只记录在检查结果中。</span>
      </section>
      <section data-ai-pane="checks" hidden>
      <div class="ai-rule-bar"><label>相似内容检查
        <select name="duplicateCheck">
          <option value="block">拦截 AI 写入高度重复的内容</option>
          <option value="report">仅报告</option>
          <option value="off">关闭</option>
        </select></label>
        <span class="ai-rule-note">人工编辑不受限，不自动删除或合并</span></div>
      <details data-ai-terms class="ai-rule-note"><summary>比较依据与项目同义词</summary>
        <p>跨目录比较标题用词与语序、标签重合度和正文。项目同义词会参与标题和正文匹配。同类资料比较内容梗概，多次引用同一原件只算一份。缺少正文、仅有媒体说明或版本不同的候选只供复核。</p>
        <label class="ai-rule-field">项目同义词（每行一组，用逗号分隔）<textarea rows="2" name="duplicateTerms" placeholder="角色绑定，骨骼绑定，rigging"></textarea></label>
      </details>
      <div class="ai-rule-bar"><label>自动检查 <select name="intervalMinutes">${intervals}</select></label>
        <span class="ai-rule-note">${session.isShared?'由服务器定期检查':'仅在本机打开工程时检查'}，不会自动修改内容</span></div>
      <details class="ai-rule-note"><summary>${AI_RULES_FILE} 生效范围</summary>
        AI 负责核对文风、顺序和内容要求。程序检查已配置的具体条件。目录、分类和命名要求用于拦截不合规的自动化写入，人工修改只列入检查结果。目录按页面标题逐级匹配，包含子目录。同一类型的多条要求满足任一条即可，通用要求与具体类型同时生效。附件和独立资料按引用它们的页面归档。必备目录缺失会列入报告。
      </details>
      </section>
      <div class="ai-rule-bar ai-rule-footer"><button type="button" class="button quiet" data-ai-disable>停用规则</button>
       <div><button type="button" class="button outline" data-ai-cancel>取消</button> <button class="button primary" type="submit">保存规则</button></div>
      </div>
    </form>
    <div data-ai-panel hidden>
      <div class="ai-rule-bar"><span data-ai-time></span><div><button class="button quiet small" data-ai-download hidden>导出结果</button>
      <button class="button primary small" data-ai-run>立即检查</button></div></div>
      <div data-ai-list></div>
    </div>
    <div data-ai-message role="status"></div>
  </section>`,{wide:true});
  const host=getDialog().querySelector('.ai-rules'),$=selector=>host.querySelector(selector);
  const form=$('[data-ai-form]'), fields=form.elements, rows=$('[data-ai-rows]'), panel=$('[data-ai-panel]');
  let busy=false,runId=0,report;
  function notify(message,error=false){
    const el=$('[data-ai-message]');
    el.classList.toggle('form-error',error);
    el.textContent=message;
  }
  function guard(){
    assertCurrent();
    if(!host.isConnected||!getDialog().open)throw Error('窗口已关闭。');
    if(JSON.stringify(session.authoritative.aiRules??null)!==JSON.stringify(saved))throw Error('项目规则已被修改，请先导出草稿，再重新打开。');
  }
  const filter=$('[data-ai-filter]'),expand=$('[data-ai-expand]');
  const lines=key=>fields[key].value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  function refreshLimits(){
    const mode=fields.tagMode.value;
    $('[data-ai-allowed]').hidden=mode!=='list';
    const used=new Set(lines('allowedTags').map(tagKey));
    $('[data-ai-tag-picks]').innerHTML=mode!=='list'?'':existing.filter(t=>!used.has(t.key)).slice(0,6)
      .map(t=>`<button type="button" data-pick="${esc(t.name)}" title="${esc(t.name)}">＋ <span class="tag-name">${esc(t.name)}</span></button>`).join('');
    $('[data-ai-tag-note]').textContent=(mode==='existing'?'仅限本次写入前可见的项目标签，可留空。':'')+'仅改正文时保留原标签。大小写、全半角不同的同名标签不能重复添加。';
    $('[data-ai-limits]').textContent='设置正文检查 ›';
  }
  $('[data-ai-limits]').onclick=()=>tab('limits');
  $('[data-ai-tag-picks]').onclick=event=>{
    const button=event.target.closest('[data-pick]');
    if(!button)return;
    fields.allowedTags.value=[...lines('allowedTags'),button.dataset.pick].join('\n');
    refreshLimits();markDraft();
  };
  fields.tagMode.onchange=refreshLimits;
  let changed=false;
  function refreshRows(){
    let visible=0;
    for(const row of rows.children){
      row.hidden=!!filter.value&&filter.value!==row.firstElementChild.value;
      if(!row.hidden)visible++;
    }
    $('[data-ai-count]').textContent=rows.childElementCount;
    $('[data-ai-empty]').textContent=visible?'':filter.value?'该类型暂无要求。':'尚未设置分类与命名要求。';
    $('[data-ai-empty]').hidden=!!visible;
    $('[data-ai-add]').disabled=busy||rows.childElementCount>=64;
  }
  function markDraft(){
    changed=true;
    notify('有未保存修改');
    $('[data-ai-length]').textContent=fields.instructions.value.length+' / 6000';
  }
  form.addEventListener('input',event=>{
    if(event.target===filter)return;
    if(event.target.closest('[data-ai-pane=limits]'))refreshLimits();
    if(event.target===rows||rows.contains(event.target)&&event.target.tagName==='SELECT')refreshRows();
    markDraft();
  });
  filter.onchange=refreshRows;
  function enlarge(value){
    host.toggleAttribute('data-expanded',value);
    expand.setAttribute('aria-pressed',String(value));
    expand.textContent=value?'还原窗口':'放大编辑';
  }
  expand.onclick=()=>{enlarge(!host.hasAttribute('data-expanded'));fields.instructions.focus({preventScroll:true});};
  fields.maxDepth.addEventListener('invalid',()=>tab('paths'));
  fields.maxTags.addEventListener('invalid',()=>tab('limits'));
  function populate(rules){
    for(const key of ['rootTitles','requiredPaths'])fields[key].value=rules[key].join('\n');
    fields.instructions.value=rules.instructions;
    fields.maxDepth.value=rules.maxDepth||'';
    fields.intervalMinutes.value=rules.intervalMinutes;
    fields.duplicateCheck.value=rules.duplicateCheck??'report';
    fields.duplicateTerms.value=(rules.duplicateTerms??[]).map(group=>group.join('，')).join('\n');
    fields.duplicateCheck.onchange=()=>{$('[data-ai-terms]').hidden=fields.duplicateCheck.value==='off';};
    fields.duplicateCheck.onchange();
    fields.requireSummary.checked=rules.requireSummary;
    const limits=rules.writeLimits;
    fields.requirePaths.checked=limits?.requirePaths??false;
    fields.maxTags.value=limits?.maxTags||'';
    fields.tagMode.value=limits?.tagMode??'open';
    for(const key of ['allowedTags','requiredHeadings','blockedTerms'])fields[key].value=(limits?.[key]??[]).join('\n');
    refreshLimits();
    fields.uniqueTitles.checked=rules.uniqueTitles;
    rows.replaceChildren();
    for(const entry of rules.placements)addPlacement(rows,entry);
    filter.value='';
    refreshRows();
    fields.instructions.scrollTop=0;
    $('[data-ai-length]').textContent=fields.instructions.value.length+' / 6000';
    $('[data-ai-disable]').hidden=!saved;
  }
  function collect(){
    const placements=Array.from(rows.children,row=>{
      const [kind,path,prefix]=row.children;
      return {kind:kind.value,path:path.value.trim(),prefix:prefix.value.trim()};
    });
    return normalizeAiRules({version:1,instructions:fields.instructions.value,rootTitles:lines('rootTitles'),
      requiredPaths:lines('requiredPaths'),placements,maxDepth:Number(fields.maxDepth.value),uniqueTitles:fields.uniqueTitles.checked,
      requireSummary:fields.requireSummary.checked,intervalMinutes:Number(fields.intervalMinutes.value),
      writeLimits:{maxTags:Number(fields.maxTags.value),tagMode:fields.tagMode.value,
        allowedTags:fields.tagMode.value==='list'?lines('allowedTags'):[],requiredHeadings:lines('requiredHeadings'),
        blockedTerms:lines('blockedTerms'),requirePaths:fields.requirePaths.checked},
      duplicateCheck:fields.duplicateCheck.value==='report'&&saved&&!saved.duplicateCheck?undefined:fields.duplicateCheck.value,
      duplicateTerms:lines('duplicateTerms').map(line=>line.split(/[,，]/))});
  }
  populate(saved??normalizeAiRules({version:1,intervalMinutes:1440,duplicateCheck:'block'}));
  $('[data-ai-add]').onclick=()=>{
    if(rows.childElementCount>=64)return;
    tab('naming');
    addPlacement(rows,{kind:filter.value||'document',path:'',prefix:''});
    refreshRows();markDraft();
    rows.lastChild.scrollIntoView({block:'nearest'});
    rows.lastChild.querySelector('select').focus({preventScroll:true});
  };
  $('[data-ai-cancel]').onclick=close;
  $('[data-ai-export]').onclick=()=>{try{download(AI_RULES_FILE,collect());}catch(error){notify(error.message,true);}};
  $('[data-ai-import]').onclick=()=>$('[data-ai-input]').click();
  $('[data-ai-input]').onchange=async event=>{
    const file=event.target.files?.[0];event.target.value='';
    if(!file)return;
    try{
      if(file.size>32768)throw Error('规则文件不能超过 32 KiB。');
      const rules=normalizeAiRules(JSON.parse(await file.text()));
      guard();
      if(busy)return;
      populate(rules);tab('text');changed=true;notify('规则已载入，保存后生效。');
    }catch(error){notify(error instanceof SyntaxError?'请导入有效的 JSON 规则文件。':error.message,true);}
  };
  async function save(disable){
    if(busy)return;
    let started=false;
    try{
      guard();
      if(!session.writable||session.pending.length||session.inflight||session.status==='local-unsaved')throw Error('请等待工程保存完成，并确认有管理权限。');
      const rules=disable?null:collect();
      if(JSON.stringify(saved)===JSON.stringify(rules)){changed=false;notify('规则没有变化。');return;}
      if(disable&&!confirm('停用后，本工程将移除 AI 写入规则并停止定期检查。已有内容不变。'))return;
      busy=started=true;
      host.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=true);
      notify('正在保存…');
      const result=await commitAutomation({session,ops:[{kind:'project:ai-rules',expectedRevision:session.authoritative.revision,rules}]});
      if(result.status!=='saved')throw Error('仍在等待保存确认，请稍后重新打开核对。');
      assertCurrent();
      if(!host.isConnected)return;
      saved=rules;changed=false;
      $('[data-ai-disable]').hidden=!saved;
      notify(disable?'已停用规则。':'规则已保存。');
      if(!session.isShared){checks.clear();void checks.tick().catch(error=>notify(error.message,true));}
    }catch(error){
      if(error.code==='INVALID_AI_RULES'){
        const section=/标签|章节|禁用词/.test(error.message)?'limits':/层级|顶层|必备目录/.test(error.message)?'paths':/同义词|检查/.test(error.message)?'checks':/规范|说明/.test(error.message)?'text':'naming';
        tab(section);
        if(section==='checks')$('[data-ai-terms]').open=true;
        if(section==='naming'){filter.value='';refreshRows();}
      }
      notify(error.message,true);
    }
    finally{
      if(started){busy=false;host.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=false);refreshRows();}
    }
  }
  form.onsubmit=e=>{e.preventDefault();void save(false);};
  $('[data-ai-disable]').onclick=()=>save(true);
  const run=$('[data-ai-run]'),list=$('[data-ai-list]'),time=$('[data-ai-time]'),output=$('[data-ai-download]');
  function display(result){
    report=result;
    output.hidden=!result;
    list.replaceChildren();
    if(!result){time.textContent=saved?'暂无检查记录':'请先保存规则';return;}
    time.textContent=new Date(result.checkedAt).toLocaleString('zh-CN')+' · '+result.total+' 项待核对'+
      (result.revision!==session.authoritative.revision?' · 内容已更新':'');
    if(saved?.intervalMinutes){
      const next=document.createElement('small');
      next.className='ai-rule-next';
      next.textContent='下次检查约在 '+new Date(result.checkedAt+saved.intervalMinutes*60000).toLocaleString('zh-CN')+
        (session.isShared?'':'，需保持工程打开');
      time.append(next);
    }
    if(!result.total){list.textContent='已配置的自动检查项未发现问题。';return;}
    if(result.issues.length<result.total)notify('最近记录保留前 300 项，点击「立即检查」可查看和导出全部。');
    let shown=0;
    const more=document.createElement('button');more.className='button outline small';more.textContent='显示更多';
    function append(){
      more.remove();
      for(const item of result.issues.slice(shown,shown+50)){
        const row=document.createElement('div');
        row.className='ai-rule-issue';
        const title=document.createElement('strong'),reason=document.createElement('span');
        title.textContent=item.path;reason.textContent=item.reason;
        row.append(title,reason);
        const pair=item.matchId&&['duplicate.high','duplicate.review'].includes(item.code);
        const kind=pair&&item.kind==='resource'?'resource':'page';
        const links=document.createElement('div');links.className='ai-issue-links';
        if(pair)row.dataset.duplicate=item.code;
        const label=kind==='resource'?'资料':'页面';
        for(const [index,id] of (pair?[item.id,item.matchId]:[item.pageId]).entries()){
          if(!id||kind==='page'&&!session.authoritative.pages.some(p=>p.id===id&&!p.archived))continue;
          const go=document.createElement('button');go.className='button outline small';
          go.textContent=pair?label+(index+1):'打开页面';
          go.title=id;
          go.onclick=()=>{
            try{
              guard();
              const url=new URL('/',location.origin);
              url.searchParams.set(session.isShared?'project':'local',session.isShared?source.id:session.activeLocalProjectId);
              url.hash='/'+kind+'/'+encodeURIComponent(id);
              window.open(url.href,'_blank','noopener');
            }catch(error){notify(error.message,true);}
          };
          links.append(go);
        }
        if(links.childElementCount)row.append(links);
        list.append(row);shown++;
      }
      if(shown<result.issues.length)list.append(more);
    }
    more.onclick=append;append();
  }
  async function load(execute){
    const token=++runId;
    display(null);run.disabled=true;
    try{
      guard();
      if(!saved)return;
      time.textContent=execute?'正在检查…':'正在读取…';
      notify(changed?'有未保存修改，检查仅使用已保存的规则。':'');
      let result;
      if(session.isShared){
        const response=await fetch('/api/projects/'+encodeURIComponent(source.id)+'/ai-check',{
          method:execute?'POST':'GET',headers:{Authorization:'Bearer '+session.room.token,'Content-Type':'application/json'},
          body:execute?'{}':undefined,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(60000),
        });
        const body=await response.json();
        if(!response.ok)throw Error(body.message||'检查失败，请核对服务器版本。');
        result=body.report;
      }else result=execute?await checks.run():checks.last();
      guard();
      if(token===runId)display(result);
    }catch(error){if(token===runId){time.textContent='';notify(error.message,true);}}
    finally{if(token===runId)run.disabled=!saved;}
  }
  function tab(section){
    ++runId;
    const results=section==='results';
    if(section!=='text')enlarge(false);
    form.hidden=results;panel.hidden=!results;$('[data-ai-files]').hidden=results;
    for(const item of host.querySelectorAll('[data-ai-pane]'))item.hidden=item.dataset.aiPane!==section;
    for(const button of host.querySelectorAll('[data-ai-section]'))button.setAttribute('aria-pressed',String(button.dataset.aiSection===section));
    notify(changed?'有未保存修改':'');
    if(results)void load(false);
  }
  for(const button of host.querySelectorAll('[data-ai-section]'))button.onclick=()=>tab(button.dataset.aiSection);
  run.onclick=()=>load(true);
  output.onclick=()=>{try{guard();if(report)download('AI_CHECK.json',report);}catch(error){notify(error.message,true);}};
}
