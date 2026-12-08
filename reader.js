(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./engine/order-text'):root.SearcherOrderText);if(typeof module==='object'&&module.exports)module.exports=api;else root.SearcherReader=api;})(typeof globalThis!=='undefined'?globalThis:this,function(orderText){
 'use strict';
 function createReader({document,copy,notify,openSource}){
  const get=id=>document.getElementById(id);
  const dialog=get('reader-dialog');let snapshot=null;
  async function copyOrder(order){
   if(!order)throw Error('Выберите заказ для копирования ТЗ');
   const text=orderText.description(order);
   await copy(text);
   const message='Текст ТЗ скопирован!';
   notify(message);
   // Native dialogs are in the top layer: show feedback inside the dialog as well.
   if(dialog.open)get('reader-status').textContent=message;
  }
  function open(order){
   if(!order)throw Error('Выберите заказ для чтения ТЗ');
   // Pin the document being read; live-feed updates must not change it under the cursor.
   const amount=order.amount==null?'Договорная цена':new Intl.NumberFormat('ru-RU').format(order.amount)+' '+({RUB:'₽',USD:'$',EUR:'€',UAH:'₴'}[order.currency]||order.currency||'');
   const time=Number.isFinite(Date.parse(order.createdAt))?new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'}).format(new Date(order.createdAt)):'Время не указано';
   snapshot={description:orderText.description(order),source:String(order.source||'Техническое задание'),metadata:amount+' · '+time,url:order.url};
   get('reader-title').textContent=snapshot.source;
   get('reader-source').textContent=snapshot.metadata;
   get('reader-text').textContent=snapshot.description;
   get('reader-status').textContent='';
   const original=get('reader-original');
   original.hidden=!/^https:\/\//i.test(String(snapshot.url||''));
   get('reader-source-warning').hidden=!(order.sourceTruncated||orderText.looksTruncated(snapshot.description));
   if(!dialog.open)dialog.showModal();
   document.body.classList.add('reader-open');
   get('reader-body').scrollTop=0;
   get('reader-body').focus({preventScroll:true});
  }
  function close(){if(dialog.open)dialog.close();}
  dialog.addEventListener('close',()=>{
   document.body.classList.remove('reader-open');snapshot=null;
   get('reader-text').textContent='';get('reader-status').textContent='';
  });
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  get('reader-close').addEventListener('click',close);
  get('reader-copy').addEventListener('click',()=>{void copyOrder(snapshot).catch(error=>{get('reader-status').textContent=error.message;notify(error.message);});});
  get('reader-original').addEventListener('click',()=>{
   if(!snapshot?.url)return;
   const url=snapshot.url;
   void Promise.resolve().then(()=>openSource(url)).catch(error=>{get('reader-status').textContent=error.message;notify(error.message);});
  });
  return {open,close,copyOrder};
 }
 return {createReader};
});
