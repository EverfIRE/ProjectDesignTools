#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { restoreProjectBackup } from '../server/restore.js';

function argumentsFor(argv) {
  const options = { dataDir: process.env.DATA_DIR || path.resolve('data'), passwordStdin: false };
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]; const equals = argument.indexOf('=');
    const flag = equals < 0 ? argument : argument.slice(0, equals);
    const inline = equals < 0 ? undefined : argument.slice(equals + 1);
    if (flag === '--help' || flag === '-h') return null;
    if (flag === '--password-stdin' && inline === undefined) { options.passwordStdin = true; continue; }
    if (flag === '--source' || flag === '--data-dir') {
      const value = inline ?? argv[++index];
      if (!value || value.startsWith('--')) throw new Error(`${flag} 缺少目录参数`);
      options[flag === '--source' ? 'sourceDir' : 'dataDir'] = path.resolve(value);
    } else throw new Error(`无法识别的恢复参数：${flag}。密码只能通过隐藏提示或 --password-stdin 输入`);
  }
  if (!options.sourceDir) throw new Error('请使用 --source 指定 ZIP 解压后的备份目录');
  return options;
}

async function readPassword(fromStdin) {
  if (fromStdin) {
    const chunks = []; let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 1024) throw new Error('密码输入过长');
      chunks.push(chunk);
    }
    const password = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
    if (/[\r\n]/.test(password)) throw new Error('--password-stdin 只接受一行新的编辑密码');
    return password;
  }
  if (!process.stdin.isTTY) throw new Error('非交互环境请使用 --password-stdin 从标准输入提供一行新的编辑密码');
  const silent = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const prompt = createInterface({ input: process.stdin, output: silent, terminal: true });
  const abort = new AbortController();
  prompt.once('SIGINT', () => abort.abort());
  try {
    process.stderr.write('新编辑密码（6–128 个字符，输入隐藏）：');
    const password = await prompt.question('', { signal: abort.signal });
    process.stderr.write('\n再次输入新编辑密码：');
    const confirmed = await prompt.question('', { signal: abort.signal });
    process.stderr.write('\n');
    if (password !== confirmed) throw new Error('两次输入的密码不一致');
    return password;
  } finally { prompt.close(); silent.end(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = argumentsFor(process.argv.slice(2));
    if (!options) console.log('用法：node scripts/restore-backup.mjs --source /path/to/extracted-backup [--data-dir ./data] [--password-stdin]\n先解压 ZIP 并停止使用目标数据目录的服务。始终创建新项目码，不覆盖原项目；输入新的编辑密码。');
    else {
      const password = await readPassword(options.passwordStdin);
      const result = await restoreProjectBackup({ ...options, password });
      console.log(JSON.stringify(result));
    }
  } catch (error) { console.error(`恢复失败：${error.message}`); process.exitCode = 1; }
}
