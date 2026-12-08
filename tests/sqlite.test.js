const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {SQLiteStore,postKey}=require('../engine/sqlite-store');
const {defaults}=require('../engine/store');const {normalizeOrder}=require('../engine/model');
const fresh=(id='1',extra={})=>normalizeOrder({description:'Нужен Python бот\n'+('Полное ТЗ\n'.repeat(2000)),url:'https://t.me/SomeChannel/'+id,sourceId:'tg:test',source:'Test',createdAt:new Date().toISOString(),...extra});
function temp(){return fs.mkdtempSync(path.join(os.tmpdir(),'searcher-sqlite-'));}
test('SQLite imports legacy once, preserves full text, filters old records and keeps settings/history',()=>{
 const dir=temp();let db;
 try{const data=defaults();const order={...fresh(),starred:true,status:'working'};data.settings.minBudget=5000;data.orders=[order,fresh('2',{createdAt:new Date(Date.now()-49*3600000).toISOString()})];data.history=[{id:order.id,action:'update',at:new Date().toISOString()}];
 fs.writeFileSync(path.join(dir,'searcher.json'),JSON.stringify(data));db=new SQLiteStore(dir);
 assert.equal(db.data.orders.length,1);assert.equal(db.data.orders[0].description,order.description);assert.equal(db.data.orders[0].starred,true);assert.equal(db.data.settings.minBudget,5000);assert.equal(db.data.history.length,1);
 assert.equal(db.db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');db.close();db=null;
 data.orders=[];fs.writeFileSync(path.join(dir,'searcher.json'),JSON.stringify(data));db=new SQLiteStore(dir);assert.equal(db.data.orders.length,1);
 }finally{db?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('two SQLite connections see inserts and preserve favorite/status during native content upgrade',()=>{
 const dir=temp();let daemon,ui;
 try{daemon=new SQLiteStore(dir);ui=new SQLiteStore(dir);const order=fresh();assert.equal(daemon.add(order),true);assert.equal(ui.data.orders.length,1);
 ui.update(order.id,{starred:true,status:'working'});
 const native=fresh('1',{description:order.description+'\nКонтакты: @owner',contentSource:'telegram-native',url:'https://t.me/s/somechannel/1'});
 assert.equal(postKey(order),postKey(native));assert.equal(daemon.add(native),false);
 const saved=ui.data.orders[0];assert.equal(saved.id,order.id);assert.equal(saved.description,native.description);assert.equal(saved.starred,true);assert.equal(saved.status,'working');
 ui.setMeta('settings',{...ui.data.settings,minBudget:10000});daemon.setMeta('daemon',{state:'ready'});assert.equal(daemon.data.settings.minBudget,10000);
 assert.equal(daemon.add(fresh('old',{createdAt:new Date(Date.now()-49*3600000).toISOString()})),false);
 assert.equal(daemon.pruneExpired(Date.now()+49*3600000).length,1);assert.equal(ui.data.orders.length,0);
 }finally{ui?.close();daemon?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('old payload-only SQLite migrates to unlimited description TEXT and remains compatible with old writers',()=>{
 const dir=temp();let store,old;
 try{
 const {DatabaseSync}=require('node:sqlite');old=new DatabaseSync(path.join(dir,'searcher.db'));
 old.exec('CREATE TABLE orders(id TEXT PRIMARY KEY,post_key TEXT UNIQUE NOT NULL,published_ms INTEGER NOT NULL,payload TEXT NOT NULL)');
 const original='Нужен Python бот\n'+'Длинная строка ТЗ без сокращения\n'.repeat(50000)+'ФИНАЛЬНЫЙ КОНТАКТ';
 const order=fresh('big',{description:original});order.starred=true;old.prepare('INSERT INTO orders VALUES(?,?,?,?)').run(order.id,postKey(order),Date.parse(order.createdAt),JSON.stringify(order));
 store=new SQLiteStore(dir);const column=store.db.prepare('PRAGMA table_info(orders)').all().find(c=>c.name==='description');assert.equal(column.type,'TEXT');
 assert.equal(store.db.prepare('SELECT description FROM orders WHERE id=?').get(order.id).description,original);assert.equal(store.data.orders[0].description,original);
 const upgraded=original+'\nЕЩЁ ОДНА СКРЫТАЯ ССЫЛКА https://example.test/hidden';
 old.prepare('UPDATE orders SET payload=? WHERE id=?').run(JSON.stringify({...order,description:upgraded,text:upgraded}),order.id);
 assert.equal(store.data.orders[0].description,upgraded);store.update(order.id,{status:'working'});assert.equal(store.data.orders[0].starred,true);assert.equal(store.db.prepare('SELECT description FROM orders').get().description,upgraded);
 const next=fresh('new',{description:upgraded});assert.equal(store.add(next),true);assert.equal(store.db.prepare('SELECT description FROM orders WHERE id=?').get(next.id).description,upgraded);
 }finally{old?.close();store?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
