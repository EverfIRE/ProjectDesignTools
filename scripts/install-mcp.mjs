import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const mcpFiles = [
  '.codex-plugin/plugin.json','.mcp.json','README.md','THIRD_PARTY_LICENSES.txt','dist/server.cjs','dist/server-ca.mjs',
  'skills/edit-luojian-project/SKILL.md','skills/edit-luojian-project/agents/openai.yaml'
].map(name=>'third-party/luojian-mcp/'+name);
const source = fileURLToPath(new URL('../',import.meta.url));
const digest = data => createHash('sha256').update(data).digest('hex');
const pinned = '41a2e891bb9ed601905378c799f75c4a9504c5128fdb56d5640c3c3addb3e22d';
const pinnedCA = '8d6c6004ed341a0abbc5359ece2d9a46776c6eb4d03bbac2e308ed4e550f68db';

export async function packagedMcp(root=source) {
  const files = new Map();
  for (const file of mcpFiles) files.set(file,await readFile(path.join(root,file)));
  if (digest(files.get('third-party/luojian-mcp/dist/server.cjs'))!==pinned) throw Error('MCP 运行文件与发行版本不符，请检查安装包。');
  if (digest(files.get('third-party/luojian-mcp/dist/server-ca.mjs'))!==pinnedCA) throw Error('MCP 证书模块与发行版本不符，请检查安装包。');
  return files;
}

async function installOnce(target,data) {
  await mkdir(path.dirname(target),{recursive:true,mode:0o700});
  try { await writeFile(target,data,{flag:'wx',mode:0o600}); }
  catch(error) {
    if (error.code!=='EEXIST') throw error;
    if (!(await readFile(target)).equals(Buffer.from(data))) throw Error('保留了已有文件，未覆盖不同版本：'+target);
  }
}

function codexCli(args) {
  return spawnSync('codex',args,{windowsHide:true,encoding:'utf8',timeout:15000,shell:false});
}

// The extracted ZIP can be discarded afterwards. Never change an unrelated
// registration or merge credentials across servers.
export async function installMcp(profile,{client='auto',name='luojian',
    root=path.join(homedir(),'.config','luojian-mcp'),run=codexCli}={}) {
  if (!['auto','codex','stdio'].includes(client) || !/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(name)) throw Error('无效的 MCP 客户端类型或服务名。');
  const files = await packagedMcp();
  const dir = path.join(root,'runtime',pinned.slice(0,12));
  for (const [file,data] of files) await installOnce(path.join(dir,file.slice('third-party/luojian-mcp/'.length)),data);
  const entry = path.join(dir,'dist','server.cjs');
  const options = {command:process.execPath,args:[entry],env:{LUOJIAN_CONFIG:profile.config}};
  const fingerprint = digest(JSON.stringify(options)).slice(0,16);
  const descriptor = path.join(root,'connections',name+'-'+fingerprint+'.json');
  await installOnce(descriptor,JSON.stringify({mcpServers:{[name]:options}},null,2)+'\n');
  if (client==='stdio') return {entry,descriptor,registered:false};
  const info = run(['mcp','get',name,'--json']);
  if (info.error?.code==='ENOENT' && client==='auto') return {entry,descriptor,registered:false};
  if (info.status===0) {
    const record=JSON.parse(info.stdout).transport;
    if (record?.args?.[0]===entry && record.env?.LUOJIAN_CONFIG===profile.config) return {entry,descriptor,registered:true};
    throw Error('Codex 已存在同名 MCP，保留原配置。请指定 --name 另选名称。连接文件位于 '+descriptor);
  }
  if (!/No MCP server named/i.test(info.stderr||'')) throw Error('无法确认 Codex 中的现有配置，已保留本地连接文件 '+descriptor);
  const added=run(['mcp','add',name,'--env','LUOJIAN_CONFIG='+profile.config,'--',process.execPath,entry]);
  if (added.status!==0) throw Error('Codex 注册失败，请检查 Codex CLI。连接文件位于 '+descriptor);
  const check=run(['mcp','get',name,'--json']);
  const record=check.status===0 && JSON.parse(check.stdout).transport;
  if (record?.args?.[0]!==entry || record?.env?.LUOJIAN_CONFIG!==profile.config) throw Error('未能核实 Codex 注册，连接文件位于 '+descriptor);
  return {entry,descriptor,registered:true};
}
