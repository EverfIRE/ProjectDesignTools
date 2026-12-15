import {localComputerName, loginLauncher, takeLoginFragment} from './computer-name.js';

// Strip launcher data before the workspace reads its deep link.
const launch = globalThis.window?.location ? takeLoginFragment(window) : null;
const platform = () => {
  const os = navigator.userAgentData?.platform || navigator.platform || '';
  if (/Android|iPhone|iPad/.test(navigator.userAgent) || (/^mac/i.test(os) && navigator.maxTouchPoints > 1)) return '';
  return /^win/i.test(os) ? 'windows' : /^mac/i.test(os) ? 'mac' : /^linux/i.test(os) ? 'linux' : '';
};
const fields = `<label class="field"><span>昵称</span><input name="nickname" autocomplete="name" maxlength="48" required placeholder="输入你的名字"></label>
  <button type="button" class="computer-profile" hidden></button><div class="profile-help" role="status"></div>
  <div class="form-error" role="alert"></div>`;

function launcherKey(session) { return session.storageKey('linkweave:launcher'); }
function launcherNonce(session) {
  try { return localStorage.getItem(launcherKey(session)); } catch { return ''; }
}

function bindProfile(form, session, complete, initial = '') {
  const input = form.elements.nickname, submit = form.querySelector('[type=submit]');
  const computer = form.querySelector('.computer-profile'), help = form.querySelector('.profile-help');
  input.value = initial;
  input.focus();
  input.select();
  let suggested = '', downloaded = false;
  const use = name => {
    suggested = name;
    input.value = name;
    input.focus();
    input.select();
    help.textContent = '保存后将使用电脑登录名，仍可修改。';
  };
  const configure = name => {
    if (!name && !platform()) return;
    computer.hidden = false;
    computer.textContent = name ? '使用电脑登录名 · ' + name : '下载电脑登录名启动器';
    computer.onclick = () => {
      if (name) return use(name);
      try {
        const nonce = launcherNonce(session) || [...crypto.getRandomValues(new Uint8Array(16))].map(n=>n.toString(16).padStart(2,'0')).join('');
        const file = loginLauncher(platform(),location.origin,nonce);
        localStorage.setItem(launcherKey(session),nonce);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([file.text],{type:'application/octet-stream'}));
        a.download = file.name;
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        if (!downloaded) {
          downloaded = true;
          window.addEventListener('storage',sync);
          const watcher = new MutationObserver(()=>{
            if (!form.isConnected) { watcher.disconnect(); window.removeEventListener('storage',sync); }
          });
          watcher.observe(document.body,{childList:true,subtree:true});
        }
        help.textContent = (platform()==='windows' ? '双击下载的 Luojian.cmd' : '在下载目录的终端运行 sh Luojian.sh') +
          '，用默认浏览器打开本站。启动器只用于带入电脑登录名，请勿转发。';
      } catch { help.textContent = '无法创建启动器，请在此填写昵称。'; }
    };
  };
  if (session.computerNickname) configure(session.computerNickname);
  else if (initial) void localComputerName().then(name=>{ if (form.isConnected) configure(name); });
  else configure('');
  const sync = event => {
    if (!form.isConnected) return;
    if (downloaded && event.key===session.storageKey('linkweave:launcher-result') && event.newValue) {
      use(event.newValue);
      if (!initial) form.requestSubmit();
    }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await session.setNickname(input.value,{computer:input.value.trim()===suggested});
      if (form.isConnected) complete();
    } catch (error) {
      form.querySelector('[role=alert]').textContent = error.message;
      input.focus();
    } finally { submit.disabled = false; }
  };
}

// Never use an unpaired URL fragment, a service identity or somebody else's WPS name.
export async function requireNickname(session) {
  const preferred = session.preferredNickname, saved = session.currentSavedRoom();
  const selected = new URLSearchParams(location.search).get('project');
  const isWps = selected && (session.workspace.projects.some(p=>p.id===selected && p.access.mode==='wps') ||
    (saved?.projectId===selected && saved.authProvider==='wps'));
  if (isWps) return;
  const paired = launch?.name && launch.nonce === launcherNonce(session) ? launch.name : '';
  const manual = preferred && preferred !== session.computerNickname;
  if (paired) {
    // Fill an already open profile form. A personal nickname still requires "Save".
    try {
      const resultKey = session.storageKey('linkweave:launcher-result');
      localStorage.setItem(resultKey,paired);
      localStorage.removeItem(resultKey);
    } catch { /* The local profile below can still work in this tab. */ }
  }
  if (manual) return;
  const detected = paired || await localComputerName();
  if (detected) {
    if (detected !== preferred) await session.setNickname(detected,{computer:true});
    return;
  }
  if (preferred) return;
  if (saved?.nickname && saved.authProvider !== 'wps' && !['访客','本机用户'].includes(saved.nickname)) {
    await session.setNickname(saved.nickname);
    return;
  }
  const screen = document.createElement('main');
  screen.className = 'identity-screen';
  screen.innerHTML = `<form id="first-nickname" aria-labelledby="identity-title">
    <h1 id="identity-title">设置昵称</h1>
    <p>昵称用于协作署名，可在侧栏修改。</p>
    ${fields}<button type="submit" class="button primary">进入工作空间</button>
  </form>`;
  const siblings = [...document.body.children].filter(element=>!element.inert);
  for (const element of siblings) element.inert = true;
  document.body.append(screen);
  if (launch && !paired) screen.querySelector('.profile-help').textContent='请用下载启动器的浏览器和工作空间打开，或手动输入昵称。';
  const isolate = event=>event.stopPropagation();
  screen.addEventListener('keydown',isolate);
  try {
    await new Promise(resolve=>bindProfile(screen.querySelector('form'), session, resolve));
  } finally {
    screen.remove();
    for (const element of siblings) element.inert = false;
  }
}

export function editNickname(session, show, close, refresh) {
  if (session.room?.authProvider === 'wps') {
    show('当前 WPS 账号','昵称来自已验证的 WPS 账号。','<b data-wps-user></b>');
    document.querySelector('[data-wps-user]').textContent=session.nickname;
    return;
  }
  show('修改昵称','新昵称用于在线成员列表和之后的编辑署名。',
    `<form id="profile-form">${fields}<div class="modal-actions">
      <button type="button" class="button quiet" data-export-mcp-nickname>导出 MCP 署名</button>
      <button type="button" class="button quiet" data-cancel-profile>取消</button>
      <button type="submit" class="button primary">保存昵称</button>
    </div></form>`);
  const form = document.querySelector('#profile-form');
  form.querySelector('[data-cancel-profile]').onclick=()=>close();
  form.querySelector('[data-export-mcp-nickname]').onclick=()=>{
    const identity = {format:'luojian-mcp-nickname', nickname:session.nickname};
    const blob = new Blob([JSON.stringify(identity, null, 2)+'\n'],{type:'application/json'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'luojian-mcp-nickname.json';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  bindProfile(form, session, ()=>{ refresh(); close(); }, session.nickname);
}
