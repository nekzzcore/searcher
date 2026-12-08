const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const network=require('../engine/network');const {loadFeed,parseFeed,parseJSONFeed,parseTelegram}=require('../engine/rss');const {Store}=require('../engine/store');
test('native XML parser handles namespaces, CDATA, entities, Atom XHTML and malformed XML',()=>{
 const rows=parseFeed('<?xml version="1.0"?><feed xmlns="urn:atom"><entry><title>Python &amp; API</title><link href="https://example.test/job?x=1&amp;y=2"/><content type="xhtml"><div><p>Нужен бот</p></div></content><updated>2026-11-11T00:00:00Z</updated></entry></feed>',{id:'test',name:'Feed'});
 assert.equal(rows[0].url,'https://example.test/job?x=1&y=2');assert.match(rows[0].text,/Нужен бот/);
 for(const xml of ['<rss><channel></rss>','<rss bad=unquoted/>','<rss/><rss/>','<!DOCTYPE x><rss/>','<rss>'])assert.throws(()=>parseFeed(xml,{}));
});
test('JSON Feed carries original links and dates, rejects unrelated JSON',()=>{
 const [row]=parseJSONFeed(JSON.stringify({version:'https://jsonfeed.org/version/1.1',items:[{title:'Python',content_text:'Парсер',url:'https://example.test/1',date_published:'2026-11-11T00:00:00Z'}]}),{id:'json',name:'Public JSON'});
 assert.match(row.text,/Парсер/);assert.equal(row.url,'https://example.test/1');assert.equal(row.createdAt,'2026-11-11T00:00:00Z');assert.throws(()=>parseJSONFeed('{"items":[]}',{}));
});
test('public Telegram parsing retains source message, timestamp and published contact URL',()=>{
 const html='<div class="tgme_channel_info"></div><div data-post="test_channel/123"><div class="tgme_widget_message_text js-message_text" dir="auto">Нужен бот Python<br>Контакт: <a href="https://t.me/test_client">менеджер</a></div><a class="tgme_widget_message_date"><time datetime="2026-11-11T00:00:00Z"></time></a></div>';
 const [row]=parseTelegram(html,{id:'public',name:'Public'});assert.equal(row.url,'https://t.me/test_channel/123');assert.equal(row.description,'Нужен бот Python\nКонтакт: менеджер (https://t.me/test_client)');assert.deepEqual(row.client.links,['https://t.me/test_client']);assert.equal(row.createdAt,'2026-11-11T00:00:00Z');assert.throws(()=>parseTelegram('<html>Login required</html>',{}));
});
test('failed primary feed falls back to public original Telegram posts, never to fixtures',async()=>{
 const original=network.request;const calls=[];
 network.request=async url=>{calls.push(url);if(url.includes('primary.test'))throw Error('DNS ENOTFOUND');return '<div class="tgme_channel_info"></div><div data-post="jobs_test/9"><div class="tgme_widget_message_text js-message_text">Python скрипт</div><time datetime="'+new Date().toISOString()+'"></time></div>';};
 try{const rows=await loadFeed({id:'fallback',name:'Test',url:'https://primary.test/rss',fallbacks:[{url:'https://secondary.test/s/jobs',format:'telegram-web'}]});assert.equal(calls.length,2);assert.equal(rows[0].url,'https://t.me/jobs_test/9');assert.equal(rows.fetchedVia,'https://secondary.test/s/jobs');}finally{network.request=original;}
});
test('legacy synthetic orders are removed while real orders and favorites remain',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-clean-'));
 try{const store=new Store(dir);store.data.orders=[{id:'fake',demo:true},{id:'real',createdAt:new Date().toISOString(),url:'https://t.me/jobs/1',starred:true}];store.data.history=[{id:'fake'},{id:'real'}];store.data.settings.demo=true;store.save();const clean=new Store(dir);assert.deepEqual(clean.data.orders.map(o=>o.id),['real']);assert.equal(clean.data.orders[0].starred,true);assert.equal(clean.data.settings.demo,undefined);assert.deepEqual(clean.data.history,[{id:'real'}]);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('RSS parsing works with unavailable Python executable',()=>{
 const old=process.env.SEARCHER_PYTHON;process.env.SEARCHER_PYTHON='/nonexistent/python';
 try{assert.equal(parseFeed('<rss><channel><item><title>Python скрипт</title><link>https://example.test/1</link></item></channel></rss>',{id:'native',name:'Native'}).length,1);}finally{if(old===undefined)delete process.env.SEARCHER_PYTHON;else process.env.SEARCHER_PYTHON=old;}
});
