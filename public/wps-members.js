/** UI parsing only. The server validates the verified owner and every role again. */
export function parseWpsMembers(input = []) {
 let rows = input;
 if (typeof rows === 'string') {
  if(rows.length>262144)throw Error('WPS 成员配置过长。');
  const text=rows.trim();
  if(text.startsWith('[')) {try{rows=JSON.parse(text);}catch{throw Error('WPS 成员 JSON 格式无效。');}}
  else rows=text?text.split(/\r?\n/).filter(line=>line.trim()).map(line=>{const parts=line.split(/[,，]/).map(s=>s.trim());if(parts.length!==3)throw Error('成员格式为：企业 ID,用户 ID,reader 或 editor。');return {companyId:parts[0],userId:parts[1],role:({'阅读者':'reader','编辑者':'editor'})[parts[2]]||parts[2]};}):[];
 }
 if(!Array.isArray(rows)||rows.length>200)throw Error('WPS 成员最多 200 个。');
 const seen=new Set();
 return rows.map(row=>{
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!['companyId','userId','role'].includes(key)))throw Error('WPS 成员格式无效。');
  for(const key of ['companyId','userId'])if(typeof row[key]!=='string'||!row[key]||row[key]!==row[key].trim()||row[key].length>256||/[\s,，\u0000-\u001f\u007f]/u.test(row[key]))throw Error('企业 ID 和用户 ID 必须来自已验证的 WPS 账号。');
  if(!['reader','editor'].includes(row.role))throw Error('成员角色必须为 reader（阅读者）或 editor（编辑者）。');
  const key=JSON.stringify([row.companyId,row.userId]);if(seen.has(key))throw Error('WPS 成员账号重复。');seen.add(key);
  return {companyId:row.companyId,userId:row.userId,role:row.role};
 });
}
export function formatWpsMembers(input){return parseWpsMembers(input??[]).map(row=>`${row.companyId},${row.userId},${row.role}`).join('\n');}
