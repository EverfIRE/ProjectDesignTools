import {lookup,Resolver} from 'node:dns/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {isLanIPv4} from './lan-domain.js';

export class DomainError extends Error {}
export function duckName(value){
  const name=typeof value==='string'?value.trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,''):'';
  if(!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.duckdns\.org$/.test(name))
    throw new DomainError('请填写已注册的 DuckDNS 域名，不含端口和路径。');
  return name;
}

// Do not expose request URLs, response bodies or transport errors to callers.
// An omitted ip in an address update would publish the WAN address.
export async function updateDuck({domain,address,token},signal,txt,clear=false,send=fetch){
  if(!isLanIPv4(address)||!token||clear&&!txt||txt!==undefined&&!/^[\w-]{43}$/.test(txt))
    throw new DomainError('DuckDNS 更新参数无效。');
  const url=new URL('https://www.duckdns.org/update');
  url.search=new URLSearchParams({domains:duckName(domain).split('.')[0],token,
    ...(txt===undefined?{ip:address,verbose:'true'}:{txt,...(clear&&{clear:'true'})})});
  let lines;
  try{
    const res=await send(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    if(!res.ok)throw Error();
    lines=(await res.text()).trim().split(/\r?\n/);
  }catch{throw new DomainError('无法连接 DuckDNS，请检查服务器外网 HTTPS 和系统时间。');}
  if(lines[0]!=='OK')throw new DomainError('DuckDNS 拒绝更新，请核对域名归属和 Token。');
  if(txt===undefined&&lines[1]!==address)throw new DomainError('DuckDNS 未确认目标内网地址，请检查该域名的 IPv4 记录。');
}

export async function records(type,domain){
  const dns=new Resolver({timeout:3500,tries:2});
  try{
    if(type==='TXT')return (await dns.resolveTxt(domain+'.')).map(parts=>parts.join('')).filter(Boolean);
    return type==='AAAA'?await dns.resolve6(domain+'.'):await dns.resolve4(domain+'.');
  }catch(e){
    if(['ENODATA','ENOTFOUND'].includes(e.code))return [];
    throw new DomainError('服务器无法查询 '+type+' 记录，请检查 DNS 连接。');
  }
}

export async function addressMatches({domain,address}){
  let timer;
  try{
    const results=await Promise.race([Promise.all([records('A',domain),lookup(domain,{all:true}),records('AAAA',domain)]),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error()),9000);})]);
    const [ips,local,v6]=results;
    return !v6.length&&ips.length>0&&local.length>0&&ips.every(a=>a===address)&&local.every(a=>a.address===address);
  }catch{return false;}
  finally{clearTimeout(timer);}
}

// ACME errors may contain request details. Translate known failures without
// returning raw messages, challenge values, account URLs or transport headers.
export function issuanceError(error){
  if(error instanceof DomainError)return error;
  const reason=String(error?.message||'');
  const code=error?.code||error?.cause?.code;
  if(error?.response?.status===429||/rateLimited|too many/i.test(reason))
    return new DomainError('证书机构暂时限制了申请频率，请等待自动重试。');
  if(/\bCAA\b/i.test(reason))return new DomainError('证书机构无法通过 CAA 检查，请检查 DuckDNS 的 CAA 记录和权威 DNS 响应。');
  if(/TXT|NXDOMAIN|SERVFAIL|DNS problem|_acme-challenge/i.test(reason))
    return new DomainError('Let’s Encrypt 未能验证公开 DNS 记录，请等待 TXT 记录同步，再重试申请证书。');
  if(/CERT|TLS|SSL|ISSUER|SELF_SIGNED|LEAF_SIGNATURE/.test(code))
    return new DomainError('服务器无法验证 Let’s Encrypt 的 HTTPS 证书，请检查系统时间和网络代理的证书设置。');
  if(['ENOTFOUND','EAI_AGAIN'].includes(code))
    return new DomainError('服务器无法解析 acme-v02.api.letsencrypt.org，请检查服务器 DNS。');
  if(['ECONNABORTED','ETIMEDOUT','ECONNREFUSED','ECONNRESET','EHOSTUNREACH','ENETUNREACH'].includes(code))
    return new DomainError('服务器无法连接 acme-v02.api.letsencrypt.org，请检查服务器出站 HTTPS 连接。');
  return new DomainError('Let’s Encrypt 签发失败，请检查服务器时间、外网 HTTPS 和 DNS 验证记录。');
}

export async function issueCertificate({domain,accountKey},signal,present,remove){
  const {default:acme}=await import('./acme.cjs');
  const client=new acme.Client({directoryUrl:acme.directory.letsencrypt.production,accountKey});
  const [key,csr]=await acme.crypto.createCsr({commonName:domain,altNames:[domain]});
  const guard=acme.axios.interceptors.request.use(config=>{
    if(new URL(config.url).origin!=='https://acme-v02.api.letsencrypt.org')throw new DomainError('证书服务地址不匹配。');
    return {...config,signal,timeout:20000,maxRedirects:0};
  });
  try{
    const cert=await client.auto({csr,termsOfServiceAgreed:true,challengePriority:['dns-01'],
      // Verify the exact published DNS-01 value ourselves before notifying the CA.
      skipChallengeVerification:true,
      challengeCreateFn:async(auth,challenge,txt)=>{
        if(auth.identifier.value!==domain||challenge.type!=='dns-01')throw new DomainError('证书验证方式或域名不匹配。');
        await present(txt);
      },challengeRemoveFn:async(_auth,_challenge,txt)=>remove(txt)});
    return {cert:cert.toString(),key:key.toString()};
  }catch(e){
    signal.throwIfAborted();
    throw issuanceError(e);
  }finally{acme.axios.interceptors.request.eject(guard);}
}

export async function waitForRecord(check,signal){
  for(let attempt=0;attempt<26;attempt++){
    signal.throwIfAborted();
    if(await check())return true;
    await sleep(5000,undefined,{signal});
  }
  return false;
}
