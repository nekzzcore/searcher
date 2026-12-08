(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SearcherMatching=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const DEFAULT_NEGATIVES=Object.freeze(['без ии','без нейросетей','n8n','1с','c++','bitrix','laravel']);
 function normalize(value){return String(value||'').normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/1c/g,'1с').replace(/\s+/g,' ').trim();}
 function words(values){return [...new Set((values||[]).filter(v=>typeof v==='string').map(normalize).filter(Boolean))];}
 function excluded(order,negatives){const text=normalize((order.title||'')+' '+(order.text||''));return words(negatives).some(word=>text.includes(word));}
 function matchIndex(order){
  const text=normalize((order.title||'')+' '+(order.text||''));
  const incompatible=/без\s+(?:ии|нейросет|искусственн)|не\s+использовать\s+(?:ии|нейросет)|n8n|1[сc]|c\+\+|bitrix|битрикс|laravel|высоконагруж|highload|блокчейн|тз\s+(?:уточняется|нет)|требуется\s+уточнить|необходимо\s+уточнить/i;
  const ideal=/aiogram|telebot|telegraf|python|парс(?:ер|инг)|html|css|javascript|\bjs\b|react|телеграм.?бот|telegram.?bot|бот\s+для/i;
  const perfect=text.length>=25&&!incompatible.test(text)&&ideal.test(text);
  return {score:perfect?100:50,perfect,label:perfect?'🟢 Идеально под Codex (100%)':'🟡 Средняя сложность',
   reason:perfect?'Подходящий стек по тексту объявления. Эвристика, не гарантия выполнения и сроков.':'Уточните ТЗ, ограничения и стек перед оценкой.'};
 }
 return {DEFAULT_NEGATIVES,normalize,words,excluded,matchIndex};
});
