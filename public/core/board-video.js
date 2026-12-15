// Resolve locally. Never forward arbitrary share URLs or their query strings to an iframe.
export const VIDEO_PLAYER_ORIGINS = Object.freeze({
  youtube: 'https://www.youtube-nocookie.com',
  bilibili: 'https://player.bilibili.com',
  vimeo: 'https://player.vimeo.com',
});
export const VIDEO_URL_LIMIT = 4096;

// Support media fragments, player query parameters and common share timestamps.
// Zero is an explicit frame request, different from an untimed poster.
export function videoSeconds(value) {
  if (typeof value!=='string' || value.length>40) return;
  const text=value.replace(/^npt:/i,'').split(',')[0];
  const clock=/^(?:(\d+):)?(\d{1,2}):([0-5]?\d(?:\.\d+)?)$/.exec(text);
  const units=/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i.exec(text);
  let seconds;
  if (/^\d+(?:\.\d+)?$/.test(text)) seconds=Number(text);
  else if (clock && (!clock[1] || +clock[2]<60)) seconds=(+clock[1]||0)*3600+clock[2]*60+Number(clock[3]);
  else if (units && text) seconds=(+units[1]||0)*3600+(+units[2]||0)*60+(+units[3]||0);
  if (seconds>=0 && seconds<=604800) return seconds;
}

export function parseBoardVideo(value) {
  if (typeof value !== 'string' || value.length > VIDEO_URL_LIMIT ||
      !/^https?:\/\//i.test(value) || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  let address;
  try { address = new URL(value); } catch { return null; }
  if (address.username || address.password || address.href.length > VIDEO_URL_LIMIT) return null;
  const {hostname, pathname, searchParams, href:url} = address;
  const fragment = new URLSearchParams(address.hash.slice(1));
  const start = [fragment.get('t'), searchParams.get('t'), searchParams.get('start'),
    searchParams.get('time_continue'), searchParams.get('time')].map(videoSeconds).find(n=>n!==undefined);
  if (/\.(mp4|webm|ogv|ogg|m4v|mov)$/i.test(pathname)) return {url, src:url, title:hostname, direct:true, start};
  if (address.port) return null;
  const host = hostname.replace(/^(www|m)\./, '');
  if (['youtube.com','youtu.be','youtube-nocookie.com'].includes(host)) {
    const id = host === 'youtu.be' ? pathname.slice(1) : pathname === '/watch' ? searchParams.get('v')
      : /^\/(?:shorts|embed|live)\/([^/]+)\/?$/.exec(pathname)?.[1];
    if (id && /^[\w-]{11}$/.test(id))
      return {url, src:VIDEO_PLAYER_ORIGINS.youtube+'/embed/'+id+'?autoplay=1', title:'YouTube', provider:'youtube', id, start};
  }
  if (host === 'bilibili.com' || host === 'player.bilibili.com') {
    const id = host === 'player.bilibili.com' && pathname === '/player.html'
      ? searchParams.get('bvid') || 'av'+searchParams.get('aid') : /^\/video\/([^/]+)\/?$/.exec(pathname)?.[1];
    const key = /^BV[a-zA-Z0-9]{10}$/.test(id) ? 'bvid='+id : /^av\d+$/.test(id) ? 'aid='+id.slice(2) : '';
    const part = searchParams.get('p') || searchParams.get('page');
    if (key) return {url, src:VIDEO_PLAYER_ORIGINS.bilibili+'/player.html?'+key+'&autoplay=1'+
      (/^[1-9]\d{0,5}$/.test(part) ? '&page='+part : ''), title:'哔哩哔哩', provider:'bilibili', start};
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const id = /^\/(?:video\/)?(\d+)\/?$/.exec(pathname)?.[1];
    if (id) return {url, src:VIDEO_PLAYER_ORIGINS.vimeo+'/video/'+id+'?autoplay=1', title:'Vimeo', provider:'vimeo', start};
  }
  return null;
}
