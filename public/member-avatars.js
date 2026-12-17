import {normalizeWpsAvatarUrl} from './core/wps-identity.js';

// Keep the existing initials/icon until the verified image has actually loaded.
export function mountAvatar(target, value, size) {
  const url = normalizeWpsAvatarUrl(value);
  if (!target || !url) return;
  const image = target.ownerDocument.createElement('img');
  image.alt = '';
  image.referrerPolicy = 'no-referrer';
  image.decoding = 'async';
  image.style.cssText = 'display:block;border-radius:50%;object-fit:cover;flex:none;width:'+size+';height:'+size;
  image.onload = () => {
    if (size === '100%') target.replaceChildren(image);
    else if (target.querySelector('svg')) target.querySelector('svg').replaceWith(image);
    else target.prepend(image);
  };
  image.src = url;
}

export function mountMemberAvatars(root, peers, room) {
  if (!root) return;
  const self = room?.authProvider === 'wps' ? room.wpsIdentity?.avatarUrl : undefined;
  mountAvatar(root.querySelector('[data-action="profile"]'), self, '20px');
  root.querySelectorAll('.member-dot, .avatar').forEach((target, i) => {
    const peer = peers[i];
    mountAvatar(target, peer?.clientId === room?.clientId ? self : peer?.avatarUrl, '100%');
  });
}
