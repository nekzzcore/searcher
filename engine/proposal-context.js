(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SearcherProposal=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 function kind(order){
  const tags=order.tags||[];
  const title=String(order.title||'');
  if(tags.some(t=>['seo','design','other'].includes(t))||/\bseo\b|сео|дизайн|логотип|фирменн.*стил|иллюстрац|копирайт/iu.test(title))return 'neutral';
  if(tags.includes('tma'))return 'tma';
  if(tags.includes('bots'))return 'bots';
  if(tags.includes('frontend'))return 'frontend';
  if(tags.includes('scripts'))return 'scripts';
  return 'neutral';
 }
 function budgetPrice(order){
  if(typeof order.amount!=='number'||!Number.isFinite(order.amount)||order.amount<=0)return '';
  const currency={RUB:'₽',USD:'$',EUR:'€',UAH:'₴'}[order.currency]||order.currency||'';
  return new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(order.amount)+(currency?' '+currency:'');
 }
 function priceForOrder(order,override){
  if(override===undefined)return budgetPrice(order);
  if(typeof override!=='string'||override.length>80)throw Error('Цена должна быть текстом не длиннее 80 символов');
  const value=override.trim();return /^договорн/iu.test(value)?'':value;
 }
 function demoOffer(order){
  return {
   bots:'Могу оперативно подготовить демо-бота на тестовом токене, чтобы вы проверили основные сценарии до основной реализации.',
   frontend:'Могу оперативно подготовить интерактивный макет или демо-вёрстку, чтобы вы проверили внешний вид и поведение страниц.',
   scripts:'Могу сначала провести тестовый прогон на небольшой выборке данных, чтобы вы проверили результат обработки.',
   tma:'Могу оперативно подготовить интерактивный прототип мини-приложения, чтобы вы проверили основные сценарии внутри Telegram.',
   neutral:'Могу оперативно подготовить прототип или пример результата для проверки и согласования дальнейшей работы.'
  }[kind(order)];
 }
 function hasExactAddress(client={}){
  const address=String(client.address||'').trim();
  return address.length<=240&&/\d/u.test(address)&&/(?:ул(?:ица|\.)?|просп(?:ект|\.)?|пр-т|переулок|пер\.|шоссе|набережная|наб\.|бульвар|street|\bst\b|avenue|\bave\b|road|\brd\b|площадь|проезд|дом\b|д\.)/iu.test(address);
 }
 return {kind,budgetPrice,priceForOrder,demoOffer,hasExactAddress};
});
