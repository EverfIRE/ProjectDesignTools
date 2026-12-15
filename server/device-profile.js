import {randomBytes} from 'node:crypto';
import {cleanLoginName} from '../public/computer-name.js';

// A browser cannot read its computer's account. The native launcher offers a
// display name once, to a browser at the same address. Never issue a session,
// change permissions, or accept a project / account identifier here.
export function createDeviceProfiles({json, bodyJSON, rate, now = Date.now}) {
  const pending = new Map();
  const ttl = 60_000;
  return async function deviceProfile(request, response, action) {
    const {headers, socket} = request;
    const ip = socket.remoteAddress;
    const origin = (socket.encrypted ? 'https://' : 'http://') + headers.host;
    const reject = status => {
      request.resume();
      return json(response,status,{error:'设备署名不可用，请从本机重新打开启动器。'});
    };
    if (request.method !== 'POST') return reject(405);
    if (!ip || !headers.host || Object.keys(headers).some(key=>/^(?:forwarded|via|x-real-ip|x-forwarded-.*)$/.test(key))) return reject(403);
    rate('device-profile:'+ip, 60);
    if (action === 'offer') {
      if (headers.origin || headers['sec-fetch-site'] || headers['x-luojian-device'] !== '1') return reject(403);
      const {name} = await bodyJSON(request, 2048);
      if (typeof name !== 'string' || !/^[A-Za-z0-9+/]{1,1024}={0,2}$/.test(name)) return reject(400);
      let nickname;
      try {
        nickname = cleanLoginName(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(name,'base64')));
      } catch { return reject(400); }
      if (!nickname) return reject(400);
      const time = now();
      for (const [key, item] of pending) {
        if (item.expires > time) break;
        pending.delete(key);
      }
      if (pending.size >= 2048) return reject(429);
      const ticket = randomBytes(24).toString('hex');
      const cleanup = setTimeout(()=>pending.delete(ticket),ttl);
      cleanup.unref();
      pending.set(ticket, {ip,origin,nickname,expires:time+ttl,cleanup});
      return json(response,200,{ticket});
    }
    if (action !== 'claim' || headers.origin !== origin || headers['x-luojian-device'] !== 'claim') return reject(403);
    const {ticket} = await bodyJSON(request, 256);
    const item = pending.get(ticket);
    if (!item || item.expires <= now() || item.ip !== ip || item.origin !== origin) return reject(404);
    clearTimeout(item.cleanup);
    pending.delete(ticket);
    return json(response,200,{nickname:item.nickname});
  };
}
