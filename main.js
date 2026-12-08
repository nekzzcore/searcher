const {app,BrowserWindow,ipcMain,shell,clipboard,dialog,nativeTheme}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
require('./engine/env').loadEnv(path.join(__dirname,'.env'));
const {pathToFileURL}=require('node:url');
const {SQLiteStore}=require('./engine/sqlite-store');
const {DaemonClient,daemonState}=require('./engine/daemon-client');
const {safeUrl}=require('./engine/model');
const {request}=require('./engine/network');
let win,store,daemon,expiryTimer;
const ownsInstance=app.requestSingleInstanceLock();
if(!ownsInstance)app.quit();
app.on('second-instance',(_event,argv)=>{if(argv.includes('--replace')){app.relaunch();app.quit();return;}if(win){if(win.isMinimized())win.restore();win.focus();}});
const dataDir=()=>process.env.SEARCHER_DATA_DIR || path.join(app.getPath('home'),'.searcher');
function send(type,data){if(win&&!win.isDestroyed())win.webContents.send('searcher:event',{type,data});}
function assertSender(event){if(event.sender!==win?.webContents || event.senderFrame!==win.webContents.mainFrame)throw Error('Недопустимый отправитель');}
function handle(name,fn){ipcMain.handle('searcher:'+name,async(event,...args)=>{
  assertSender(event);
  return fn(...args);
});}
function settings(patch){
  const old=store.data.settings; const out={...old};
  for(const key of ['startOnLaunch','includeNegotiable','autoGeo','perfectOnly'])if(typeof patch[key]==='boolean')out[key]=patch[key];
  for(const key of ['triggers','exclude','categories'])if(Array.isArray(patch[key]))out[key]=patch[key].filter(x=>typeof x==='string').map(x=>x.trim().slice(0,80)).filter(Boolean).slice(0,50);
  if(Number.isFinite(patch.minBudget))out.minBudget=Math.max(0,Math.min(50000,patch.minBudget));
  if(typeof patch.portfolio==='string')out.portfolio=patch.portfolio.slice(0,1000);
  if(patch.sources){
    if(!Array.isArray(patch.sources)||patch.sources.length>40)throw Error('Не больше 40 источников');
    const ids=new Set();
    out.sources=patch.sources.map((s,i)=>{
      const id=String(s.id||'source:'+i).slice(0,100);
      if(ids.has(id))throw Error('Повторяющийся ID источника'); ids.add(id);
      if(!['telegram','rss','manual'].includes(s.type))throw Error('Неизвестный тип источника');
      const result={id,type:s.type,name:String(s.name||'Источник').slice(0,100),enabled:Boolean(s.enabled)};
      if(s.type==='telegram'){if(!/^[a-zA-Z][\w]{3,31}$/.test(s.channel))throw Error('Неверный username канала');result.channel=s.channel;}
      else {result.url=safeUrl(s.url);if(!result.url)throw Error('Укажите HTTPS URL');}
      if(s.fallbacks){if(!Array.isArray(s.fallbacks)||s.fallbacks.length>5)throw Error('Не больше 5 резервных URL');result.fallbacks=s.fallbacks.map(f=>{const url=safeUrl(f.url);if(!url||!['rss','jsonfeed','telegram-web'].includes(f.format))throw Error('Неверный резервный источник');return {url,format:f.format};});}
      if(['rss','jsonfeed','telegram-web'].includes(s.format))result.format=s.format;
      if(s.id==='habr'){result.enabled=false;result.retired=true;}
      return result;
    });
  }
  store.setMeta('settings',out);
  void daemon.request('settingsChanged',{sources:Boolean(patch.sources)}).catch(()=>{});
  return out;
}
function snapshot(){
  const saved=daemonState(store.getMeta('daemon'));
  const data=store.data;
  return {orders:data.orders,settings:data.settings,history:data.history,
    statuses:saved.active?saved.statuses||{}:{},running:saved.active&&Boolean(saved.running),
    daemon:saved,dataDir:dataDir(),proposalMode:process.env.SEARCHER_AI_MODEL?'OLLAMA':'LOCAL',
    telegram:saved.active?saved.telegram||{}:{apiId:saved.telegram?.apiId||'',phone:saved.telegram?.phone||'',
      configured:Boolean(saved.telegram?.configured),revision:saved.telegram?.revision||0,state:'idle',
      message:'Фоновый сервис не запущен. Подключение Telegram доступно после запуска searcher-daemon.'},autoStart:false};
}
function register(){
  handle('state',snapshot);
  handle('settings',settings);
  handle('run',async running=>{
    if(typeof running!=='boolean')throw Error('Неверное значение');
    const result=await daemon.request('run',running);send('snapshot',snapshot());return result;
  });
  ipcMain.handle('searcher:forceFetch',async event=>{
    assertSender(event);
    const summary=await daemon.request('forceFetch');
    const result={...summary,...snapshot()};send('snapshot',result);return result;
  });
  handle('themeBackground',color=>{if(win&&!win.isDestroyed()&&/^#[0-9a-fA-F]{6}$/.test(color))win.setBackgroundColor(color);return true;});
  handle('runtime',()=>({version:app.getVersion(),protocol:10,capabilities:['backgroundDaemon','sqlite','forceFetch','nativeFeeds','telegramAuth','negativeFilters','codexMatch','fastDemo','readerMode','fullTextClipboard']}));
  handle('telegramStart',input=>daemon.request('telegramStart',input));
  handle('telegramSubmit',value=>daemon.request('telegramSubmit',value));
  handle('telegramCancel',()=>daemon.request('telegramCancel'));
  handle('update',(id,patch)=>{
    const allowed={};if(typeof patch.starred==='boolean')allowed.starred=patch.starred;
    if(['new','working','done'].includes(patch.status))allowed.status=patch.status;
    const order=store.update(String(id),allowed);store.record('update',id);return order;
  });
  handle('open',async url=>{
    const valid=safeUrl(url);if(!valid)throw Error('Разрешены только HTTPS ссылки');
    await shell.openExternal(valid);const order=store.data.orders.find(o=>o.url===valid||o.contact===valid);if(order)store.record('open-link',order.id);return true;
  });
  handle('copy',text=>{if(typeof text!=='string')throw Error('Для копирования требуется текст');clipboard.writeText(text);return true;});
  let generating=false;
  handle('proposal',async (id,options={})=>{const order=store.data.orders.find(o=>o.id===id);if(!order)throw Error('Заказ не найден');if(generating)throw Error('Дождитесь текущего отклика');generating=true;try{return await require('./engine/copilot').generate(order,store.data.settings.portfolio,{strategy:options.strategy==='demo'?'demo':'standard',price:options.price,username:store.data.settings.telegramUsername});}finally{generating=false;}});
  handle('export',async()=>{
    const result=await dialog.showSaveDialog(win,{defaultPath:'searcher-orders.json',filters:[{name:'JSON',extensions:['json']}]});
    if(!result.canceled){fs.writeFileSync(result.filePath,JSON.stringify({exportedAt:new Date().toISOString(),orders:store.data.orders,history:store.data.history},null,2),{mode:0o600});return true;}return false;
  });
  let geoChain=Promise.resolve();let lastGeo=0;
  handle('geocode',query=>{
    if(typeof query!=='string'||!query.trim()||query.length>300)throw Error('Неверный адрес');
    query=query.trim();
    geoChain=geoChain.catch(()=>{}).then(async()=>{
      if(store.data.geocache[query])return store.data.geocache[query];
      await new Promise(r=>setTimeout(r,Math.max(0,2500-(Date.now()-lastGeo))));lastGeo=Date.now();
      const data=JSON.parse(await request('https://photon.komoot.io/api/?limit=1&q='+encodeURIComponent(query)));
      const feature=data.features?.[0];if(!feature)throw Error('Место не найдено');
      const [lng,lat]=feature.geometry.coordinates;
      const result={lat,lng,label:feature.properties.name||query,approximate:true};
      store.setMeta('geocache',{...store.data.geocache,[query]:result});return result;
    });return geoChain;
  });
  handle('enrich',async(id,url)=>{
    const order=store.data.orders.find(o=>o.id===id);if(!order||!order.client.links.includes(url))throw Error('Сайт отсутствует в объявлении');
    const html=await request(url,{},600000);
    const clean=x=>String(x||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,600);
    const title=clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
    const description=clean(html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)/i)?.[1]);
    const email=html.match(/mailto:([\w.+-]+@[\w.-]+\.[a-z]{2,})/i)?.[1];
    const phone=html.match(/tel:([+\d ()-]{10,25})/i)?.[1];
    const client={...order.client,bio:description||order.client.bio,websiteTitle:title,enrichedFrom:url,enrichedAt:new Date().toISOString()};
    if(email&&!client.email)client.email=email;if(phone&&!client.phone)client.phone=phone;
    store.update(id,{client});store.record('public-website',id);return client;
  });
}
app.whenReady().then(()=>{
  if(!ownsInstance)return;
  try{store=new SQLiteStore(dataDir());}catch(error){dialog.showErrorBox('Searcher: ошибка хранилища',error.message);app.quit();return;}
  daemon=new DaemonClient(dataDir());
  register();
  // Local SQLite reads only: no parser/network startup when opening a window.
  let previous='';
  expiryTimer=setInterval(()=>{try{
    const value=snapshot();const encoded=JSON.stringify(value);
    if(encoded!==previous){previous=encoded;send('snapshot',value);}
  }catch(error){send('storageError',error.message);}},2000);expiryTimer.unref();
  const create=()=>{
    win=new BrowserWindow({width:1540,height:980,minWidth:1040,minHeight:700,icon:path.join(__dirname,'searcher-icon.png'),backgroundColor:nativeTheme.shouldUseDarkColors?'#080b16':'#e5eafa',title:'Searcher — радар заказов',autoHideMenuBar:true,
      webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',e=>e.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
    win.loadURL(pathToFileURL(path.join(__dirname,'index.html')).href);
    win.on('closed',()=>{win=null;});
  };create();
  app.on('activate',()=>{if(BrowserWindow.getAllWindows().length===0)create();});
}).catch(error=>{dialog.showErrorBox('Searcher: ошибка запуска',error.message);app.quit();});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
app.on('before-quit',()=>{clearInterval(expiryTimer);store?.close();store=null;});
