import {normalizeWpsAvatarUrl} from './core/wps-identity.js';

const pendingImages = new WeakMap();

// Keep the existing initials/icon until the verified image has actually loaded.
export function mountAvatar(target, value, replace = false) {
  const url = normalizeWpsAvatarUrl(value);
  if (!target) return;
  pendingImages.delete(target);
  if (!url) return;
  const image = target.ownerDocument.createElement('img');
  image.alt = '';
  image.referrerPolicy = 'no-referrer';
  image.decoding = 'async';
  // Give the image its own box even in auto-sized grid tracks and article styles.
  image.width = image.height = 24;
  image.style.cssText = 'display:block;box-sizing:border-box;border-radius:50%;object-fit:cover;flex:0 0 24px;'+
    'width:24px;height:24px;min-width:24px;min-height:24px;max-width:24px;max-height:24px;margin:0';
  pendingImages.set(target, image);
  image.onload = () => {
    if (pendingImages.get(target) !== image) return;
    pendingImages.delete(target);
    if (replace) {
      Object.assign(target.style,{boxSizing:'border-box',width:'28px',height:'28px',flex:'0 0 28px',
        overflow:'hidden',gridTemplate:'24px/24px',placeContent:'center'});
      target.replaceChildren(image);
    }
    else if (target.querySelector('svg,img')) target.querySelector('svg,img').replaceWith(image);
    else target.prepend(image);
  };
  image.onerror = () => {
    if (pendingImages.get(target) === image) pendingImages.delete(target);
  };
  image.src = url;
}

export function mountMemberAvatars(root, peers, room) {
  if (!root) return;
  const self = room?.authProvider === 'wps' ? room.wpsIdentity?.avatarUrl : undefined;
  mountAvatar(root.querySelector('[data-action="profile"]'), self);
  root.querySelectorAll('.member-dot, .avatar').forEach((target, i) => {
    const peer = peers[i];
    mountAvatar(target, peer?.clientId === room?.clientId ? self || peer?.avatarUrl : peer?.avatarUrl, true);
  });
}
