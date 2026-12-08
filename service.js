// Independent process: closing Electron never stops this service.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
require('./engine/env').loadEnv(path.join(__dirname, '.env'));
const { SQLiteStore } = require('./engine/sqlite-store');
const { Engine } = require('./engine/engine');
const { Credentials, normalizeCredentials } = require('./engine/credentials');
const { TelegramAuth } = require('./engine/telegram-auth');
const { DaemonClient, socketPath } = require('./engine/daemon-client');

async function startService({ dir = process.env.SEARCHER_DATA_DIR || path.join(os.homedir(), '.searcher'),
  EngineClass = Engine, AuthClass = TelegramAuth, pollInterval = 60000, transport = net } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  // Probe a pre-existing socket before removing it. Never unlink a live daemon.
  if (fs.existsSync(socketPath(dir))) {
    let alive = false;
    try { await new DaemonClient(dir, transport).request('ping', null, 3000); alive = true; } catch (error) {
      if (!/недоступен/.test(error.message)) throw Error('Сокет занят: существующий сервис не отвечает');
    }
    if (alive) throw Error('Фоновый сервис Searcher уже запущен');
    fs.unlinkSync(socketPath(dir));
  }
  let store, engine, auth, credentials, heartbeatTimer, pollTimer, stopping = false, closed = false, authStarting = false;
  const sockets = new Set();
  const server = transport.createServer(socket => {
    socket.setEncoding('utf8');
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    socket.setTimeout(125000, () => socket.destroy());
    socket.on('error', () => {});
    let buffer = '', received = false;
    socket.on('data', async chunk => {
      if (received) return;
      buffer += chunk.toString();
      if (buffer.length > 65536) return socket.destroy();
      if (!buffer.includes('\n')) return;
      received = true;
      try {
        if (!engine || stopping) throw Error('Сервис запускается или останавливается');
        const { action, data } = JSON.parse(buffer.split('\n')[0]);
        const result = await command(action, data);
        socket.end(JSON.stringify({ ok: true, result }) + '\n');
      } catch (error) { socket.end(JSON.stringify({ ok: false, error: error.message }) + '\n'); }
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath(dir), resolve); });
  fs.chmodSync(socketPath(dir), 0o600);
  function publish(state = stopping ? 'stopped' : 'ready') {
    if (!store || closed) return;
    store.setMeta('daemon', { pid: process.pid, state, heartbeatAt: new Date().toISOString(),
      running: Boolean(engine?.running), statuses: engine?.statuses || {},
      telegram: { ...credentials?.info(), ...auth?.state }, pollIntervalMs: pollInterval });
  }
  async function command(action, data) {
    switch (action) {
      case 'ping': return { pid: process.pid };
      case 'run':
        if (typeof data !== 'boolean') throw Error('Неверное значение');
        store.setMeta('radarEnabled', data);
        data ? engine.start(true) : engine.stop(); publish(); return engine.running;
      case 'forceFetch': {
        store.setMeta('radarEnabled', true);
        const result = await engine.forceFetch(); publish(); return result;
      }
      case 'settingsChanged':
        if (data?.sources && engine.running) engine.restart();
        publish(); return true;
      case 'telegramStart':
        normalizeCredentials(data, credentials.read());
        if (authStarting || auth.child) throw Error('Вход уже выполняется');
        authStarting = true;
        try { await engine.suspendTelegram(); return auth.start({ ...data, expectedUsername: store.data.settings.telegramUsername }); }
        catch (error) { if (!auth.child) engine.resumeTelegram(); throw error; }
        finally { authStarting = false; publish(); }
      case 'telegramSubmit': { const result = auth.submit(data); publish(); return result; }
      case 'telegramCancel': { const result = auth.cancel(); publish(); return result; }
      default: throw Error('Неизвестная команда сервиса');
    }
  }
  async function stop() {
    if (stopping) return;
    stopping = true; clearInterval(heartbeatTimer); clearInterval(pollTimer);
    engine?.stop(); auth?.cancel();
    publish('stopped');
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
    await engine?.telegramDrain;
    // A network pass may still be resolving DNS: generation prevents any later writes.
    await engine?.polling?.promise.catch(() => {});
    closed = true; store?.close();
  }
  try {
    store = new SQLiteStore(dir); store.pruneExpired();
    credentials = new Credentials(dir); engine = new EngineClass(store, dir, { managedPolling: true });
    auth = new AuthClass(dir, credentials);
    engine.on('status', () => publish()); engine.on('running', () => publish());
    auth.on('state', () => publish()); auth.on('finished', () => { if (!stopping) engine.resumeTelegram(); publish(); });
    const tick = async () => {
      if (stopping) return;
      try {
        store.pruneExpired();
        if (engine.running) { await engine.telegram(); await engine.forceFetch(); }
        publish();
      } catch (error) { console.error('Ошибка фонового опроса:', error.message); }
    };
    heartbeatTimer = setInterval(() => { try { publish(); } catch (error) { console.error('Ошибка SQLite:', error.message); } }, 5000);
    pollTimer = setInterval(() => void tick(), pollInterval);
    if (store.getMeta('radarEnabled', true)) engine.start(true);
    publish();
    console.log(`Searcher daemon: ${store.file}; интервал ${pollInterval / 1000} с; только последние 48 часов`);
    return { stop, store, engine, server, tick };
  } catch (error) { await stop(); throw error; }
}

if (require.main === module) {
  startService().then(service => {
    let quitting = false;
    const quit = async () => { if (quitting) return; quitting = true; await service.stop(); };
    process.on('SIGTERM', () => void quit()); process.on('SIGINT', () => void quit());
  }).catch(error => { console.error('Searcher daemon:', error.message); process.exitCode = 1; });
}
module.exports = { startService };
