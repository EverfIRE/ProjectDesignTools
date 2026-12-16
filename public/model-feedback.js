import {NOTE_LIMITS, normalizeNoteAttachments} from './core/model-notes.js';
import {parseBoardVideo} from './core/board-video.js';
import {projectAssetMime} from './core/project-asset-types.js';
import {renderedMediaURL} from './local-media.js';
import {inlineVideo, mountInlineVideos} from './inline-video.js';
import {captureResourceSession, matchesResourceSession} from './resource-actions.js';
import {createSmartAttachmentSource} from './smart-document-attachment-source.js';

export const feedbackControls = `
  <div class="review-files"></div>
  <div class="review-add-media">
    <input type="file" data-review-files accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/ogg,.ogg,.mov" multiple hidden>
    <button type="button" class="button outline small" data-review-upload>图片或视频</button>
    <button type="button" class="button outline small" data-review-link>视频链接</button>
  </div>
  <div class="review-link-row" hidden>
    <input type="url" aria-label="视频链接" placeholder="视频直链或平台分享链接" maxlength="4096">
    <button type="button" class="button quiet small">添加</button>
  </div>`;

export function feedbackEditor(form, session, {current, writable, update, info, signal}) {
  const origin=captureResourceSession(session);
  const find=selector=>form.querySelector(selector);
  const upload=find('[data-review-upload]'), input=find('[data-review-files]');
  const links=find('.review-link-row'), url=links.querySelector('input');
  const toggle=find('[data-review-link]'), files=find('.review-files');
  let pending=false, owner;
  function ensureCurrent() {
    if (signal.aborted || !matchesResourceSession(session,origin) || !writable() || !current())
      throw Error('项目、批注或编辑权限已改变，请核对后再操作。');
  }
  const source=createSmartAttachmentSource(session,origin,ensureCurrent,ensureCurrent);
  function append(draft, file) {
    ensureCurrent();
    if (draft!==current()) throw Error('当前批注已改变。');
    draft.attachments=normalizeNoteAttachments([...draft.attachments,file]);
  }
  async function addFiles(selected) {
    if (pending || !selected.length) return;
    const draft=current();
    try {
      ensureCurrent();
      if (selected.length+draft.attachments.length>NOTE_LIMITS.attachments) throw Error('每条批注最多添加 8 个附件。');
      pending=true;
      update();
      for (const file of selected) {
        const mime=projectAssetMime(file.name,file.type);
        if (!/^(image|video)\//.test(mime) && mime!=='application/ogg') throw Error('请选择支持的图片或视频文件。');
        info('正在上传 '+file.name+'…');
        const asset=await source.upload(file,ensureCurrent,{signal});
        append(draft,{type:mime.startsWith('image/')?'image':'video',url:asset.url,name:asset.name});
      }
      info();
    } catch (error) {
      if (!signal.aborted) info(error.message,true);
    } finally {
      pending=false;
      if (!signal.aborted) update();
    }
  }
  upload.onclick=()=>input.click();
  input.onchange=()=>{
    const selected=[...input.files];
    input.value='';
    void addFiles(selected);
  };
  form.addEventListener('paste',event=>{
    const selected=Array.from(event.clipboardData?.files??[]);
    if (!selected.length) return;
    event.preventDefault();
    void addFiles(selected);
  },{signal});
  toggle.onclick=()=>{
    links.hidden=!links.hidden;
    if (!links.hidden) url.focus();
    else url.value='';
  };
  function addLink() {
    try {
      const video=parseBoardVideo(url.value.trim());
      if (!video) throw Error('请输入视频直链、哔哩哔哩、YouTube 或 Vimeo 链接。');
      append(current(),{type:'video',url:video.url,name:video.title});
      url.value='';
      links.hidden=true;
      info();
      update();
      return true;
    } catch (error) {
      info(error.message,true);
      url.focus();
      return false;
    }
  }
  links.querySelector('button').onclick=addLink;
  url.onkeydown=event=>{
    if (event.key==='Enter'&&!event.isComposing) {event.preventDefault();addLink();}
  };
  function render() {
    const draft=current();
    if (draft!==owner) {
      url.value='';
      links.hidden=true;
      owner=draft;
    }
    files.replaceChildren();
    if (!draft) return;
    const locked=pending||!writable();
    upload.disabled=toggle.disabled=locked||draft.attachments.length>=NOTE_LIMITS.attachments;
    url.disabled=links.querySelector('button').disabled=locked;
    draft.attachments.forEach((file,index)=>{
      const row=document.createElement('div');
      const name=document.createElement('span');
      name.textContent=file.name;
      name.title=file.url;
      const remove=document.createElement('button');
      remove.type='button';
      remove.textContent='移除';
      remove.className='button quiet small';
      remove.disabled=locked;
      remove.setAttribute('aria-label','移除 '+file.name);
      remove.onclick=()=>{
        if (draft!==current()||pending||!writable()) return;
        draft.attachments.splice(index,1);
        update();
      };
      row.append(name,remove);
      files.append(row);
    });
  }
  return {render,busy:()=>pending,hasLink:()=>!!url.value.trim(),finishLink:()=>!url.value.trim()||addLink()};
}

export function showFeedback(row,note,context) {
  const host=document.createElement('section');
  host.className='review-attachments';
  for (const file of note.attachments) {
    if (file.type==='video') {
      host.insertAdjacentHTML('beforeend',inlineVideo({id:note.id,url:file.url,caption:file.name}));
    } else {
      const image=document.createElement('img');
      image.alt=file.name;
      image.src=renderedMediaURL(file.url);
      const link=document.createElement('a');
      link.href=image.src;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.append(image);
      host.append(link);
    }
  }
  row.append(host);
  const scope=['review',context.pageId||context.homeModuleId,context.blockId,note.id].join('/');
  return mountInlineVideos(host,()=>({session:context.session,videoScope:scope}));
}
