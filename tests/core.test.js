const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {classify,budget,normalizeOrder:normalizeRaw,filterOrders,proposal,safeUrl}=require('../engine/model');
function normalizeOrder(raw){return normalizeRaw({createdAt:new Date().toISOString(),...raw});}
const {Store}=require('../engine/store');
const {publicAddress}=require('../engine/network');
const {parseFeed}=require('../engine/rss');

test('Codex tagging covers five categories and excludes unrelated jobs',()=>{
  assert.deepEqual(classify('Требуется бухгалтер'),[]);
  assert.ok(classify('Нужен бот на Aiogram').includes('bots'));
  assert.ok(classify('Адаптивная вёрстка лендинга React').includes('frontend'));
  assert.ok(classify('Python парсинг Excel API').includes('scripts'));
  assert.ok(classify('Telegram Mini App').includes('tma'));
  assert.ok(classify('Исправить ошибку в коде').includes('bugs'));
});
test('budgets preserve currency and thousand suffix',()=>{
  assert.deepEqual(budget('Бюджет 10 000 ₽'),{amount:10000,currency:'RUB'});
  assert.deepEqual(budget('20к руб.'),{amount:20000,currency:'RUB'});
  assert.deepEqual(budget('500 USD'),{amount:500,currency:'USD'});
  assert.equal(budget('Обсудим').amount,null);
});
test('no unsafe links, invented direct contact, or unqualified orders',()=>{
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('https://user:secret@example.com/'), '');
  assert.equal(normalizeOrder({text:'Нужен дизайнер',url:'https://example.com/1'}),null);
  const o=normalizeOrder({text:'Нужен бот на Python. Заказчик @sample_client',url:'https://t.me/sample/12',sourceId:'tg:sample'});
  assert.equal(o.contact,'https://t.me/sample_client');
  const channelOrder=normalizeOrder({text:'Нужен бот на Python',url:'https://t.me/sample/13',sourceId:'tg:sample'});
  assert.equal(channelOrder.contact,'');
  assert.equal(normalizeOrder({text:'Python',url:'https://t.me/sample/13'}).id,channelOrder.id);
});
test('budget filtering never treats foreign currency as RUB',()=>{
  const make=(text)=>normalizeOrder({text:'Python '+text,url:'https://example.com/'+encodeURIComponent(text)});
  const orders=[make('500 USD'),make('10000 ₽'),make('Договорная')];
  assert.equal(filterOrders(orders,{minBudget:5000,includeNegotiable:false}).length,1);
  assert.equal(filterOrders(orders,{minBudget:5000,includeNegotiable:true}).length,2);
  assert.equal(filterOrders(orders,{exclude:['python']}).length,0);
});
test('JSON store persists orders, favorites, history and deduplicates',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-test-'));
  try{
    const store=new Store(dir);const order=normalizeOrder({text:'Python скрипт',url:'https://example.com/1'});
    assert.equal(store.add(order),true);assert.equal(store.add(order),false);
    store.update(order.id,{starred:true,status:'working'});store.record('update',order.id);
    const reopened=new Store(dir);
    assert.equal(reopened.data.orders[0].starred,true);assert.equal(reopened.data.history.length,1);
    fs.writeFileSync(path.join(dir,'searcher.json'),'{broken');
    assert.throws(()=>new Store(dir));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('network rejects common private and mapped addresses',()=>{
  for(const address of ['127.0.0.1','10.0.0.1','172.16.0.1','192.168.1.2','169.254.169.254','::1','::ffff:127.0.0.1','fe80::1'])assert.equal(publicAddress(address),false,address);
  assert.equal(publicAddress('8.8.8.8'),true);
});
test('RSS and Atom parsing handle HTML, namespaced dates and alternate links',async()=>{
  const rss=await parseFeed('<rss version="2.0"><channel><item><title>Python &amp; API</title><link>https://example.com/1</link><description><![CDATA[<b>Парсер</b> 12 000 ₽]]></description><pubDate>Wed, 11 Nov 2026 10:00:00 GMT</pubDate></item></channel></rss>',{name:'Feed',id:'feed'});
  assert.equal(rss[0].title,'Python & API');assert.match(rss[0].text,/Парсер 12 000/);
  const atom=await parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>React</title><link rel="self" href="https://example.com/feed/1"/><link rel="alternate" href="https://example.com/job/1"/><summary>Landing</summary></entry></feed>',{name:'Atom',id:'atom'});
  assert.equal(atom[0].url,'https://example.com/job/1');
  assert.throws(()=>parseFeed('<html>not feed</html>',{}));
  assert.throws(()=>parseFeed('<!DOCTYPE foo [<!ENTITY x "bad">]><rss/>',{}));
});
test('proposal has no invented deadline or completed experience',()=>{
  const o=normalizeOrder({text:'Нужен бот Aiogram',url:'https://example.com/1'});
  const text=proposal(o,'https://portfolio.example');
  assert.match(text,/Aiogram/);assert.match(text,/portfolio.example/);assert.doesNotMatch(text,/выполню сегодня|за 1 час/i);
});
