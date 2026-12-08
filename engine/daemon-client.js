const net = require('node:net');
const path = require('node:path');
const socketPath = dir => path.join(dir, 'daemon.sock');
function daemonState(saved) {
  const age = Date.now() - Date.parse(saved?.heartbeatAt);
  const active = Boolean(saved && saved.state === 'ready' && age >= 0 && age < 20000);
  return { ...saved, active };
}
class DaemonClient {
  constructor(dir, transport = net) { this.socket = socketPath(dir); this.transport = transport; }
  request(action, data, timeout = 120000) {
    return new Promise((resolve, reject) => {
      const socket = this.transport.createConnection(this.socket); let buffer = '', done = false;
      socket.setEncoding('utf8');
      const finish = (error, result) => { if (done) return; done = true; socket.destroy(); error ? reject(error) : resolve(result); };
      socket.setTimeout(timeout, () => finish(Error('Фоновый сервис не ответил вовремя')));
      socket.on('connect', () => socket.write(JSON.stringify({ action, data }) + '\n'));
      socket.on('error', () => finish(Error('Фоновый сервис недоступен. Запустите: systemctl --user start searcher-daemon (или npm run daemon)')));
      socket.on('end', () => { if (!done) finish(Error('Фоновый сервис закрыл соединение')); });
      socket.on('data', chunk => {
        buffer += chunk.toString();
        if (buffer.length > 1024 * 1024) return finish(Error('Слишком большой ответ сервиса'));
        if (!buffer.includes('\n')) return;
        try { const reply = JSON.parse(buffer.split('\n')[0]); finish(reply.ok ? null : Error(reply.error), reply.result); }
        catch (error) { finish(error); }
      });
    });
  }
}
module.exports = { DaemonClient, daemonState, socketPath };
