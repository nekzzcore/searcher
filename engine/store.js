const fs = require('node:fs');
const path = require('node:path');
const {publicSources}=require('./public-sources');
const {DEFAULT_NEGATIVES}=require('./matching');
const orderText=require('./order-text');
const freshness=require('./freshness');
const defaults = () => ({ version: 6, rssBootstrapDone: false, orders: [], history: [], geocache: {}, settings: {
  running: false, startOnLaunch: true, categories: [], minBudget: 0, includeNegotiable: true, triggers: [], exclude: [...DEFAULT_NEGATIVES], perfectOnly:false, telegramUsername:'sayonaraa76', portfolio: '', autoGeo: false,
  sources: [
    ...[['digitaltender','DIGITAL Tender'],['FreelancehuntProjects','Freelancehunt'],['job_for_bots','Заказы для ботов'],['tgram_jobs','Telegram jobs'],['needdev','NeedDev']].map(([channel,name]) => ({ id: 'tg:'+channel, type: 'telegram', name, channel, enabled: true, fallbacks:[{url:'https://rsshub.app/telegram/channel/'+channel,format:'rss'},{url:'https://t.me/s/'+channel,format:'telegram-web'}] })),
    {id:'habr',type:'manual',name:'Хабр Фриланс · закрыт',url:'https://habr.com/ru/companies/habr/articles/886798/',enabled:false,retired:true},
    {id:'freelancehunt-rss',type:'rss',name:'Freelancehunt RSS',url:'https://freelancehunt.com/projects.rss',enabled:true,fallbacks:[{url:'https://freelancehunt.com/en/projects.rss',format:'rss'}]},
    {id:'fl',type:'rss',name:'FL.ru',url:'https://www.fl.ru/rss/all.xml',enabled:true},
    ...publicSources(),
    {id:'kwork',type:'manual',name:'Kwork',url:'https://kwork.ru/projects',enabled:false}
  ]
} });
class Store {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); this.file = path.join(dir,'searcher.json');
    this.data = defaults();
    if (fs.existsSync(this.file)) {
      // Fail visibly on corruption; never silently discard the user's orders.
      const saved = JSON.parse(fs.readFileSync(this.file,'utf8'));
      if (!Array.isArray(saved.orders) || !saved.settings) throw Error('Неверный формат searcher.json. Восстановите резервную копию.');
      this.data = { ...this.data, ...saved, settings: { ...this.data.settings, ...saved.settings } };
    }
    if (this.data.version < 2) {
      const sources = this.data.settings.sources;
      const habr = sources.find(s => s.id === 'habr');
      if (habr) Object.assign(habr,defaults().settings.sources.find(s => s.id === 'habr'));
      else sources.push(defaults().settings.sources.find(s => s.id === 'habr'));
      const hunt = sources.find(s => s.url === 'https://freelancehunt.com/projects.rss');
      if (hunt) hunt.enabled = true;
      else sources.push(defaults().settings.sources.find(s => s.id === 'freelancehunt-rss'));
      const fl = sources.find(s => s.id === 'fl');
      if (fl) fl.enabled = true;
      this.data.version = 2; this.data.rssBootstrapDone = false;
      this.save();
    }
    if(this.data.version<3){
      for(const source of publicSources())if(!this.data.settings.sources.some(s=>s.id===source.id))this.data.settings.sources.push(source);
      const hunt=this.data.settings.sources.find(s=>s.id==='freelancehunt-rss');
      if(hunt&&!hunt.fallbacks)hunt.fallbacks=[{url:'https://freelancehunt.com/en/projects.rss',format:'rss'}];
      this.data.settings.startOnLaunch=true;this.data.version=3;
    }
    if(this.data.version<4){
      this.data.settings.exclude=[...new Set([...DEFAULT_NEGATIVES,...(this.data.settings.exclude||[])])];
      this.data.settings.perfectOnly=false;
      this.data.settings.telegramUsername='sayonaraa76';
      for(const source of this.data.settings.sources.filter(s=>s.type==='telegram')){
        if(!source.fallbacks?.length)source.fallbacks=[{url:'https://rsshub.app/telegram/channel/'+source.channel,format:'rss'},{url:'https://t.me/s/'+source.channel,format:'telegram-web'}];
      }
      this.data.version=4;
    }
    for(const order of this.data.orders){order.description=orderText.description(order);order.text=order.description;}
    if(this.data.version<6){this.data.settings.startOnLaunch=true;this.data.version=6;}
    // Remove legacy synthetic records; no fixture generator remains in the product.
    const removed=new Set(this.data.orders.filter(o=>o.demo||String(o.sourceId).startsWith('demo:')||/^https:\/\/example\.com\/demo\//.test(o.url)).map(o=>o.id));
    this.data.orders=this.data.orders.filter(o=>!removed.has(o.id));
    this.data.history=this.data.history.filter(h=>!removed.has(h.id));
    delete this.data.settings.demo;
    delete this.data.settings.demoPrice;
    this.data.settings.running = false;
    this.pruneExpired();
    this.save();
  }
  save() { const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.data,null,2), { mode:0o600 }); fs.renameSync(tmp,this.file); }
  pruneExpired(now=Date.now()){
    const removed=this.data.orders.filter(o=>!freshness.isFresh(o,now)).map(o=>o.id);
    if(removed.length){const ids=new Set(removed);this.data.orders=this.data.orders.filter(o=>!ids.has(o.id));this.data.history=this.data.history.filter(h=>!ids.has(h.id));this.save();}
    return removed;
  }
  add(order) {
    if(!freshness.isFresh(order))return false;
    const existing=this.data.orders.find(o=>o.id===order.id);
    if(existing){
      const before=orderText.description(existing),after=orderText.description(order);
      const native=order.contentSource==='telegram-native';
      const authoritative=existing.contentSource!=='telegram-native'||native;
      if(authoritative&&after!==before&&(native||after.length>=before.length)){
        const {starred,status}=existing;
        const client={...existing.client};for(const [key,value] of Object.entries(order.client||{}))if(value&&(!Array.isArray(value)||value.length))client[key]=value;
        Object.assign(existing,order,{description:after,text:after,client,starred,status,updatedAt:new Date().toISOString()});this.save();
      }
      return false;
    }
    order.description=orderText.description(order);order.text=order.description;
    this.data.orders.unshift(order); this.save(); return true;
  }
  update(id, patch) { this.pruneExpired();const o = this.data.orders.find(o => o.id === id); if (!o) throw Error('Заказ не найден'); Object.assign(o,patch); this.save(); return o; }
  record(action,id) { this.data.history.unshift({action,id,at:new Date().toISOString()}); this.data.history = this.data.history.slice(0,1000); this.save(); }
}
module.exports = { Store, defaults };
