import test from 'node:test';
import assert from 'node:assert/strict';
import {lanAddresses} from '../server/lan-domain.js';
import {serviceAdapters,connectionPlan} from '../scripts/lan-access.mjs';
import {lanHttpPolicy} from '../server/lan-listeners.js';

test('management prefers physical LAN addresses, accepts numeric family and limits HTTPS-only candidates',async()=>{
  const interfaces={
    'vEthernet (WSL)':[{address:'172.19.0.1',family:'IPv4'}],
    '以太网':[{family:4,address:'10.3.4.5',cidr:'10.3.4.5/24'},{family:6,address:'::ffff:10.3.4.5'}],
    WiFi:[{family:'IPv4',address:'100.72.30.4'}],
    invalid:['127.0.0.1','0.0.0.0','224.0.0.1','255.255.255.255','169.254.0.2','::1','fe80::1'].map(address=>({address}))
  };
  const {adapters,httpsAdapters}=await serviceAdapters(interfaces,null);
  assert.deepEqual(adapters.map(o=>o.address),['10.3.4.5','172.19.0.1']);
  assert.deepEqual(httpsAdapters.map(o=>o.address),['10.3.4.5','100.72.30.4','172.19.0.1']);
  assert.deepEqual(lanAddresses('::ffff:10.3.4.5',interfaces),[adapters[0]]);
  const allow=lanHttpPolicy('10.3.4.5',interfaces);
  const query=remoteAddress=>allow({socket:{remoteAddress,localAddress:'10.3.4.5',localPort:80},headers:{host:'10.3.4.5'}});
  assert.equal(query('10.3.4.6'),true);
  assert.equal(query('10.3.5.6'),false);
  assert.throws(()=>lanHttpPolicy('100.72.30.4',interfaces));
});

test('Windows fallback filters unusable addresses and the kit follows the running listener',async()=>{
  const virtual={'VMware':[{address:'192.168.100.1',family:4}]};
  const fallback=async()=>[{address:'10.3.4.5',label:'以太网'},{address:'127.0.0.1',label:'loopback'}];
  const list=await serviceAdapters(virtual,fallback);
  assert.deepEqual(list.adapters.map(o=>o.address),['10.3.4.5','192.168.100.1']);
  const status={...list,settings:{host:'0.0.0.0',port:3210},state:'running',
    runtime:{listenHost:'::ffff:10.3.4.5',listenPort:3220,mcpCaFingerprint:'a'.repeat(64)}};
  assert.deepEqual(connectionPlan(status).options.map(o=>o.url),['https://10.3.4.5:3220']);
  status.runtime.listenHost='::ffff:127.0.0.1';
  assert.throws(()=>connectionPlan(status),/仅在本机/);
  assert.deepEqual(await serviceAdapters({},async()=>{throw Error('unavailable');}),{adapters:[],httpsAdapters:[]});
});
