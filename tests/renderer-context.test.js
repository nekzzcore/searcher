const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const {normalizeOrder}=require('../engine/model');
function renderer(){
 const nodes=new Map();const get=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',value:'',hidden:false,classList:{toggle(){}},setAttribute(){},querySelector(){return get(id+'-p');}});return nodes.get(id);};
 const context={document:{getElementById:get},window:{searcher:{},SearcherMatching:require('../engine/matching'),SearcherFreshness:require('../engine/freshness'),SearcherOrderText:require('../engine/order-text'),SearcherProposal:require('../engine/proposal-context'),getSelection:()=>null},console,Intl,setTimeout,clearTimeout};
 vm.createContext(context);const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8').replace(/^void init\(\)\.catch.*$/m,'');vm.runInContext(source,context);
 return {context,get,run:code=>vm.runInContext(code,context)};
}
function order(id,extra={}){return normalizeOrder({title:'Бот записи',description:'Нужен бот для приёма заявок',createdAt:new Date().toISOString(),url:'https://t.me/renderer_test/'+id,source:'Test',sourceId:'test',...extra});}
test('rendered metric equals cards after negative/time/search/tab filtering with explicit base total',()=>{
 const {context,get,run}=renderer();context.rows=[order(1),order(2,{description:'Нужен бот без ИИ'}),order(3,{createdAt:new Date(Date.now()-49*3600000).toISOString()})];context.rows[0].starred=true;
 run("state.orders=rows;state.settings={categories:[],triggers:[],exclude:['без ии'],sources:[],minBudget:0,includeNegotiable:true};renderFeed()");
 assert.equal((get('orders').innerHTML.match(/<article /g)||[]).length,1);assert.match(get('metric-total').innerHTML,/^1 /);assert.equal(get('visible-count').textContent,'Показано 1 из 3 (остальные скрыты фильтрами)');assert.equal(get('all-count').textContent,1);
 run("query='нет совпадений';renderFeed()");assert.match(get('metric-total').innerHTML,/^0 /);assert.equal((get('orders').innerHTML.match(/<article /g)||[]).length,0);
 run("query='';tab='starred';renderFeed()");assert.match(get('metric-total').innerHTML,/^1 /);assert.equal(get('visible-count').textContent,'Показано 1 из 1 · за 48 ч');
});
test('selected order gets its own budget/edited price and city-only clients see Remote without map',()=>{
 const {context,get,run}=renderer();context.rows=[order(1,{description:'Нужен бот, бюджет 30 000 Р',client:{city:'Москва'}}),order(2)];
 run('state.orders=rows;selected=rows[0].id;renderDetail()');assert.match(get('demo-price').value,/30.000 ₽/);assert.equal(get('map-section').hidden,true);assert.equal(get('remote-badge').hidden,false);
 run("proposalPrices.set(selected,'20 000 ₽');selected=rows[1].id;renderDetail()");assert.equal(get('demo-price').value,'');
 run('selected=rows[0].id;renderDetail()');assert.equal(get('demo-price').value,'20 000 ₽');
 run("rows[0].client.address='Москва, ул. Тверская, дом 10';renderDetail()");assert.equal(get('map-section').hidden,false);assert.equal(get('remote-badge').hidden,true);
});
test('full specification sits immediately after dossier, before location and copilot; shared helper loads first',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');const client=html.indexOf('class="client-section"'),spec=html.indexOf('class="full-description"'),map=html.indexOf('id="map-section"'),copilot=html.indexOf('class="proposal-section"');
 assert.ok(client<spec&&spec<map&&map<copilot);assert.ok(html.indexOf('src="engine/proposal-context.js"')<html.indexOf('src="app.js"'));assert.doesNotMatch(html,/4 500|demo-price-settings/);
});
