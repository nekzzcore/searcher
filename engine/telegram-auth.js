const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const { normalizeCredentials } = require('./credentials');
class TelegramAuth extends EventEmitter {
  constructor(dir, credentials, spawnProcess = spawn) {
    super(); this.dir = dir; this.credentials = credentials; this.spawnProcess = spawnProcess;
    this.child = null; this.state = { revision: 0, state: 'idle', message: 'Telegram не подключён через эту форму' }; this.timer = null;
  }
  publish(state, message) { this.state = { revision: this.state.revision+1, state, message }; this.emit('state', this.state); }
  start(input) {
    if (this.child) throw Error('Подключение уже выполняется. Введите код или отмените вход.');
    const credentials = normalizeCredentials(input, this.credentials.read());
    const child = this.spawnProcess(process.env.SEARCHER_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
      [path.join(__dirname, '../python/telegram_engine.py'), '--auth-json', '--data-dir', this.dir,...(input.expectedUsername?['--expected-username',String(input.expectedUsername)]:[])],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    this.child = child; this.publish('connecting', 'Подключаемся к Telegram…');
    let errors = '';
    this.timer = setTimeout(() => { if (this.child === child) { this.publish('error', 'Время входа истекло. Попробуйте ещё раз.'); this.terminate(child); } }, 300000);
    child.stderr.on('data', b => { errors = (errors + b.toString()).slice(-1000); });
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', line => {
      if (this.child !== child) return;
      try {
        const event = JSON.parse(line);
        if (event.type !== 'auth' || !['code', 'password', 'authorized', 'error'].includes(event.state)) return;
        if (event.state === 'authorized') this.credentials.save(credentials);
        this.publish(event.state, String(event.message || '').slice(0, 500));
      } catch { this.publish('error', 'Ошибка ответа модуля Telegram'); this.terminate(child); }
    });
    child.on('error', () => { if (this.child === child) { this.publish('error', 'Python не найден. Укажите SEARCHER_PYTHON в .env.'); this.finish(child); } });
    child.on('close', () => {
      if (this.child !== child) return;
      if (!['authorized', 'error', 'idle'].includes(this.state.state)) this.publish('error', errors.includes('ModuleNotFoundError')
        ? 'Установите Python-зависимости: .venv/bin/pip install -r python/requirements.txt'
        : 'Telegram отключился. Проверьте сеть и повторите вход.');
      this.finish(child);
    });
    child.stdin.write(JSON.stringify(credentials) + '\n'); return this.state;
  }
  submit(value) {
    if (!this.child || !['code', 'password'].includes(this.state.state)) throw Error('Сначала запросите подключение Telegram');
    if (typeof value !== 'string' || !value || value.length > 256) throw Error('Введите код или пароль');
    if (this.state.state === 'code' && !/^\d{4,8}$/.test(value.replace(/\s/g, ''))) throw Error('Введите цифровой код Telegram');
    this.child.stdin.write(JSON.stringify({ value }) + '\n');
    this.publish('connecting', 'Проверяем данные входа…'); return this.state;
  }
  finish(child) { if (this.child !== child) return; clearTimeout(this.timer); this.child = null; this.emit('finished', this.state); }
  terminate(child) { child.kill(); /* Wait for close before reusing the SQLite session. */ }
  cancel() { if (this.child) { this.publish('idle', 'Вход отменён'); this.terminate(this.child); } return this.state; }
}
module.exports = { TelegramAuth };
