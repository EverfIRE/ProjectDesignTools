const fields = `<label class="field"><span>昵称</span><input name="nickname" autocomplete="nickname" maxlength="48" required placeholder="输入你的名字"></label>
  <div class="form-error" role="alert"></div>`;

function bindProfile(form, session, complete, initial = '') {
  const input = form.elements.nickname, submit = form.querySelector('[type=submit]');
  input.value = initial;
  input.focus();
  input.select();
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      await session.setNickname(input.value);
      if (form.isConnected) complete();
    } catch (error) {
      form.querySelector('[role=alert]').textContent = error.message;
      input.focus();
    } finally { submit.disabled = false; }
  };
}

// A first visit has no project session yet. Do not open an invitation, demo or
// local directory as an anonymous editor while waiting for the user's choice.
export async function requireNickname(session) {
  if (session.preferredNickname) return;
  const saved = session.currentSavedRoom();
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
      <button type="button" class="button quiet">取消</button>
      <button type="submit" class="button primary">保存昵称</button>
    </div></form>`);
  const form = document.querySelector('#profile-form');
  form.querySelector('[type=button]').onclick=()=>close();
  bindProfile(form, session, ()=>{ refresh(); close(); }, session.nickname);
}
