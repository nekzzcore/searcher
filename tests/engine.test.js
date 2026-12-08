const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {Store}=require('../engine/store');const {Engine}=require('../engine/engine');
const rss=require('../engine/rss');

test('engine accepts qualified events only while running and deduplicates',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-engine-'));const store=new Store(dir);store.data.settings.sources=[];
 const engine=new Engine(store,dir);let received=0;engine.on('order',()=>received++);
 try{
  const raw={createdAt:new Date().toISOString(),text:'Нужен бот Aiogram, 10 000 ₽',url:'https://example.com/telegram/1'};
  engine.ingest(raw);assert.equal(received,0);engine.start();engine.ingest(raw);engine.ingest(raw);
  assert.equal(received,1);engine.stop();engine.ingest({...raw,url:'https://example.com/telegram/2'});assert.equal(received,1);
 }finally{engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('RSS failures expose status and preserve cooldown across restarts',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-backoff-'));const store=new Store(dir);
 store.data.settings.sources=[{id:'feed',name:'Test',type:'rss',url:'https://example.com/rss',enabled:true}];
 const engine=new Engine(store,dir);const original=rss.loadFeed;
 rss.loadFeed=async()=>{const e=Error('HTTP 429');e.retryAfter=600;throw e;};
 try{
  engine.running=true;engine.generation=1;await engine.poll(1);
  assert.equal(engine.statuses.feed.state,'error');assert.match(engine.statuses.feed.message,/429/);
  assert.ok(engine.next.feed>Date.now()+590000);const next=engine.next.feed;
  engine.stop();engine.running=true;engine.generation++;await engine.poll(engine.generation);assert.equal(engine.next.feed,next);
 }finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('late RSS result after pause does not reach store',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-pause-'));const store=new Store(dir);
 store.data.settings.sources=[{id:'feed',name:'Test',type:'rss',enabled:true}];
 const engine=new Engine(store,dir);const original=rss.loadFeed;let release,entered;
 const waiting=new Promise(resolve=>entered=resolve);
 rss.loadFeed=()=>{entered();return new Promise(resolve=>release=resolve);};
 try{
  engine.running=true;engine.generation=1;const pending=engine.poll(1);await waiting;engine.stop();
  release([{text:'Python скрипт',url:'https://example.com/late'}]);await pending;assert.equal(store.data.orders.length,0);
 }finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});

test('daemon-managed engine uses one external scheduler and joins concurrent refreshes',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-managed-'));const {SQLiteStore}=require('../engine/sqlite-store');const store=new SQLiteStore(dir);
 store.setMeta('settings',{...store.data.settings,sources:[{id:'feed',name:'Feed',type:'rss',url:'https://example.com/rss',enabled:true}]});
 const engine=new Engine(store,dir,{managedPolling:true});const original=rss.loadFeed;let release,requests=0;
 rss.loadFeed=async()=>{requests++;return new Promise(resolve=>release=resolve);};
 try{
  engine.start();const a=engine.forceFetch(),b=engine.forceFetch();assert.equal(requests,1);
  release([{description:'Python скрипт',url:'https://example.com/new',createdAt:new Date().toISOString(),source:'Feed',sourceId:'feed'}]);
  assert.equal((await a).added,1);assert.equal((await b).added,1);assert.equal(engine.timer,null);assert.equal(store.data.orders.length,1);
 }finally{rss.loadFeed=original;engine.stop();await engine.telegramDrain;store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
