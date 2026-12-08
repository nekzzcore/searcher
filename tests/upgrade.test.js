const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {EventEmitter}=require('node:events');const {PassThrough}=require('node:stream');
const {Store,defaults}=require('../engine/store');const {Credentials,normalizeCredentials}=require('../engine/credentials');
const {TelegramAuth}=require('../engine/telegram-auth');const {Engine}=require('../engine/engine');const rss=require('../engine/rss');
const tick=()=>new Promise(r=>setImmediate(r));
function sandbox(){return fs.mkdtempSync(path.join(os.tmpdir(),'searcher-upgrade-'));}
const sample={apiId:'12345678',apiHash:'a'.repeat(32),phone:'+15555550123'};
test('v1 migration activates public feeds, retires closed Habr, preserves orders and future toggles',()=>{
 const dir=sandbox();try{
  const old=defaults();old.version=1;delete old.rssBootstrapDone;old.settings.sources=old.settings.sources.filter(s=>s.id!=='freelancehunt-rss');old.settings.sources.forEach(s=>s.enabled=false);old.orders=[{id:'preserved',createdAt:new Date().toISOString(),starred:true}];
  fs.writeFileSync(path.join(dir,'searcher.json'),JSON.stringify(old));const upgraded=new Store(dir);
  assert.equal(upgraded.data.orders[0].id,'preserved');assert.equal(upgraded.data.version,6);
  assert.equal(upgraded.data.settings.sources.find(s=>s.id==='habr').retired,true);
  assert.equal(upgraded.data.settings.sources.find(s=>s.id==='habr').enabled,false);
  assert.equal(upgraded.data.settings.sources.find(s=>s.id==='freelancehunt-rss').enabled,true);
  assert.equal(upgraded.data.settings.sources.find(s=>s.id==='fl').enabled,true);
  upgraded.data.settings.sources.find(s=>s.id==='fl').enabled=false;upgraded.save();
  assert.equal(new Store(dir).data.settings.sources.find(s=>s.id==='fl').enabled,false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('credential validation and local storage never return hash in UI metadata',()=>{
 const dir=sandbox();try{
  assert.deepEqual(normalizeCredentials({...sample,phone:'+1 (555) 555-0123'}),sample);
  assert.throws(()=>normalizeCredentials({...sample,apiHash:'wrong'}));
  assert.throws(()=>normalizeCredentials({...sample,phone:'123'}));
  assert.deepEqual(normalizeCredentials({...sample,apiHash:''},sample),sample);
  const c=new Credentials(dir);c.save(sample);assert.equal(c.read().apiHash,sample.apiHash);
  assert.equal(c.info().apiHash,undefined);assert.equal(fs.statSync(c.file).mode&0o777,0o600);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('GUI Telegram protocol supports code, 2FA, completion and stores no code/password',async()=>{
 const dir=sandbox();let auth;
 try{
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.kill=()=>child.emit('close',0);
  const credentials=new Credentials(dir);auth=new TelegramAuth(dir,credentials,()=>child);
  auth.start(sample);assert.equal(auth.state.state,'connecting');
  child.stdout.write(JSON.stringify({type:'auth',state:'code',message:'Enter code'})+'\n');await tick();assert.equal(auth.state.state,'code');
  auth.submit('12345');assert.equal(auth.state.state,'connecting');
  child.stdout.write(JSON.stringify({type:'auth',state:'password',message:'2FA'})+'\n');await tick();auth.submit('test-only-password');
  child.stdout.write(JSON.stringify({type:'auth',state:'authorized',message:'Ready'})+'\n');await tick();assert.equal(auth.state.state,'authorized');
  const stored=fs.readFileSync(credentials.file,'utf8');assert.ok(!stored.includes('test-only-password'));assert.deepEqual(JSON.parse(stored),sample);
  child.emit('close',0);assert.equal(auth.child,null);
 }finally{auth?.cancel();fs.rmSync(dir,{recursive:true,force:true});}
});
test('force fetch bypasses ordinary interval but respects server cooldown and deduplicates',async()=>{
 const dir=sandbox();const store=new Store(dir);store.data.settings.sources=[{id:'feed',name:'Feed',type:'rss',enabled:true}];
 const engine=new Engine(store,dir);const original=rss.loadFeed;let calls=0;
 rss.loadFeed=async()=>{calls++;return [{createdAt:new Date().toISOString(),text:'Нужен бот Python',url:'https://example.com/job/1',sourceId:'feed'}];};
 try{
  engine.running=true;engine.generation=1;engine.next.feed=Date.now()+200000;
  const first=await engine.forceFetch();assert.equal(first.checked,1);assert.equal(first.added,1);
  const immediate=await engine.forceFetch();assert.equal(immediate.skipped,1);assert.equal(calls,1);
  engine.lastChecked.feed=0;engine.lastRequest=0;
  const again=await engine.forceFetch();assert.equal(again.added,0);assert.equal(calls,2);
  engine.lastChecked.feed=0;engine.blockedUntil.feed=Date.now()+600000;
  await engine.forceFetch();assert.equal(calls,2);
 }finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('force fetch from pause bypasses cached polling schedule',async()=>{
 const dir=sandbox();const store=new Store(dir);store.data.settings.sources=[{id:'feed',name:'Feed',type:'rss',enabled:true}];
 const engine=new Engine(store,dir);const original=rss.loadFeed;rss.loadFeed=async()=>[];
 try{engine.next.feed=Date.now()+200000;const result=await engine.forceFetch();assert.equal(result.checked,1);assert.equal(engine.running,true);}
 finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('parallel force clicks share one in-flight pass',async()=>{
 const dir=sandbox();const store=new Store(dir);store.data.settings.sources=[{id:'feed',name:'Feed',type:'rss',enabled:true}];
 const engine=new Engine(store,dir);const original=rss.loadFeed;let release,calls=0;
 rss.loadFeed=()=>{calls++;return new Promise(r=>release=r);};
 try{
  const a=engine.forceFetch();const b=engine.forceFetch();while(!release)await tick();release([]);
  const [first,second]=await Promise.all([a,b]);assert.deepEqual(first,second);assert.equal(calls,1);
 }finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
