const fs = require('node:fs');
const path = require('node:path');
function normalizeCredentials(input, previous = {}) {
  const apiId = String(input.apiId || '').trim();
  const apiHash = String(input.apiHash || (apiId === String(previous.apiId) ? previous.apiHash || '' : '')).trim();
  const phone = String(input.phone || '').replace(/[\s()-]/g, '');
  if (!/^[1-9]\d{3,11}$/.test(apiId)) throw Error('API_ID должен быть положительным числом с my.telegram.org');
  if (!/^[a-f\d]{32}$/i.test(apiHash)) throw Error('API_HASH должен содержать 32 шестнадцатеричных символа');
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw Error('Введите телефон в международном формате: +79991234567');
  return { apiId, apiHash, phone };
}
class Credentials {
  constructor(dir) { this.file = path.join(dir, 'telegram-credentials.json'); }
  read() {
    if (fs.existsSync(this.file)) return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    return { apiId: process.env.TG_API_ID || '', apiHash: process.env.TG_API_HASH || '', phone: process.env.TG_PHONE || '' };
  }
  info() { const c = this.read(); return { apiId: String(c.apiId || ''), phone: c.phone || '', configured: Boolean(c.apiId && c.apiHash) }; }
  save(value) {
    const temp = this.file + '.tmp';
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 }); fs.chmodSync(temp, 0o600); fs.renameSync(temp, this.file);
  }
}
module.exports = { Credentials, normalizeCredentials };
