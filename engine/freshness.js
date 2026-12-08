(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SearcherFreshness=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const WINDOW_MS=48*60*60*1000;
 function timestamp(input){const value=input&&typeof input==='object'&&!(input instanceof Date)?input.createdAt:input;if(value==null||value==='')return NaN;return value instanceof Date?value.getTime():typeof value==='number'?value:Date.parse(value);}
 function isFresh(input,now=Date.now()){const time=timestamp(input);return Number.isFinite(time)&&time<=now&&time>=now-WINDOW_MS;}
 function displayTime(input,now=Date.now()){
  const time=timestamp(input);if(!Number.isFinite(time))return 'Дата не подтверждена';
  const minutes=Math.floor((now-time)/60000);if(minutes>=0&&minutes<1)return '⚡️ Только что';if(minutes>=1&&minutes<60)return `⚡️ ${minutes} мин назад`;
  const date=new Date(time),today=new Date(now),yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
  const same=(a,b)=>a.getFullYear()===b.getFullYear()&&a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();
  const clock=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'}).format(date);
  if(same(date,today))return 'Сегодня в '+clock;if(same(date,yesterday))return 'Вчера в '+clock;
  return new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}).format(date);
 }
 function isSourceLive(status,now=Date.now()){
  if(!status||status.state!=='online'||!isFresh(status.lastPublicationAt,now))return false;
  const checked=Date.parse(status.at),ttl=status.transport==='telethon'?45000:300000;
  return Number.isFinite(checked)&&now>=checked&&now-checked<=ttl&&(status.transport!=='telethon'||status.connected===true);
 }
 return {WINDOW_MS,timestamp,isFresh,displayTime,isSourceLive};
});
