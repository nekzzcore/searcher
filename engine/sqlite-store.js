const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { defaults } = require('./store');
const freshness = require('./freshness');
const orderText = require('./order-text');

// The same public Telegram post can arrive through Telethon, RSSHub and t.me/s.
function postKey(order) {
  try {
    const url = new URL(order.url);
    const telegram = /^(?:www\.)?(?:t\.me|telegram\.me)$/i.test(url.hostname)
      && url.pathname.match(/^\/(?:s\/)?([\w]+)\/(\d+)\/?$/);
    if (telegram) return `telegram:${telegram[1].toLowerCase()}:${telegram[2]}`;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|ref$)/i.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch { return `${order.sourceId || 'unknown'}:${order.id}`; }
}

class SQLiteStore {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.file = path.join(dir, 'searcher.db');
    this.db = new DatabaseSync(this.file);
    fs.chmodSync(this.file, 0o600);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY, post_key TEXT NOT NULL UNIQUE, published_ms INTEGER NOT NULL,
        description TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS orders_published ON orders(published_ms DESC);
      CREATE TABLE IF NOT EXISTS history (seq INTEGER PRIMARY KEY, order_id TEXT, action TEXT NOT NULL, at TEXT NOT NULL);`);
    this.transaction(() => {
      if (!this.db.prepare('PRAGMA table_info(orders)').all().some(c => c.name === 'description')) {
        this.db.exec("ALTER TABLE orders ADD COLUMN description TEXT NOT NULL DEFAULT ''");
        this.db.exec("UPDATE orders SET description=COALESCE(json_extract(payload,'$.description'),json_extract(payload,'$.text'),'')");
      }
      // Keep compatibility with an older process still writing the JSON payload.
      // Neither SQLite TEXT nor these triggers shorten the original content.
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS orders_description_insert AFTER INSERT ON orders
        WHEN NEW.description IS NOT COALESCE(json_extract(NEW.payload,'$.description'),json_extract(NEW.payload,'$.text'),'')
        BEGIN UPDATE orders SET description=COALESCE(json_extract(NEW.payload,'$.description'),json_extract(NEW.payload,'$.text'),'') WHERE id=NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS orders_description_update AFTER UPDATE OF payload ON orders
        WHEN NEW.description IS NOT COALESCE(json_extract(NEW.payload,'$.description'),json_extract(NEW.payload,'$.text'),'')
        BEGIN UPDATE orders SET description=COALESCE(json_extract(NEW.payload,'$.description'),json_extract(NEW.payload,'$.text'),'') WHERE id=NEW.id; END;
      `);
    });
    this.transaction(() => {
      if (this.getMeta('initialized', false)) return;
      const legacy = path.join(dir, 'searcher.json');
      let saved = defaults();
      if (fs.existsSync(legacy)) {
        const parsed = JSON.parse(fs.readFileSync(legacy, 'utf8'));
        if (!Array.isArray(parsed.orders) || !parsed.settings) throw Error('Неверный формат searcher.json; миграция отменена');
        saved = { ...saved, ...parsed, settings: { ...saved.settings, ...parsed.settings } };
      }
      delete saved.settings.demoPrice;
      this.setMeta('settings', saved.settings);
      this.setMeta('geocache', saved.geocache || {});
      for (const order of saved.orders) if (!order.demo && !String(order.sourceId).startsWith('demo:')) this.add(order);
      for (const item of (saved.history || []).slice(0, 1000).reverse())
        if (this.db.prepare('SELECT 1 FROM orders WHERE id=?').get(item.id)) this.record(item.action, item.id, item.at);
      this.setMeta('initialized', { version: 1, at: new Date().toISOString(), importedFrom: fs.existsSync(legacy) ? legacy : null });
    });
    // A proposal price belongs to its order, never to all clients globally.
    this.transaction(() => {
      const settings = this.getMeta('settings');
      if (Object.hasOwn(settings, 'demoPrice')) {
        delete settings.demoPrice;
        this.setMeta('settings', settings);
      }
    });
  }
  transaction(fn) {
    if (this.inTransaction) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.inTransaction = true;
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
    finally { this.inTransaction = false; }
  }
  getMeta(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key);
    return row ? JSON.parse(row.value) : fallback;
  }
  setMeta(key, value) {
    this.db.prepare('INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
    return value;
  }
  get data() {
    const now = Date.now();
    return { version: 7, settings: this.getMeta('settings', defaults().settings),
      orders: this.db.prepare('SELECT payload,description FROM orders WHERE published_ms BETWEEN ? AND ? ORDER BY published_ms DESC').all(now - freshness.WINDOW_MS, now).map(row => ({...JSON.parse(row.payload),description:row.description,text:row.description})),
      history: this.db.prepare('SELECT order_id AS id,action,at FROM history ORDER BY seq DESC LIMIT 1000').all(),
      geocache: this.getMeta('geocache', {}) };
  }
  add(order) {
    if (!freshness.isFresh(order)) return false;
    const key = postKey(order);
    const existingRow = this.db.prepare('SELECT payload,description FROM orders WHERE post_key=? OR id=? LIMIT 1').get(key, order.id);
    const description = orderText.description(order);
    if (existingRow) {
      const existing = {...JSON.parse(existingRow.payload),description:existingRow.description};
      const native = order.contentSource === 'telegram-native';
      if ((existing.contentSource !== 'telegram-native' || native)
        && description !== orderText.description(existing) && (native || description.length >= orderText.description(existing).length)) {
        // Read and update under a write lock so a concurrent favorite is never lost.
        this.update(existing.id, current => {
          const client = { ...current.client };
          for (const [k, value] of Object.entries(order.client || {})) if (value && (!Array.isArray(value) || value.length)) client[k] = value;
          return { ...order, id: current.id, description, text: description, client, starred: current.starred, status: current.status };
        });
      }
      return false;
    }
    const value = { ...order, description, text: description };
    const result = this.db.prepare('INSERT OR IGNORE INTO orders(id,post_key,published_ms,description,payload) VALUES(?,?,?,?,?)')
      .run(value.id, key, freshness.timestamp(value), description, JSON.stringify(value));
    return result.changes > 0;
  }
  update(id, patch) {
    const apply = () => {
      const row = this.db.prepare('SELECT payload,description FROM orders WHERE id=?').get(id);
      if (!row) throw Error('Заказ не найден');
      const current = {...JSON.parse(row.payload),description:row.description,text:row.description};
      const value = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) };
      value.description=orderText.description(value);value.text=value.description;
      if (!freshness.isFresh(value)) throw Error('Заказ старше 48 часов');
      this.db.prepare('UPDATE orders SET payload=?,description=?,published_ms=? WHERE id=?').run(JSON.stringify(value), value.description, freshness.timestamp(value), id);
      return value;
    };
    return this.transaction(apply);
  }
  pruneExpired(now = Date.now()) {
    return this.transaction(() => {
      const ids = this.db.prepare('SELECT id FROM orders WHERE published_ms<? OR published_ms>?').all(now - freshness.WINDOW_MS, now).map(row => row.id);
      this.db.prepare('DELETE FROM history WHERE order_id IN (SELECT id FROM orders WHERE published_ms<? OR published_ms>?)').run(now - freshness.WINDOW_MS, now);
      this.db.prepare('DELETE FROM orders WHERE published_ms<? OR published_ms>?').run(now - freshness.WINDOW_MS, now);
      return ids;
    });
  }
  record(action, id, at = new Date().toISOString()) {
    this.db.prepare('INSERT INTO history(order_id,action,at) VALUES(?,?,?)').run(id, action, at);
    this.db.exec('DELETE FROM history WHERE seq NOT IN (SELECT seq FROM history ORDER BY seq DESC LIMIT 1000)');
  }
  close() { this.db.close(); }
}
module.exports = { SQLiteStore, postKey };
