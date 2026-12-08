const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {parseFeed,parseJSONFeed,parseTelegram}=require('../engine/feed-parser');const {normalizeOrder:normalizeRaw}=require('../engine/model');const {Store}=require('../engine/store');const {Engine}=require('../engine/engine');
function normalizeOrder(raw){return normalizeRaw({createdAt:new Date().toISOString(),...raw});}
const source={id:'full',name:'Source'};
test('RSS uses complete encoded content instead of earlier truncated summary, without title duplication',()=>{
 const original='Нужен Python бот\n\n  Бюджет: 4 500 ₽\nСрок: завтра\nКонтакт: @client_user\n'+('  Детали ТЗ\n'.repeat(5000));
 const xml='<rss xmlns:content="urn:content"><channel><item><title>Нужен Python бот</title><description>Нужен Python бот...</description><content:encoded><![CDATA['+original+']]></content:encoded><link>https://example.test/full/1</link></item></channel></rss>';
 const raw=parseFeed(xml,source)[0];const order=normalizeOrder(raw);
 assert.equal(raw.description,original);assert.equal(order.description,original);assert.equal(order.text,original);assert.ok(order.description.length>30000);
});
test('JSON content_text is never treated as HTML or whitespace-normalized',()=>{
 const original='Нужен Python\n\n    if a < b:\n\tprint("<div>...</div>")\nБюджет: 10 000 ₽\nКонтакты: @user_test\n';
 const [raw]=parseJSONFeed(JSON.stringify({version:'https://jsonfeed.org/version/1.1',items:[{title:'Заголовок',content_text:original,summary:'Кратко...',url:'https://example.test/json/full'}]}),source);
 assert.equal(raw.description,original);assert.equal(normalizeOrder(raw).description,original);
});
test('Telegram web extraction keeps everything after nested closing div and preserves blank lines and indentation',()=>{
 const html='<div class="tgme_channel_info"></div><div data-post="jobs_channel/999"><div class="tgme_widget_message_text js-message_text">Нужен Python бот<br><br>    Код: &lt;div&gt;<div><b>Бюджет:</b> 9 000 ₽</div>Срок: завтра<br>Контакт: <a href="https://t.me/client_test">@client_test</a><br>Последняя строка... &hellip;</div><time datetime="2026-11-11T10:00:00Z"></time></div>';
 const expected='Нужен Python бот\n\n    Код: <div>\nБюджет: 9 000 ₽\nСрок: завтра\nКонтакт: @client_test\nПоследняя строка... …';
 const raw=parseTelegram(html,source)[0];const order=normalizeOrder(raw);assert.equal(raw.description,expected);assert.equal(order.description,expected);assert.equal(order.contact,'https://t.me/client_test');
});
test('stored text upgrades to original Telegram message, preserving favorites and notifying renderer',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-fulltext-'));const store=new Store(dir);const engine=new Engine(store,dir);engine.running=true;let updates=0;engine.on('orderUpdated',()=>updates++);
 try{
  const url='https://t.me/jobs_channel/999';const short=normalizeOrder({text:'Нужен Python бот...',url});store.add(short);store.update(short.id,{starred:true,status:'working'});
  const original='Нужен Python бот\n\nБюджет: 4 500 ₽\nСрок: сегодня\nКонтакт: @client_test\n';
  assert.equal(engine.ingest({createdAt:new Date().toISOString(),description:original,text:'Старый обрезанный вариант...',url,contentSource:'telegram-native'}),false);
  const saved=new Store(dir).data.orders[0];assert.equal(saved.description,original);assert.equal(saved.starred,true);assert.equal(saved.status,'working');assert.equal(updates,1);
  engine.ingest({createdAt:new Date().toISOString(),text:'Нужен Python бот. Это другая краткая версия...',url,contentSource:'feed'});assert.equal(store.data.orders[0].description,original);
 }finally{engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('FL and Freelancehunt expanded full-text fields replace teasers regardless of XML order',()=>{
 const complete='Нужен Python парсер\n'+('  Обработка данных\n'.repeat(12000))+'Финальная строка и контакты https://example.test/contact';
 for(const [name,url] of [['FL.ru','https://www.fl.ru/projects/123/task.html'],['Freelancehunt','https://freelancehunt.com/project/task/123.html']]){
 const xml='<rss xmlns:content="urn:content" xmlns:yandex="urn:yandex"><channel><item><title>Python</title><content:encoded>Тизер...</content:encoded><description>Тизер…</description><yandex:full-text><![CDATA['+complete+']]></yandex:full-text><link>'+url+'</link></item></channel></rss>';
 const row=parseFeed(xml,{id:name,name})[0];assert.equal(row.description,complete);assert.equal(row.sourceTruncated,false);assert.equal(row.description.endsWith('contact'),true);
 }
 const teaser='Нужен бот...';const [short]=parseFeed('<rss><channel><item><description>'+teaser+'</description></item></channel></rss>',source);assert.equal(short.description,teaser);assert.equal(short.sourceTruncated,true);
});
test('JSON expanded content survives short content_text and an upstream ellipsis is never fabricated or removed',()=>{
 const complete='Нужен бот\nПолный результат\nПоследняя строка';
 const [row]=parseJSONFeed(JSON.stringify({version:'https://jsonfeed.org/version/1.1',items:[{content_text:'Нужен бот...',full_text:complete,url:'https://example.test/full'}]}),source);assert.equal(row.description,complete);
 const upstream='Нужен Python скрипт\n'+'Подробности\n'.repeat(3000)+'…';
 const [long]=parseJSONFeed(JSON.stringify({version:'https://jsonfeed.org/version/1',items:[{content_text:upstream,summary:'Кратко',url:'https://example.test/long'}]}),source);assert.equal(long.description,upstream);assert.equal(long.sourceTruncated,true);
});
test('public Telegram hidden hyperlink target is included in Reader/clipboard text as well as metadata',()=>{
 const html='<div class="tgme_channel_info"></div><div data-post="jobs_channel/1000"><div class="tgme_widget_message_text">Нужен Python бот<br>ТЗ: <a href="https://example.test/full-spec">документация</a><br>Срок: завтра</div><time datetime="2026-11-11T10:00:00Z"></time></div>';
 const [row]=parseTelegram(html,source);assert.equal(row.description,'Нужен Python бот\nТЗ: документация (https://example.test/full-spec)\nСрок: завтра');assert.deepEqual(row.client.links,['https://example.test/full-spec']);
});
test('a long expanded field ending in author ellipsis never loses text to a short complete field',()=>{
 const original='Нужен Python бот\n'+'Полные требования\n'.repeat(1000)+'Продолжим обсуждение...';
 const xml='<rss xmlns:content="urn:content"><channel><item><content:encoded>Короткая аннотация</content:encoded><full-text><![CDATA['+original+']]></full-text><description>Кратко</description></item></channel></rss>';
 assert.equal(parseFeed(xml,source)[0].description,original);
});
