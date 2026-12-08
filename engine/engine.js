const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');
const { normalizeOrder } = require('./model');
const freshness=require('./freshness');
const { Credentials } = require('./credentials');
class Engine extends EventEmitter {
  constructor(store, dir, {managedPolling=false}={}) {
    super(); this.store = store; this.dir = dir; this.running = false; this.generation = 0;
    this.managedPolling=managedPolling;this.timer = null; this.child = null; this.statuses = {}; this.next = {}; this.lastRequest = 0;
    this.lastChecked = {}; this.blockedUntil = {}; this.polling = null; this.telegramPaused = false; this.telegramDrain = Promise.resolve(); this.nativeOnline=new Set();
  }
  nativeHealthy(id){const status=this.statuses[id];return this.nativeOnline.has(id)&&status?.transport==='telethon'&&freshness.isSourceLive(status);}
  status(id, state, message, transport, details={}) { this.statuses[id] = { ...details,state, message, ...(transport?{transport}:{}), at: new Date().toISOString() }; this.emit('status', this.statuses); }
  pruneExpired(){const removed=this.store.pruneExpired();if(removed.length){this.emit('ordersPruned',removed);for(const s of this.store.data.settings.sources)this.next[s.id]=0;}return removed;}
  ingest(raw) {
    if (!this.running) return false;
    this.pruneExpired();if(!freshness.isFresh(raw))return false;
    const order = normalizeOrder(raw);
    if(order){
      const previous=this.store.data.orders.find(o=>o.id===order.id);const before=previous?.description??previous?.text;
      if(this.store.add(order)){this.emit('order',order);return true;}
      if(previous&&(previous.description??previous.text)!==before)this.emit('orderUpdated',previous);
    }
    return false;
  }
  start(force = true) {
    if (this.running) return;
    this.pruneExpired();this.running = true; this.generation++; this.telegram(); void this.poll(this.generation,force); this.emit('running', true);
  }
  stop() {
    this.running = false; this.generation++; clearTimeout(this.timer);
    this.nativeOnline.clear();this.terminateTelegram();
    for (const id of Object.keys(this.statuses)) this.statuses[id] = { state: 'paused', message: 'Пауза' };
    this.emit('status', this.statuses); this.emit('running', false);
  }
  restart() { this.stop(); this.start(); }
  terminateTelegram() {
    const child=this.child;this.child=null;
    if(child)this.telegramDrain=new Promise(resolve=>{child.once('close',resolve);child.kill();});
    return this.telegramDrain;
  }
  async suspendTelegram() {
    this.telegramPaused = true;this.nativeOnline.clear();
    await this.terminateTelegram();
    for (const s of this.store.data.settings.sources.filter(s => s.type === 'telegram' && s.enabled)) this.status(s.id, 'connecting', 'Авторизация Telegram в настройках');
  }
  resumeTelegram() { this.telegramPaused = false; if (this.running && !this.child) this.telegram(); }
  async telegram() {
    const startingGeneration=this.generation;
    await this.telegramDrain;
    if(startingGeneration!==this.generation)return;
    if (this.telegramPaused || this.child || !this.running) return;
    const sources = this.store.data.settings.sources.filter(s => s.enabled && s.type === 'telegram');
    if (!sources.length) return;
    const config = new Credentials(this.dir).info();
    if (!config.configured || !fs.existsSync(path.join(this.dir, 'telegram.session'))) {
      for (const s of sources) if(this.statuses[s.id]?.state!=='online')this.status(s.id, 'auth', 'Подключите Telegram в настройках. Для RSS вход не нужен.');
      return;
    }
    const generation = this.generation;
    for (const s of sources) this.status(s.id, 'connecting', 'Подключение к Telethon…');
    const child = spawn(process.env.SEARCHER_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
      [path.join(__dirname, '../python/telegram_engine.py'), '--data-dir', this.dir, '--channels', JSON.stringify(sources),'--expected-username',this.store.data.settings.telegramUsername||'sayonaraa76'],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    this.child = child; let errors = '';
    child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-1000); });
    readline.createInterface({ input: child.stdout }).on('line', line => {
      if (this.child !== child || generation !== this.generation || !this.running) return;
      try { const e = JSON.parse(line); if (e.type === 'order') this.ingest(e.order); if (e.type === 'status'){if(e.connected===true&&['online','idle'].includes(e.state))this.nativeOnline.add(e.id);else this.nativeOnline.delete(e.id);if(e.connected===false)this.next[e.id]=0;const keepPublic=e.state!=='online'&&this.statuses[e.id]?.transport==='public'&&freshness.isSourceLive(this.statuses[e.id]);if(!keepPublic)this.status(e.id,e.state,e.message,'telethon',{connected:e.connected===true,lastPublicationAt:e.lastPublicationAt||null});} } catch {}
    });
    child.on('error', () => { if (this.child === child) for (const s of sources) this.status(s.id, 'error', 'Python не найден. См. README.'); });
    child.on('close', code => {
      if (this.child !== child) return;
      this.child = null;for(const s of sources){this.nativeOnline.delete(s.id);this.next[s.id]=0;}
      if (this.running) for (const s of sources) if(this.statuses[s.id]?.transport!=='public')this.status(s.id, code === 2 ? 'auth' : 'error', code === 2
        ? (errors.includes('ACCOUNT_MISMATCH')?'Сессия другого аккаунта. Требуется @'+this.store.data.settings.telegramUsername:'Нужна авторизация: откройте настройки Telegram')
        : errors.includes('ModuleNotFoundError') ? 'Установите python/requirements.txt' : `Telegram остановлен (${code}). Проверьте сеть и настройки.`);
    });
  }
  async forceFetch() {
    if (!this.running) this.start(true);
    // Joining an in-flight pass avoids duplicate requests and overlapping timers.
    if (this.polling?.generation === this.generation) return this.polling.promise;
    clearTimeout(this.timer); return this.poll(this.generation, true);
  }
  poll(generation, force = false) {
    if (this.polling?.generation === generation) return this.polling.promise;
    const token = { generation };
    token.promise = this.runPoll(generation, force).finally(() => {
      if (this.polling === token) this.polling = null;
      if (!this.managedPolling && this.running && generation === this.generation) {
        clearTimeout(this.timer); this.timer = setTimeout(() => void this.poll(generation), 15000);
      }
    });
    this.polling = token; return token.promise;
  }
  async runPoll(generation, force) {
    this.pruneExpired();const summary = { checked: 0, added: 0, skipped: 0, errors: 0 };
    const sources=this.store.data.settings.sources.filter(s=>s.enabled&&(s.type!=='telegram'||!this.nativeHealthy(s.id)));
    let cursor=0;
    const worker=async()=>{while(cursor<sources.length){const s=sources[cursor++];
      if (!this.running || generation !== this.generation) return summary;
      if (s.type === 'manual') { this.status(s.id, 'manual', 'Ручной просмотр: открытая RSS не подтверждена.'); continue; }
      const now = Date.now();
      const retry = this.blockedUntil[s.id] || 0;
      if (retry > now || (!force && (this.next[s.id] || 0) > now) || (force && now - (this.lastChecked[s.id] || 0) < 15000)) {
        summary.skipped++;
        if (force && retry > now) this.status(s.id, 'error', `Ограничение сервера: повтор через ${Math.ceil((retry-now)/1000)} сек.`);
        continue;
      }
      // Network layer paces requests per host; unrelated sources proceed independently.
      if (!this.running || generation !== this.generation) return summary;
      this.lastRequest = Date.now(); this.lastChecked[s.id] = Date.now();
      this.status(s.id, 'connecting', 'Проверяем ленту…'); summary.checked++;
      try {
        const isTelegram=s.type==='telegram';
        const endpoints=s.fallbacks||[];
        const fallbackSource=isTelegram?{...s,type:'rss',url:endpoints[0]?.url||'https://rsshub.app/telegram/channel/'+s.channel,format:endpoints[0]?.format||'rss',fallbacks:endpoints.length?endpoints.slice(1):[{url:'https://t.me/s/'+s.channel,format:'telegram-web'}]}:s;
        const orders = await require('./rss').loadFeed(fallbackSource);
        if (!this.running || generation !== this.generation) return summary;
        const recent=orders.filter(o=>freshness.isFresh(o));
        let added = 0; for (const order of recent) if (this.ingest(order)) added++;
        summary.added += added;
        const latest=recent.reduce((value,o)=>!value||freshness.timestamp(o)>freshness.timestamp(value)?o.createdAt:value,null)||recent[0]?.createdAt||null;
        if(!isTelegram||!this.nativeHealthy(s.id))this.status(s.id,recent.length?'online':'idle',
          recent.length?`${isTelegram?'Резерв Telegram · ':''}Свежих записей: ${recent.length} · новых подходящих: ${added}${orders.fetchedVia?' · '+new URL(orders.fetchedVia).hostname:''}`:'Источник отвечает, но публикаций с подтверждённой датой за 48 часов нет',
          'public',{lastPublicationAt:latest,freshCount:recent.length,ignoredCount:orders.ignoredCount||0});
        this.next[s.id] = Date.now() + 180000 + Math.random()*60000; delete this.blockedUntil[s.id];
      } catch (error) {
        if (generation !== this.generation) return summary;
        summary.errors++; if(s.type!=='telegram'||!this.nativeHealthy(s.id))this.status(s.id, 'error', error.message);
        const until = Date.now() + Math.max(300000, (error.retryAfter || 0)*1000);
        this.next[s.id] = until;
        if ([403,429].includes(error.status) || error.retryAfter) this.blockedUntil[s.id] = until;
      }
    }
    };
    await Promise.all(Array.from({length:Math.min(3,sources.length)},worker));
    return summary;
  }
}
module.exports = { Engine };
