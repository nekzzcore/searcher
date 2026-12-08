'use strict';
const $=id=>document.getElementById(id);
const api=window.searcher;
const matching=window.SearcherMatching;
const orderText=window.SearcherOrderText;
const freshness=window.SearcherFreshness;
const proposalContext=window.SearcherProposal;
const CATEGORIES={bots:['🤖','Telegram-боты'],frontend:['◈','Сайты и вёрстка'],scripts:['⌘','Скрипты и парсеры'],tma:['▣','Telegram Mini Apps'],bugs:['⌁','Баги и доработки']};
let state={orders:[],settings:{sources:[],categories:[],triggers:[],exclude:[]},statuses:{},running:false};
let selected=null,tab='all',query='',sort='new',map=null,marker=null,mapOrder=null,toastTimer,saveQueue=Promise.resolve();
const drafts=new Map();
const proposalPrices=new Map();
const RUB_ONLY_KEY='searcher-rub-only';
function rubOnly(){try{return localStorage.getItem(RUB_ONLY_KEY)!=='0';}catch(error){return true;}}
let reader,feedRenderPending=false;
const escape=text=>String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(message){$('toast').textContent=String(message);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,5000);}
const action=fn=>async(...args)=>{try{return await fn(...args);}catch(error){toast(error.message||'Не удалось выполнить действие');}};
function save(patch){
  state.settings={...state.settings,...patch};
  saveQueue=saveQueue.catch(()=>{}).then(()=>api.settings(patch)).catch(async error=>{const fresh=await api.state();state.settings=fresh.settings;render();throw error;});
  return saveQueue;
}
function highlight(text){
  const words=[...state.settings.triggers,...query.split(/\s+/)].filter(w=>w.length>1).sort((a,b)=>b.length-a.length);
  if(!words.length)return escape(text);
  const pattern=words.map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  return String(text).split(new RegExp('('+pattern+')','gi')).map((part,i)=>i%2?'<mark>'+escape(part)+'</mark>':escape(part)).join('');
}
function price(o){return o.amount===null?'Договорная':new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0}).format(o.amount)+' '+({RUB:'₽',USD:'$',EUR:'€',UAH:'₴'}[o.currency]||o.currency);}
function age(o){return freshness.displayTime(o);}

