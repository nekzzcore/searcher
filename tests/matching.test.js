const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');const path=require('node:path');const os=require('node:os');
const matching=require('../engine/matching');const {filterOrders,normalizeOrder:normalizeRaw}=require('../engine/model');const {demoProposal,generate}=require('../engine/copilot');const {Store}=require('../engine/store');const {Engine}=require('../engine/engine');const rss=require('../engine/rss');
function normalizeOrder(raw){return normalizeRaw({createdAt:new Date().toISOString(),...raw});}
test('all default negative words hide tasks, case and whitespace are normalized; C++ stays literal',()=>{
 for(const word of ['БЕЗ\nИИ','Без нейросетей','n8n','1C','1с','C++','BITRIX','Laravel']){
  const order={title:'Нужен Python скрипт',text:'Условия: '+word};assert.equal(matching.excluded(order,matching.DEFAULT_NEGATIVES),true,word);
  assert.equal(filterOrders([{...order,tags:['scripts'],amount:null}],{exclude:[...matching.DEFAULT_NEGATIVES]}).length,0);
 }
 assert.equal(matching.excluded({text:'Python, CSS и JavaScript'},matching.DEFAULT_NEGATIVES),false);
});
test('Codex match marks supported stack, flags unclear/incompatible requirements, and filter works',()=>{
 for(const stack of ['Aiogram','Telebot','Python','HTML CSS JS','React','Python парсер'])assert.equal(matching.matchIndex({text:'Разработать приложение для клиента на '+stack}).score,100,stack);
 for(const text of ['Нужен сайт. Требуется уточнить ТЗ','Нужен Python бот без ИИ','Разработка API без описания','Нужен бот на C++ для сервиса'])assert.equal(matching.matchIndex({text}).perfect,false,text);
 const rows=['Нужен Python скрипт для обработки файлов','Нужен сайт. Требуется уточнить ТЗ'].map((text,i)=>normalizeOrder({text,url:'https://example.test/'+i}));
 assert.equal(filterOrders(rows,{perfectOnly:true}).length,1);
});
test('browser and Node use the same matching implementation',()=>{
 const context={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../engine/matching.js'),'utf8'),context);
 const order={text:'Нужен Telegram бот на Aiogram для приёма заявок'};assert.equal(context.SearcherMatching.matchIndex(order).score,matching.matchIndex(order).score);
 assert.equal(context.SearcherMatching.excluded({text:'Python БЕЗ ИИ'},['без ии']),true);
});
test('demo strategy uses explicit price and owner contact, bypasses model and never sends messages',async()=>{
 const order={tags:['bots'],title:'Бот записи',text:'Aiogram'};
 const implicit=demoProposal(order);
 assert.match(implicit,/демо-бота на тестовом токене/);assert.match(implicit,/Стоимость согласуем/);assert.match(implicit,/@sayonaraa76/);
 assert.doesNotMatch(implicit,/4 500|сегодня/);
 const explicit=await generate(order,'',{strategy:'demo',price:'8 000 ₽',username:'sayonaraa76'});
 assert.match(explicit,/8 000 ₽/);assert.match(explicit,/@sayonaraa76/);
 const script=demoProposal({tags:['scripts'],title:'Обработка данных'},'9 000 ₽');
 assert.match(script,/тестовый прогон на небольшой выборке/);assert.doesNotMatch(script,/токен/);

});
test('v3 settings migrate once without losing real orders, custom negatives or future removal',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-match-'));
 try{const store=new Store(dir);store.data.version=3;store.data.settings.exclude=['резюме'];store.data.orders=[{id:'keep',createdAt:new Date().toISOString(),text:'real',starred:true}];store.save();
  const migrated=new Store(dir);assert.equal(migrated.data.version,6);assert.equal(migrated.data.orders[0].starred,true);assert.ok(migrated.data.settings.exclude.includes('резюме'));
  for(const word of matching.DEFAULT_NEGATIVES)assert.ok(migrated.data.settings.exclude.includes(word));
  const active=migrated.data.settings.sources.filter(s=>s.enabled&&s.type!=='manual');assert.equal(active.length,10);
  for(const source of active.filter(s=>s.type==='telegram'))assert.equal(source.fallbacks.length,2);
  migrated.data.settings.exclude=[];migrated.data.settings.perfectOnly=true;migrated.save();assert.deepEqual(new Store(dir).data.settings.exclude,[]);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Telegram connector can go online through verified public fallback without session',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-tg-fallback-'));const store=new Store(dir);
 store.data.settings.sources=[{id:'tg:test',type:'telegram',channel:'test_channel',name:'Test channel',enabled:true,fallbacks:[{url:'https://example.test/rss',format:'rss'},{url:'https://t.me/s/test_channel',format:'telegram-web'}]}];
 const engine=new Engine(store,dir);const original=rss.loadFeed;
 rss.loadFeed=async source=>{assert.equal(source.url,'https://example.test/rss');const rows=[{createdAt:new Date().toISOString(),text:'Нужен бот Python для приёма заявок',url:'https://t.me/test_channel/1',sourceId:source.id,source:source.name}];Object.defineProperty(rows,'fetchedVia',{value:'https://t.me/s/test_channel'});return rows;};
 try{const summary=await engine.forceFetch();assert.equal(summary.added,1);assert.equal(engine.statuses['tg:test'].state,'online');assert.equal(engine.statuses['tg:test'].transport,'public');assert.equal(engine.nativeOnline.size,0);}finally{rss.loadFeed=original;engine.stop();fs.rmSync(dir,{recursive:true,force:true});}
});
test('parallel connectors share one public endpoint request while keeping source identities',async()=>{
 const network=require('../engine/network');const original=network.request;let calls=0;
 network.request=async()=>{calls++;await new Promise(r=>setImmediate(r));return '<rss><channel><item><title>Нужен Python скрипт для клиента</title><link>https://example.test/job/100</link><pubDate>'+new Date().toISOString()+'</pubDate></item></channel></rss>';};
 try{const [a,b]=await Promise.all([rss.loadFeed({id:'one',name:'One',url:'https://coalesce.test/rss'}),rss.loadFeed({id:'two',name:'Two',url:'https://coalesce.test/rss'})]);assert.equal(calls,1);assert.equal(a[0].sourceId,'one');assert.equal(b[0].sourceId,'two');}finally{network.request=original;}
});
