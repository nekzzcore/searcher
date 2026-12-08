const {test}=require('node:test');const assert=require('node:assert/strict');
const {generate,demoProposal}=require('../engine/copilot');const context=require('../engine/proposal-context');const {budget,publicInfo}=require('../engine/model');
test('proposal price comes from this order budget and supports explicit edits, clearing and negotiable tasks',()=>{
 const order={title:'Бот для записи',tags:['bots'],amount:30000,currency:'RUB'};
 assert.match(demoProposal(order),/30.000 ₽/);assert.match(demoProposal(order,'12 000 ₽'),/12 000 ₽/);assert.doesNotMatch(demoProposal(order,'12 000 ₽'),/30.000/);
 assert.match(demoProposal(order,''),/Стоимость согласуем/);
 for(const amount of [null,undefined,0,NaN])assert.equal(context.budgetPrice({...order,amount}),'');
 const other={...order,amount:null};assert.doesNotMatch(demoProposal(other),/4 500|30.000/);assert.match(demoProposal(other,'Договорная'),/Стоимость согласуем/);
 assert.match(context.budgetPrice({...order,amount:250,currency:'USD'}),/250 \$/);
 assert.deepEqual(budget('Бюджет: 30 000 Р'),{amount:30000,currency:'RUB'});
 assert.equal(budget('30000 раз').amount,null);
});
test('demo proposals match the deliverable and never invent a stack or today deadline',()=>{
 const rows=[
  [{title:'Бот записи',tags:['bots','scripts']},/демо-бота на тестовом токене/],
  [{title:'Лендинг магазина',tags:['frontend','scripts']},/интерактивный макет или демо-вёрстку/],
  [{title:'Обработка таблицы',tags:['scripts']},/тестовый прогон на небольшой выборке данных/],
  [{title:'Мини-приложение',tags:['bots','tma']},/прототип мини-приложения/],
  [{title:'SEO-аудит сайта',tags:['frontend'],text:'Сайт работает на Python'},/прототип или пример результата/],
  [{title:'Дизайн сайта',tags:['frontend']},/прототип или пример результата/],
  [{title:'Консультация',tags:[]},/прототип или пример результата/]
 ];
 for(const [order,expected] of rows){const text=demoProposal(order);assert.match(text,expected);assert.match(text,new RegExp(order.title));assert.doesNotMatch(text,/Мой стек|Python|Aiogram|сегодня|за 1 час/);if(context.kind(order)!=='bots')assert.doesNotMatch(text,/токен/);}
});
test('optional model receives category/price context and incompatible neutral output falls back',async()=>{
 const previous=process.env.SEARCHER_AI_MODEL,fetch=global.fetch;
 try{process.env.SEARCHER_AI_MODEL='local';global.fetch=async(url,options)=>{
 const prompt=JSON.parse(options.body).prompt;assert.match(prompt,/Тип задачи: neutral/);assert.match(prompt,/17 000 ₽/);assert.match(prompt,/прототип или пример результата/);
 return {ok:true,json:async()=>({response:'Мой стек Python/Aiogram, сделаю бота на токене'})};};
 const text=await generate({title:'SEO-аудит',tags:['frontend'],text:'Проверить страницы',amount:20000,currency:'RUB'},'',{price:'17 000 ₽'});
 assert.match(text,/17 000 ₽/);assert.doesNotMatch(text,/Python|Aiogram|токен/);
 }finally{global.fetch=fetch;if(previous===undefined)delete process.env.SEARCHER_AI_MODEL;else process.env.SEARCHER_AI_MODEL=previous;}
});
test('city-only location never enables a map; only a published street address does',()=>{
 for(const client of [{},{city:'Москва'},{city:'Москва',address:'Москва'},{address:'Remote'}])assert.equal(context.hasExactAddress(client),false);
 const client=publicInfo('Адрес: Москва, ул. Тверская, дом 10\nНужен бот');assert.equal(context.hasExactAddress(client),true);
 assert.equal(context.hasExactAddress({address:'221B Baker Street, London'}),true);
});
test('standard proposal uses neutral greeting and sends the whole source text to optional model',async()=>{
 const old=process.env.SEARCHER_AI_MODEL,fetch=global.fetch;
 const order={title:'Обновить сайт',tags:['frontend'],description:'Полное ТЗ\n'+'Описание\n'.repeat(6000)+'ФИНАЛ СПЕЦИФИКАЦИИ',amount:null};
 try{
 delete process.env.SEARCHER_AI_MODEL;const local=await generate(order,'');assert.match(local,/^Здравствуйте! Ознакомился с вашей задачей «Обновить сайт»\. Готов обсудить детали и приступить к реализации\./);assert.doesNotMatch(local,/Мой стек|4500|4 500/);
 process.env.SEARCHER_AI_MODEL='local';global.fetch=async(url,options)=>{const prompt=JSON.parse(options.body).prompt;assert.ok(prompt.includes(order.description));return {ok:true,json:async()=>({response:'Мой стек: Python / Aiogram'})};};
 const guarded=await generate(order,'');assert.doesNotMatch(guarded,/Мой стек|Python|Aiogram/);assert.match(guarded,/^Здравствуйте!/);
 }finally{global.fetch=fetch;if(old===undefined)delete process.env.SEARCHER_AI_MODEL;else process.env.SEARCHER_AI_MODEL=old;}
});
