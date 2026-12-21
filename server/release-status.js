// A project member can inspect version alignment, never the administrator's
// account, addresses, install paths, credentials, or service logs.
import {readFile} from 'node:fs/promises';
import {APP_VERSION} from '../public/core/app-version.js';

const tag=value=>typeof value==='string'&&/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(value)?value:null;
export async function installedVersion(){
  try{return tag(JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version);}
  catch{return null;}
}

export function createReleaseStatus({version=APP_VERSION,installed=installedVersion,now=Date.now}={}){
  const controllers=new Map();
  // Only called by the authenticated loopback monitor. Stale observations
  // expire, including after the maintenance window is closed.
  function observe(header){
    if(typeof header!=='string'||header.length>256)return;
    let report;
    try{report=JSON.parse(header);}catch{return;}
    if(!['local','remote'].includes(report?.kind)||!tag(report.version))return;
    const operation=['update','rollback','reload'].includes(report.operation)?report.operation:null;
    controllers.set(report.kind,{kind:report.kind,version:report.version,operation,at:now(),
      interrupted:typeof report.interrupted==='boolean'?report.interrupted:null,previous:tag(report.previous)});
  }
  async function read(){
    const disk=await installed();
    const recent=[...controllers.values()].filter(item=>now()-item.at<=30000).sort((a,b)=>b.at-a.at);
    const latest=recent[0],maintenance=latest?.interrupted===null?null:latest;
    const operation=recent.find(item=>item.operation)?.operation;
    const state=operation==='update'?'updating':operation==='rollback'?'rolling_back':operation==='reload'?'reloading':
      maintenance?.interrupted?'interrupted':!disk?'unknown':disk!==version?'service_mismatch':
      recent.some(item=>item.version!==version)?'controller_mismatch':recent.length?'aligned':'unverified';
    return {serviceVersion:version,installedVersion:disk,state,previousVersion:maintenance?.previous??null,
      interrupted:maintenance?.interrupted??null,
      controllers:recent.map(({kind,version,at,operation})=>({kind,version,at,operation})),readOnly:true};
  }
  return {observe,read};
}