function viewIncludes(order,viewTab){return viewTab==='all'||(viewTab==='starred'?order.starred:order.status==='working');}
function filtered(viewTab=tab){
  const s=state.settings;
  let orders=state.orders.filter(o=>freshness.isFresh(o)&&(viewTab==='all'||(viewTab==='starred'?o.starred:o.status==='working'))
    &&(!s.categories.length||o.tags.some(t=>s.categories.includes(t)))
    &&(!query||(o.title+' '+orderText.description(o)+' '+o.source).toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    &&(o.amount!==null||s.includeNegotiable!==false)
    &&(!rubOnly()||o.currency==='RUB'||(o.amount===null&&s.includeNegotiable!==false))
    &&(!s.minBudget||(o.currency==='RUB'&&o.amount>=s.minBudget)||(o.amount===null&&s.includeNegotiable))
    &&(!s.triggers.length||s.triggers.some(t=>(o.title+' '+orderText.description(o)).toLocaleLowerCase().includes(t.toLocaleLowerCase())))
    &&!matching.excluded(o,s.exclude)
    &&(!s.perfectOnly||matching.matchIndex(o).perfect));
  orders.sort((a,b)=>sort==='budget'?(b.currency==='RUB'?b.amount||0:0)-(a.currency==='RUB'?a.amount||0:0):(Date.parse(b.createdAt)||Date.parse(b.receivedAt)||0)-(Date.parse(a.createdAt)||Date.parse(a.receivedAt)||0));
  return orders;
}
function renderStatus(){
  const service=state.daemon||{};
  const active=service.active&&Date.now()-Date.parse(service.heartbeatAt)<20000;
  $('daemon-status').textContent=active?(state.running?'Фоновый радар: Активен 🟢':'Фоновый радар: Пауза 🟡'):'Фоновый радар: Не запущен ⚪';
  $('daemon-status').classList.toggle('active',Boolean(active));
  $('daemon-status').title=active?'Сервис работает независимо от окна · опрос каждые 60 секунд':'Запустите systemctl --user start searcher-daemon или npm run daemon';
  const enabled=state.settings.sources.filter(s=>s.enabled&&s.type!=='manual'&&!s.retired);
  const online=enabled.filter(s=>freshness.isSourceLive(state.statuses[s.id])).length;
  $('run-toggle').classList.toggle('on',state.running);$('run-toggle').setAttribute('aria-pressed',String(state.running));
  $('run-label').textContent=state.running?'Радар в эфире':'Радар на паузе';
  $('live-dot').classList.toggle('on',state.running&&online>0);
  $('connection-summary').textContent=state.running?online?`Подключено ${online} из ${enabled.length} источников со свежими публикациями`:'Ожидание источников · проверьте статусы':'Новые заказы поступают, пока радар включён';
  $('metric-online').innerHTML=online+' <span>/ '+enabled.length+'</span>';
  renderSources();
}
function renderSources(){
  $('sources').innerHTML=state.settings.sources.map(s=>{
    const status=s.retired?{state:'retired',message:'Сервис закрыт 28.02.2025. Новых заказов нет.'}:state.statuses[s.id]||{state:'paused',message:s.type==='rss'?'RSS не проверена. Включите для проверки.':s.type==='manual'?'Ручной просмотр: публичная лента не подтверждена.':'Нужна авторизация и подписка на канал'};
    const visualState=status.state==='online'&&!freshness.isSourceLive(status)?'stale':status.state;
    const message=visualState==='stale'?'Проверка устарела или свежих публикаций больше нет. '+status.message:status.message;
    return `<div class="source-row" title="${escape(message)}"><label><input type="checkbox" data-source="${escape(s.id)}" ${s.enabled?'checked':''} ${s.retired?'disabled':''}><span class="source-name">${escape(s.name)}</span></label><span class="source-dot ${escape(s.enabled?visualState:'paused')}" aria-label="${escape(message)}"></span>${s.type==='manual'?`<button class="source-delete" data-open-source="${escape(s.id)}" title="Открыть биржу">↗</button>`:''}<button class="source-delete" data-remove-source="${escape(s.id)}" title="Удалить источник">×</button></div>`;
  }).join('');
}
function renderFilters(){
  const s=state.settings;
  $('categories').innerHTML=Object.entries(CATEGORIES).map(([id,[icon,label]])=>`<label class="check-row"><input type="checkbox" data-category="${id}" ${s.categories.includes(id)?'checked':''}><span class="category-icon">${icon}</span>${label}<em>${state.orders.filter(o=>o.tags.includes(id)).length}</em></label>`).join('');
  $('budget').value=s.minBudget;$('budget-label').textContent=s.minBudget?new Intl.NumberFormat('ru-RU').format(s.minBudget)+(s.minBudget===50000?'+ ₽':' ₽'):'Любой';
  $('negotiable').checked=s.includeNegotiable;
  $('rub-only').checked=rubOnly();
  $('triggers').innerHTML=s.triggers.map((t,i)=>`<span class="chip">${escape(t)}<button data-trigger-remove="${i}" aria-label="Удалить ${escape(t)}">×</button></span>`).join('');
  $('trigger-count').textContent=s.triggers.length;
  $('negative-words').innerHTML=s.exclude.map((word,i)=>`<span class="chip negative">${escape(word)}<button data-negative-remove="${i}" aria-label="Удалить ${escape(word)}">×</button></span>`).join('');
  $('negative-count').textContent=s.exclude.length;
  $('perfect-only').setAttribute('aria-pressed',String(Boolean(s.perfectOnly)));$('perfect-only').classList.toggle('active',Boolean(s.perfectOnly));
}
function hasFeedSelection(){
 const selection=window.getSelection();
 return Boolean(selection&&!selection.isCollapsed&&$('orders').contains(selection.anchorNode)&&$('orders').contains(selection.focusNode));
}
function renderFeed(){
 // Do not replace text nodes while the user is selecting a fragment to copy.
 if(hasFeedSelection()){feedRenderPending=true;return;}
 feedRenderPending=false;
  const orders=filtered();
  $('all-count').textContent=filtered('all').length;$('star-count').textContent=filtered('starred').length;$('work-count').textContent=filtered('working').length;
  $('metric-total').innerHTML=orders.length+' <span>заказов</span>';
  $('metric-budget').innerHTML=new Intl.NumberFormat('ru-RU').format(orders.filter(o=>o.currency==='RUB').reduce((sum,o)=>sum+o.amount,0))+' <span>₽</span>';
  $('feed-title').textContent={all:'Живая лента',starred:'Избранное',working:'В работе'}[tab];
  const total=state.orders.filter(o=>viewIncludes(o,tab)).length;
  $('visible-count').textContent=`Показано ${orders.length} из ${total}`+(orders.length<total?' (остальные скрыты фильтрами)':' · за 48 ч');
  if(!orders.length){
    $('orders').innerHTML=`<div class="empty-state"><div class="empty-icon">◎</div><h3>${state.orders.length?'Пока без совпадений':'Радар готов к поиску'}</h3><p>${state.orders.length?'Измените поиск, бюджет или ключевые слова. Сохранённые заказы остаются в хранилище.':'Нет подтверждённых заказов за последние 48 часов. Включите радар или нажмите «Проверить поток». Заказы поступают из открытых лент и публичных Telegram-каналов. Ошибки подключения видны у каждого источника.'}</p><button class="primary" data-empty-action="${state.orders.length?'reset':'fetch'}">${state.orders.length?'Сбросить фильтры':'Проверить реальные источники →'}</button></div>`;
    return;
  }
  $('orders').innerHTML=orders.map(o=>{
    const first=o.tags.includes('tma')?'tma':o.tags[0];const cat=CATEGORIES[first]||['◈','Разработка'];const match=matching.matchIndex(o);
    return `<article class="order-card ${selected===o.id?'selected':''}" data-id="${escape(o.id)}" tabindex="0" aria-label="${escape(o.title)}" aria-current="${selected===o.id?'true':'false'}"><div class="card-top"><span class="category-badge ${first}">${cat[0]} ${cat[1]}</span><span class="fresh ${age(o).includes('Только')?'just':''}">${age(o)}</span><span class="price ${o.amount===null?'negotiable':''}">${escape(price(o))}</span></div><div class="codex-match ${match.perfect?'perfect':'medium'}" title="${escape(match.reason)}">${match.label}</div><h3>${highlight(o.title)}</h3><p class="order-excerpt">${highlight(orderText.description(o))}</p><div class="card-source"><span class="source-icon">➤</span><a href="${escape(o.url)}" data-action="original" class="source-link">${escape((/^https:\/\/(?:t\.me|telegram\.me)\//.test(o.url)?'Telegram: ':'Биржа: ')+o.source)}</a></div><div class="card-actions"><button class="reader-action" data-action="read">📖 Читать ТЗ полностью</button><button class="original-action" data-action="original">🔗 Открыть оригинал</button><button class="contact-action" data-action="contact">${o.contact?'💬 Написать заказчику':'↗ Открыть заказ'}</button><button class="star-action ${o.starred?'starred':''}" data-action="star">${o.starred?'★ В избранном':'☆ В избранное'}</button><button class="work-action ${o.status==='working'?'working':''}" data-action="work" title="${o.status==='working'?'Убрать из работы':'Взять в работу'}">${o.status==='working'?'✓':'▣'}</button></div></article>`;
  }).join('');
}
function render(){renderStatus();renderFilters();renderFeed();}
function current(){return state.orders.find(o=>o.id===selected);}
function selectOrder(id){
  const previous=current();if(previous)drafts.set(previous.id,$('proposal').value);
  selected=id;renderFeed();renderDetail();
}
function renderDetail(){
  const o=current();$('detail-empty').hidden=!!o;$('detail-content').hidden=!o;if(!o)return;
  const c=o.client;
  $('demo-price').value=proposalPrices.has(o.id)?proposalPrices.get(o.id):proposalContext.budgetPrice(o);
  $('client-avatar').textContent=(c.company||c.name).replace(/^@/,'').split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase();
  $('client-name').textContent=c.name;$('client-type').textContent=c.company?'Компания · из текста объявления':c.username?'Публичный профиль Telegram':'Профиль не раскрыт';
  $('client-bio').textContent=c.bio||'Дополнительное описание не опубликовано. Данные извлечены из объявления; принадлежность контактов требует проверки.';
  const fields=[['◉',c.username?'@'+c.username:''],['⌖',c.address||c.city],['✉',c.email],['♧',c.phone]].filter(([,value])=>value);
  $('client-fields').innerHTML=fields.map(([icon,value])=>`<div><span>${icon}</span><span>${escape(value)}</span></div>`).join('');
  $('client-links').innerHTML=c.links.map((url,i)=>`<button data-client-link="${i}">${escape(new URL(url).hostname)} ↗</button>`).join('');
  const website=c.links.find(x=>!/^https:\/\/(?:t\.me|telegram\.me)\//.test(x));
  if(website){const button=document.createElement('button');button.textContent='Извлечь сведения с сайта';button.addEventListener('click',action(async()=>{button.disabled=true;try{const client=await api.enrich(o.id,website);Object.assign(o,{client});if(selected===o.id)renderDetail();toast('Добавлены опубликованные сведения со страницы');}finally{button.disabled=false;}}));$('client-links').append(button);}
  $('provenance').textContent=c.enrichedFrom?'Источник сведений: '+c.enrichedFrom:'Источник сведений: '+o.source+' · исходное объявление';
  const hasAddress=proposalContext.hasExactAddress(c);
  $('map-section').hidden=!hasAddress;$('remote-badge').hidden=hasAddress;
  $('map-location').textContent=c.address||'';$('map-placeholder').hidden=false;
  $('map-placeholder').querySelector('p').textContent='Опубликованный адрес: '+(c.address||'');
  $('geo-button').hidden=!hasAddress;$('geo-button').disabled=false;
  if(marker&&map){map.removeLayer(marker);marker=null;}mapOrder=null;
  $('order-full').textContent=orderText.description(o);$('proposal').value=drafts.get(o.id)||'';
  if(hasAddress&&state.settings.autoGeo)void action(()=>showMap(o))();
}
async function showMap(o){
  if(!o||!proposalContext.hasExactAddress(o.client))return;
  if(!window.L)throw Error('Leaflet не загрузился с CDN. Проверьте интернет.');
  const id=o.id;$('geo-button').disabled=true;
  try{
    const address=o.client.address;
    const geoQuery=o.client.city&&!address.includes(o.client.city)?o.client.city+', '+address:address;
    const result=await api.geocode(geoQuery);if(id!==selected)return;
    if(!map){map=L.map('map',{zoomControl:true,scrollWheelZoom:false}).setView([result.lat,result.lng],10);L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);}
    if(marker)map.removeLayer(marker);
    const accent=(getComputedStyle(document.documentElement).getPropertyValue('--violet')||'#9471f4').trim();marker=L.circleMarker([result.lat,result.lng],{radius:9,color:accent,weight:2,fillColor:accent,fillOpacity:.8}).addTo(map);
    const label=document.createElement('span');label.textContent=result.label+' · по опубликованному адресу, приблизительно';marker.bindPopup(label);
    map.setView([result.lat,result.lng],10);mapOrder=id;$('map-placeholder').hidden=true;
    requestAnimationFrame(()=>map.invalidateSize());
  }finally{if(id===selected)$('geo-button').disabled=false;}
}
async function patchOrder(id,patch){const updated=await api.update(id,patch);const index=state.orders.findIndex(o=>o.id===id);if(index>=0)state.orders[index]=updated;renderFeed();}
function applySnapshot(snapshot){
  const previousOrder=JSON.stringify(current());
  const ordersChanged=Array.isArray(snapshot.orders)&&JSON.stringify(snapshot.orders)!==JSON.stringify(state.orders);
  const settingsChanged=snapshot.settings&&JSON.stringify(snapshot.settings)!==JSON.stringify(state.settings);
  if(Array.isArray(snapshot.orders))state.orders=snapshot.orders;
  if(snapshot.statuses)state.statuses=snapshot.statuses;
  if(snapshot.daemon?.pid&&snapshot.daemon.pid!==state.daemon?.pid)state.telegram={};
  if(snapshot.daemon)state.daemon=snapshot.daemon;
  if(snapshot.settings)state.settings=snapshot.settings;
  if(snapshot.telegram&&JSON.stringify(snapshot.telegram)!==JSON.stringify(state.telegram))renderTelegramAuth(snapshot.telegram);
  if(typeof snapshot.running==='boolean')state.running=snapshot.running;
  if(selected&&!current()){selected=null;renderDetail();}
  renderStatus();
  if(ordersChanged||settingsChanged){renderFilters();renderFeed();}
  if(current()&&previousOrder!==JSON.stringify(current()))renderDetail();
}
function renderTelegramAuth(status){
  if((status.revision??0)<(state.telegram?.revision??0))return;
  state.telegram={...(state.telegram||{}),...status};
  const step=['code','password'].includes(status.state);
  const busy=['connecting','code','password'].includes(status.state);
  $('telegram-connect').disabled=busy;
  $('telegram-cancel').hidden=!busy;
  $('telegram-step').hidden=!step;
  $('telegram-status').textContent=status.message||'RSS работает без Telegram. Подключите аккаунт для мониторинга каналов.';
  $('telegram-status').className='auth-status '+(status.state||'');
  $('telegram-api-hash').value='';
  $('telegram-value').value='';
  $('telegram-value').type=status.state==='password'?'password':'text';
  $('telegram-value').inputMode=status.state==='password'?'text':'numeric';
  $('telegram-value').autocomplete=status.state==='password'?'current-password':'one-time-code';
  $('telegram-value').placeholder=status.state==='password'?'Облачный пароль':'12345';
  $('telegram-step-label').textContent=status.state==='password'?'Облачный пароль Telegram (2FA)':'Код из Telegram';
  $('telegram-dialog-status').textContent=status.message||'';
  if(busy&&!$('telegram-dialog').open)$('telegram-dialog').showModal();
  if(['authorized','idle'].includes(status.state)&&$('telegram-dialog').open)$('telegram-dialog').close();
  if(step&&$('telegram-dialog').open)$('telegram-value').focus();
  if(status.state==='authorized')toast('Telegram подключён. Мониторинг каналов возобновляется.');
}
async function forceFetch(){
  $('force-fetch').disabled=true;$('force-fetch').textContent='◌ Проверяем источники…';
  try{
    const result=await api.forceFetch();applySnapshot(result);
    const message=`Проверено лент: ${result.checked}. Новых заказов: ${result.added}. Ошибок: ${result.errors}. На интервале ожидания: ${result.skipped}.`;
    $('fetch-report').textContent=message;$('fetch-report').hidden=false;toast(message);
  }finally{$('force-fetch').disabled=false;$('force-fetch').textContent='⚡️ Проверить поток';}
}
function setup(){
 reader=window.SearcherReader.createReader({document,copy:text=>api.copy(text),notify:toast,openSource:url=>api.open(url)});
 $('read-order').onclick=action(()=>reader.open(current()));
 $('copy-order').onclick=action(()=>reader.copyOrder(current()));
 document.addEventListener('selectionchange',()=>{if(feedRenderPending&&!hasFeedSelection())renderFeed();});
  $('run-toggle').onclick=action(async()=>{$('run-toggle').disabled=true;try{state.running=await api.run(!state.running);renderStatus();}finally{$('run-toggle').disabled=false;}});
  $('perfect-only').onclick=action(async()=>{await save({perfectOnly:!state.settings.perfectOnly});renderFilters();renderFeed();});
  $('negative-form').onsubmit=action(async e=>{e.preventDefault();const value=matching.normalize($('negative-input').value);if(value){await save({exclude:matching.words([...state.settings.exclude,value])});$('negative-input').value='';renderFilters();renderFeed();}});
  $('negative-words').onclick=action(async e=>{const button=e.target.closest('[data-negative-remove]');if(button){await save({exclude:state.settings.exclude.filter((_,i)=>i!==Number(button.dataset.negativeRemove))});renderFilters();renderFeed();}});
  $('force-fetch').onclick=action(forceFetch);
  $('refresh').onclick=action(async()=>{if(state.running){await api.run(false);await api.run(true);toast('Источники переподключаются. Интервалы RSS сохранены.');}else toast('Сначала включите радар');});
  document.querySelectorAll('[data-tab]').forEach(button=>button.onclick=()=>{tab=button.dataset.tab;document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('active',b===button));renderFeed();});
  $('categories').onchange=action(async e=>{const id=e.target.dataset.category;if(!id)return;const categories=e.target.checked?[...state.settings.categories,id]:state.settings.categories.filter(t=>t!==id);await save({categories});renderFeed();});
  $('budget').oninput=e=>{$('budget-label').textContent=Number(e.target.value)?new Intl.NumberFormat('ru-RU').format(e.target.value)+' ₽':'Любой';};
  $('budget').onchange=action(async e=>{await save({minBudget:Number(e.target.value)});renderFeed();});
  $('negotiable').onchange=action(async e=>{await save({includeNegotiable:e.target.checked});renderFeed();});
  $('rub-only').onchange=e=>{try{localStorage.setItem(RUB_ONLY_KEY,e.target.checked?'1':'0');}catch(error){}renderFeed();};
  $('trigger-form').onsubmit=action(async e=>{e.preventDefault();const value=$('trigger-input').value.trim();if(value&&!state.settings.triggers.includes(value)){await save({triggers:[...state.settings.triggers,value]});$('trigger-input').value='';renderFilters();renderFeed();}});
  $('triggers').onclick=action(async e=>{const button=e.target.closest('[data-trigger-remove]');if(button){await save({triggers:state.settings.triggers.filter((_,i)=>i!==Number(button.dataset.triggerRemove))});renderFilters();renderFeed();}});
  $('sources').onchange=action(async e=>{const id=e.target.dataset.source;if(id){await save({sources:state.settings.sources.map(s=>s.id===id?{...s,enabled:e.target.checked}:s)});renderStatus();}});
  $('sources').onclick=action(async e=>{const remove=e.target.closest('[data-remove-source]');const open=e.target.closest('[data-open-source]');if(remove){await save({sources:state.settings.sources.filter(s=>s.id!==remove.dataset.removeSource)});renderStatus();}if(open){const s=state.settings.sources.find(s=>s.id===open.dataset.openSource);await api.open(s.url);}});
  $('search').oninput=e=>{query=e.target.value;renderFeed();};$('sort').onchange=e=>{sort=e.target.value;renderFeed();};
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('search').focus();}});
  $('orders').onclick=action(async e=>{
    const empty=e.target.closest('[data-empty-action]');if(empty){if(empty.dataset.emptyAction==='fetch'){await forceFetch();}else{query='';$('search').value='';await save({categories:[],minBudget:0,triggers:[],perfectOnly:false});render();}return;}
    const card=e.target.closest('[data-id]');if(!card)return;const order=state.orders.find(o=>o.id===card.dataset.id);const act=e.target.closest('[data-action]')?.dataset.action;
    if(!act&&hasFeedSelection())return;
    if(selected!==order.id)selectOrder(order.id);
    if(act==='read'){reader.open(order);return;}
    if(act==='original'){e.preventDefault();e.stopPropagation();await api.open(order.url);return;}
    if(act==='contact'){await api.open(order.contact||order.url);return;}
    if(act==='star'){await patchOrder(order.id,{starred:!order.starred});return;}
    if(act==='work'){await patchOrder(order.id,{status:order.status==='working'?'new':'working'});return;}
  });
  $('orders').onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('article[data-id]')){e.preventDefault();selectOrder(e.target.dataset.id);}};
  $('client-links').onclick=action(async e=>{const b=e.target.closest('[data-client-link]');if(b)await api.open(current().client.links[Number(b.dataset.clientLink)]);});
  $('geo-button').onclick=action(()=>showMap(current()));
  $('generate').onclick=action(async()=>{const o=current();if(!o)return;$('generate').disabled=true;try{const text=await api.proposal(o.id,{price:$('demo-price').value});drafts.set(o.id,text);if(selected===o.id)$('proposal').value=text;}finally{$('generate').disabled=false;}});
  $('demo-price').oninput=()=>{if(selected)proposalPrices.set(selected,$('demo-price').value);};
  $('generate-demo').onclick=action(async()=>{const order=current();if(!order)return;$('generate-demo').disabled=true;try{const text=await api.proposal(order.id,{strategy:'demo',price:$('demo-price').value});drafts.set(order.id,text);if(selected===order.id)$('proposal').value=text;}finally{$('generate-demo').disabled=false;}});
  $('proposal').oninput=()=>{if(selected)drafts.set(selected,$('proposal').value);};
  $('copy-proposal').onclick=action(async()=>{const text=$('proposal').value.trim();if(!text){toast('Сначала создайте или напишите отклик');return;}await api.copy(text);toast('Отклик скопирован');});
  $('original').onclick=action(()=>api.open(current().url));
  $('settings-open').onclick=()=>{$('portfolio').value=state.settings.portfolio;$('exclude').value=state.settings.exclude.join(', ');$('auto-geo').checked=state.settings.autoGeo;$('data-path').textContent=state.dataDir;$('telegram-api-id').value=state.telegram?.apiId||'';$('telegram-phone').value=state.telegram?.phone||'';$('telegram-api-hash').value='';$('telegram-api-hash').placeholder=state.telegram?.configured?'Сохранён · оставьте пустым для повторного входа':'32 символа с my.telegram.org';$('settings-dialog').showModal();};
  $('telegram-connect').onclick=action(async()=>{
    const input={apiId:$('telegram-api-id').value,apiHash:$('telegram-api-hash').value,phone:$('telegram-phone').value};
    $('telegram-connect').disabled=true;
    try{const result=await api.telegramStart(input);renderTelegramAuth(result);}finally{if(!['connecting','code','password'].includes(state.telegram?.state))$('telegram-connect').disabled=false;$('telegram-api-hash').value='';}
  });
  document.querySelector('.telegram-connect').addEventListener('keydown',e=>{if(e.key==='Enter'&&['telegram-api-id','telegram-api-hash','telegram-phone'].includes(e.target.id)){e.preventDefault();$('telegram-connect').click();}});
  $('telegram-submit').onclick=action(async()=>{const value=$('telegram-value').value;$('telegram-value').value='';renderTelegramAuth(await api.telegramSubmit(value));});
  $('telegram-value').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('telegram-submit').click();}});
  const cancelTelegram=action(async()=>{renderTelegramAuth(await api.telegramCancel());$('telegram-dialog').close();});
  $('telegram-cancel').onclick=cancelTelegram;$('telegram-dialog-close').onclick=cancelTelegram;$('telegram-dialog-cancel').onclick=cancelTelegram;
  $('telegram-dialog').addEventListener('cancel',e=>{e.preventDefault();void cancelTelegram();});
  $('settings-close').onclick=()=>$('settings-dialog').close();
  $('settings-form').onsubmit=action(async e=>{e.preventDefault();await save({portfolio:$('portfolio').value,exclude:matching.words($('exclude').value.split(',')),autoGeo:$('auto-geo').checked});$('settings-dialog').close();render();toast('Настройки сохранены');});
  $('export').onclick=action(async()=>{if(await api.export())toast('Заказы и история экспортированы');});
  $('source-add').onclick=()=>$('source-dialog').showModal();$('source-close').onclick=()=>$('source-dialog').close();
  $('source-form').onsubmit=action(async e=>{e.preventDefault();const chosenType=$('source-type').value;const type=['jsonfeed','telegram-web'].includes(chosenType)?'rss':chosenType;const value=$('source-value').value.trim().replace(/^@/,'');const source={id:'custom:'+Date.now(),type,name:$('source-name').value.trim(),enabled:true,...(['jsonfeed','telegram-web'].includes(chosenType)?{format:chosenType}:{}),...(type==='telegram'?{channel:value}:{url:value})};await save({sources:[...state.settings.sources,source]});$('source-dialog').close();$('source-form').reset();renderStatus();});
}
async function init(){
  if(!api){$('orders').innerHTML='<div class="empty-state"><h3>Откройте Searcher через Electron</h3><p>В папке проекта выполните npm install и npm start. Браузер не предоставляет доступ к локальным движкам.</p></div>';return;}
  api.onEvent(({type,data})=>{if(type==='ordersPruned'){state.orders=state.orders.filter(o=>!data.includes(o.id));if(selected&&!current()){selected=null;reader?.close();renderDetail();}render();return;}if(type==='storageError'){toast(data);return;}if(type==='snapshot'){applySnapshot(data);return;}if(type==='orderUpdated'){const index=state.orders.findIndex(o=>o.id===data.id);if(index>=0)state.orders[index]=data;renderFeed();if(selected===data.id)renderDetail();return;}if(type==='order'){if(!state.orders.some(o=>o.id===data.id))state.orders.unshift(data);renderFeed();renderFilters();}if(type==='status'){state.statuses=data;renderStatus();}if(type==='running'){state.running=data;renderStatus();}if(type==='telegramAuth')renderTelegramAuth(data);});
  try{const runtime=await api.runtime();if(runtime.protocol<10)throw Error('Старый backend');}
  catch{throw Error('Запущен старый процесс Searcher. Полностью закройте приложение и откройте ярлык заново: новому интерфейсу требуется новый backend.');}
  state=await api.state();setup();render();renderTelegramAuth(state.telegram||{});
  document.querySelector('.proposal-section .badge').textContent=state.proposalMode||'LOCAL';
  document.addEventListener('click',action(async e=>{const link=e.target.closest('a[href]');if(link){e.preventDefault();await api.open(link.href);}}));
  if(state.orders.length)selectOrder(filtered()[0]?.id||state.orders[0].id);
  setInterval(()=>{state.orders=state.orders.filter(o=>freshness.isFresh(o));if(selected&&!current()){selected=null;reader.close();renderDetail();}renderStatus();renderFeed();},15000);
}
void init().catch(error=>{toast(error.message);$('orders').innerHTML='<div class="empty-state"><h3>Не удалось запустить поток</h3><p>'+escape(error.message)+'</p></div>';$('force-fetch').disabled=true;});