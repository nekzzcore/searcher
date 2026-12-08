const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const freshness=require('../engine/freshness');const {Store}=require('../engine/store');const {Engine}=require('../engine/engine');const rss=require('../engine/rss');const network=require('../engine/network');
test('48 hour window is strict, based on publication date, and rejects missing/future dates',()=>{
 const now=Date.UTC(2026,10,11,14,0);assert.equal(freshness.isFresh(new Date(now-48*3600000).toISOString(),now),true);
 for(const value of [now-48*3600000-1,now+1,null,undefined,'invalid'])assert.equal(freshness.isFresh(value,now),false,String(value));
 assert.equal(freshness.isFresh({createdAt:new Date(now-601*86400000).toISOString(),receivedAt:new Date(now).toISOString()},now),false);
});
test('source health requires fresh published messages and a recent verified response / heartbeat',()=>{
 const now=Date.now();const base={state:'online',at:new Date(now).toISOString(),lastPublicationAt:new Date(now-60000).toISOString(),transport:'public'};
 assert.equal(freshness.isSourceLive(base,now),true);
 assert.equal(freshness.isSourceLive({...base,lastPublicationAt:new Date(now-600*86400000).toISOString()},now),false);
 assert.equal(freshness.isSourceLive({...base,at:new Date(now-300001).toISOString()},now),false);
 assert.equal(freshness.isSourceLive({...base,transport:'telethon',connected:true},now),true);
 assert.equal(freshness.isSourceLive({...base,transport:'telethon',connected:false},now),false);
 assert.equal(freshness.isSourceLive({...base,transport:'telethon',connected:true,at:new Date(now-45001).toISOString()},now),false);
});
test('old database rows are purged, settings and eligible rows survive, invalid rows cannot be reinserted',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-48h-'));try{
  const store=new Store(dir),now=Date.now();store.data.settings.portfolio='keep';
  store.data.orders=[{id:'old',createdAt:new Date(now-600*86400000).toISOString()},{id:'recent',createdAt:new Date(now-10000).toISOString(),text:'Python'},{id:'unknown',text:'Python'}];store.save();
  const clean=new Store(dir);assert.deepEqual(clean.data.orders.map(o=>o.id),['recent']);assert.equal(clean.data.settings.portfolio,'keep');
  assert.equal(clean.add({id:'late',createdAt:new Date(now-49*3600000).toISOString()}),false);
  assert.equal(clean.add({id:'undated',receivedAt:new Date(now).toISOString()}),false);
  assert.deepEqual(clean.pruneExpired(now+49*3600000),['recent']);assert.equal(clean.data.orders.length,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a stale primary feed tries fallback and returns only recent original messages',async()=>{
 const original=network.request;const seen=[];const now=Date.now();
 network.request=async url=>{seen.push(url);if(url.includes('old-feed.test'))return '<rss><channel><item><title>Python old</title><link>https://example.test/old</link><pubDate>'+new Date(now-600*86400000).toISOString()+'</pubDate></item></channel></rss>';
  return JSON.stringify({version:'https://jsonfeed.org/version/1.1',items:[{title:'Python new',content_text:'Python скрипт',url:'https://example.test/new',date_published:new Date(now-30000).toISOString()},{title:'Undated',content_text:'Python',url:'https://example.test/undated'}]});};
 try{const orders=await rss.loadFeed({id:'feed',name:'Fresh',url:'https://old-feed.test/rss',fallbacks:[{url:'https://fresh-feed.test/json',format:'jsonfeed'}]});assert.equal(seen.length,2);assert.equal(orders.length,1);assert.equal(orders[0].url,'https://example.test/new');assert.equal(orders.ignoredCount,1);}finally{network.request=original;}
});
test('successful but empty/stale source does not count as online and new arrivals are saved',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-live-'));const store=new Store(dir);store.data.settings.sources=[{id:'test',type:'rss',enabled:true,name:'Test'}];const engine=new Engine(store,dir);const original=rss.loadFeed;
 try{rss.loadFeed=async()=>[{text:'Python старый заказ',createdAt:new Date(Date.now()-601*86400000).toISOString(),url:'https://example.test/old'}];const first=await engine.forceFetch();assert.equal(first.added,0);assert.equal(engine.statuses.test.state,'idle');
  rss.loadFeed=async()=>[{text:'Нужен Python скрипт сейчас',createdAt:new Date().toISOString(),url:'https://example.test/live'}];engine.lastChecked.test=0;await engine.forceFetch();assert.equal(store.data.orders.length,1);assert.equal(freshness.isSourceLive(engine.statuses.test),true);
 }finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('feed timestamps are understandable without labeling old dates as received just now',()=>{
 const now=new Date(2026,10,11,15,30).getTime();assert.equal(freshness.displayTime(now-15*60000,now),'⚡️ 15 мин назад');assert.match(freshness.displayTime(new Date(2026,10,11,13,20),now),/^Сегодня в /);assert.match(freshness.displayTime(new Date(2026,10,10,18,0),now),/^Вчера в /);
});
