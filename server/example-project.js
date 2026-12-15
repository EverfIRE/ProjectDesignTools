import {constants} from 'node:fs';
import {lstat, open, realpath, rename, rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {createDemoProject} from '../public/wiki-demo.js';
import {LIMITS, validateProject} from '../public/core/operations.js';

export async function readExampleProject(directory) {
  const filename = path.join(directory,'examples','template.json');
  if (await realpath(path.dirname(filename))!==path.dirname(filename))throw new Error('示例目录不能是链接');
  let info = await lstat(filename).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if (!info) {
    const temporary = path.join(path.dirname(filename),'.example-'+randomBytes(8).toString('hex')+'.tmp');
    const value = validateProject(createDemoProject(),{compact:true});
    try {
      const file = await open(temporary,'wx',0o600);
      try { await file.writeFile(JSON.stringify(value)+'\n','utf8'); await file.sync(); }
      finally { await file.close(); }
      await rename(temporary,filename);
    } finally { await rm(temporary,{force:true}).catch(()=>{}); }
    info = await lstat(filename);
  }
  if (!info.isFile() || info.size > LIMITS.projectBytes+1) throw new Error('示例模板必须是有效的工程文件');
  const file = await open(filename,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.ino!==info.ino || opened.dev!==info.dev || opened.size > LIMITS.projectBytes+1)
      throw new Error('示例模板在读取期间发生变化');
    return validateProject(JSON.parse(await file.readFile('utf8')),{compact:true});
  } finally { await file.close(); }
}
