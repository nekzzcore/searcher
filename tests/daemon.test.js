const {test}=require('node:test');const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {memoryTransport}=require('./helpers-memory-transport');
const {startService}=require('../service');const {DaemonClient,daemonState,socketPath}=require('../engine/daemon-client');const {SQLiteStore}=require('../engine/sqlite-store');const {normalizeOrder}=require('../engine/model');
class FakeEngine extends EventEmitter{
 constructor(store,dir,options){super();assert.equal(options.managedPolling,true);this.store=store;this.running=false;this.statuses={};this.polls=0;this.telegramDrain=Promise.resolve();}
 start(){this.running=true;this.emit('running',true);}
 stop(){this.running=false;this.emit('running',false);}
 restart(){this.stop();this.start();}
 async telegram(){}
 async forceFetch(){this.polls++;this.start();const added=this.store.add(normalizeOrder({description:'Нужен Python бот',url:'https://t.me/real_test/'+this.polls,createdAt:new Date().toISOString(),sourceId:'test',source:'Test'}));return {checked:1,added:Number(added),errors:0,skipped:0};}
 async suspendTelegram(){this.suspended=true;}
 resumeTelegram(){this.suspended=false;}
}
class FakeAuth extends EventEmitter{constructor(){super();this.state={state:'idle',revision:0};}start(){this.state={state:'code',revision:1};this.emit('state');return this.state;}submit(){this.state={state:'authorized',revision:2};this.emit('finished');return this.state;}cancel(){return this.state;}}
test('independent service persists orders, handles force/pause/auth, rejects second daemon and reports shutdown',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-daemon-'));let service,reader;const transport=memoryTransport();
 try{
 service=await startService({dir,EngineClass:FakeEngine,AuthClass:FakeAuth,transport});const client=new DaemonClient(dir,transport);reader=new SQLiteStore(dir);
 assert.equal(daemonState(reader.getMeta('daemon')).active,true);assert.equal(reader.getMeta('daemon').pollIntervalMs,60000);assert.equal(fs.statSync(socketPath(dir)).mode&0o777,0o600);
 await assert.rejects(()=>startService({dir,EngineClass:FakeEngine,AuthClass:FakeAuth,transport}),/уже запущен/);
 assert.equal((await client.request('forceFetch')).added,1);assert.equal(reader.data.orders.length,1);
 // Disconnecting a UI connection cannot stop collection.
 await client.request('ping');await service.tick();assert.equal(reader.data.orders.length,2);
 await client.request('run',false);await service.tick();assert.equal(reader.data.orders.length,2);
 const auth=await client.request('telegramStart',{apiId:'12345',apiHash:'a'.repeat(32),phone:'+79991234567'});assert.equal(auth.state,'code');assert.equal(service.engine.suspended,true);
 await client.request('telegramSubmit','12345');assert.equal(service.engine.suspended,false);
 await client.request('forceFetch');assert.equal(reader.data.orders.length,3);
 await assert.rejects(()=>client.request('unknown'),/Неизвестная/);
 await service.stop();service=null;assert.equal(daemonState(reader.getMeta('daemon')).active,false);assert.equal(reader.data.orders.length,3);
 await assert.rejects(()=>client.request('forceFetch'),/недоступен/);
 }finally{await service?.stop();reader?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('a stale heartbeat never claims the background radar is active',()=>{
 assert.equal(daemonState(null).active,false);assert.equal(daemonState({state:'ready',heartbeatAt:new Date(Date.now()-21000).toISOString()}).active,false);
 assert.equal(daemonState({state:'stopped',heartbeatAt:new Date().toISOString()}).active,false);
});

test('real Unix socket integration when permitted by the host',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-socket-'));let service;
 try{try{service=await startService({dir,EngineClass:FakeEngine,AuthClass:FakeAuth});}catch(error){if(error.code==='EPERM'||error.code==='EACCES'){t.skip('Host sandbox forbids Unix socket listen: '+error.code);return;}throw error;}
 const client=new DaemonClient(dir);assert.equal((await client.request('forceFetch')).added,1);
 }finally{await service?.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
