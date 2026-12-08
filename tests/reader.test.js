const {test}=require('node:test');const assert=require('node:assert/strict');
const {createReader}=require('../reader');const {normalizeOrder}=require('../engine/model');
function harness(){
 const classes=new Set(),elements={};
 for(const id of ['reader-dialog','reader-title','reader-source','reader-text','reader-status','reader-body','reader-close','reader-copy','reader-original','reader-source-warning']){
  const listeners=new Map();elements[id]={textContent:'',scrollTop:99,open:false,focused:false,addEventListener:(name,fn)=>listeners.set(name,fn),emit:(name,event={})=>listeners.get(name)?.(event),focus(){this.focused=true;},showModal(){this.open=true;},close(){this.open=false;this.emit('close');}};
 }
 const copied=[],messages=[],opened=[];const document={getElementById:id=>elements[id],body:{classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)}}};
 const reader=createReader({document,copy:async text=>copied.push(text),notify:message=>messages.push(message),openSource:async url=>opened.push(url)});
 return {reader,elements,copied,messages,classes,opened};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('reader pins full plain text of clicked order and copies beyond 20k without preview truncation',async()=>{
 const {reader,elements,copied,messages}=harness();
 const original='ТЗ на Python\n<script>not HTML</script>\n'+'Подробности и код\n'.repeat(6000);
 const order={title:'Длинное ТЗ',source:'Публичный канал',description:original,text:'Укороченная версия...'};reader.open(order);
 assert.equal(elements['reader-dialog'].open,true);assert.equal(elements['reader-text'].textContent,original);assert.equal(elements['reader-title'].textContent,'Публичный канал');assert.match(elements['reader-source'].textContent,/Договорная цена/);
 order.description='Другой текст после обновления ленты';
 elements['reader-copy'].emit('click');await tick();
 assert.equal(copied[0],original);assert.equal(messages[0],'Текст ТЗ скопирован!');assert.equal(elements['reader-status'].textContent,'Текст ТЗ скопирован!');
 const rightPanel={text:'Полный текст выбранного справа заказа'};await reader.copyOrder(rightPanel);assert.equal(copied[1],rightPanel.text);
});
test('Escape and close button release page scrolling, while reopening resets reader scroll and content',()=>{
 const {reader,elements,classes}=harness();reader.open({text:'Первый заказ'});
 assert.equal(classes.has('reader-open'),true);assert.equal(elements['reader-body'].focused,true);assert.equal(elements['reader-body'].scrollTop,0);
 let prevented=false;elements['reader-dialog'].emit('cancel',{preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.equal(elements['reader-dialog'].open,false);assert.equal(classes.has('reader-open'),false);
 assert.equal(elements['reader-text'].textContent,'');
 elements['reader-body'].scrollTop=500;reader.open({text:'Второй заказ',title:'Другое ТЗ'});
 assert.equal(elements['reader-body'].scrollTop,0);assert.equal(elements['reader-text'].textContent,'Второй заказ');elements['reader-close'].emit('click');assert.equal(elements['reader-dialog'].open,false);
});
test('ingestion retains whole long order for Reader and clipboard',()=>{
 const text='Нужен Python скрипт для обработки данных\n'+'Строка требований\n'.repeat(8000);
 const order=normalizeOrder({text,url:'https://example.test/spec/1'});assert.equal(order.text,text);assert.ok(order.text.length>30000);
});
test('Reader warns about upstream ellipsis and opens the pinned original in the browser',async()=>{
 const {reader,elements,opened}=harness();const order={description:'Описание от биржи...',url:'https://www.fl.ru/projects/123/job.html',source:'FL.ru'};
 reader.open(order);assert.equal(elements['reader-original'].hidden,false);assert.equal(elements['reader-source-warning'].hidden,false);
 order.url='https://example.test/another';elements['reader-original'].emit('click');await tick();assert.equal(opened[0],'https://www.fl.ru/projects/123/job.html');
 reader.open({description:'Полный текст без сокращения',url:'https://freelancehunt.com/project/task/123.html'});assert.equal(elements['reader-source-warning'].hidden,true);assert.equal(elements['reader-original'].hidden,false);
});
