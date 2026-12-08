const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const vm=require('node:vm');const {EventEmitter}=require('node:events');const {createRequire}=require('node:module');
test('actual main registers forceFetch before window and returns complete order snapshot; rejects subframes',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-ipc-'));const handlers=new Map();const app=new EventEmitter();let window,daemon,created=false;
 Object.assign(app,{requestSingleInstanceLock:()=>true,whenReady:()=>Promise.resolve(),getPath:()=>dir,getVersion:()=> '1.2.0',quit:()=>{},relaunch:()=>{}});
 class MockDaemon {constructor(dir){this.dir=dir;this.calls=[];daemon=this;}async request(action){this.calls.push(action);if(action!=='forceFetch')return true;const {SQLiteStore}=require('../engine/sqlite-store');const db=new SQLiteStore(this.dir);db.add({id:'real-source-test',description:'Нужен бот Python',url:'https://t.me/test/1',createdAt:new Date().toISOString()});db.setMeta('daemon',{state:'ready',heartbeatAt:new Date().toISOString(),running:true,statuses:{}});db.close();return {checked:1,added:1,errors:0,skipped:0};}}
 class Window extends EventEmitter{constructor(){super();assert.ok(handlers.has('searcher:forceFetch'));this.webContents=new EventEmitter();Object.assign(this.webContents,{mainFrame:{},session:{setPermissionRequestHandler(){}},setWindowOpenHandler(){},send(){}});window=this;created=true;}isDestroyed(){return false;}loadURL(){}}
 const root=path.resolve(__dirname,'..');const requireHere=createRequire(path.join(root,'main.js'));const previous=process.env.SEARCHER_DATA_DIR;process.env.SEARCHER_DATA_DIR=dir;
 const errors=[],copied=[],opened=[];
 const {SQLiteStore}=require('../engine/sqlite-store');const seeded=new SQLiteStore(dir);
 seeded.add({id:'cached',description:'Нужен Python скрипт',url:'https://t.me/test/100',createdAt:new Date(Date.now()-1000).toISOString()});seeded.close();
 try{
  vm.runInNewContext(fs.readFileSync(path.join(root,'main.js'),'utf8'),{require:name=>name==='electron'?{app,BrowserWindow:Window,clipboard:{writeText:text=>copied.push(text)},shell:{openExternal:async url=>opened.push(url)},ipcMain:{handle:(name,fn)=>{assert.ok(!handlers.has(name));handlers.set(name,fn);}},dialog:{showErrorBox:(_title,message)=>errors.push(message)}}:name==='./engine/daemon-client'?{...requireHere(name),DaemonClient:MockDaemon}:requireHere(name),__dirname:root,process,console,setInterval,clearInterval});
  await new Promise(r=>setImmediate(r));assert.deepEqual(errors,[]);assert.equal(created,true);assert.ok(!handlers.has('searcher:demo'));assert.ok(!handlers.has('searcher:clearDemo'));
  const event={sender:window.webContents,senderFrame:window.webContents.mainFrame};assert.equal(daemon.calls.length,0);const cached=await handlers.get('searcher:state')(event);assert.equal(cached.autoStart,false);assert.equal(cached.orders[0].id,'cached');assert.equal(daemon.calls.length,0);const result=await handlers.get('searcher:forceFetch')(event);
  assert.equal(result.added,1);assert.equal(result.orders[0].id,'real-source-test');assert.equal(result.running,true);
  await assert.rejects(()=>handlers.get('searcher:forceFetch')({...event,senderFrame:{}}),/Недопустимый/);
  assert.equal((await handlers.get('searcher:runtime')(event)).protocol,10);
  const reply=await handlers.get('searcher:proposal')(event,'real-source-test',{strategy:'demo',price:'19 000 ₽'});
  assert.match(reply,/19 000 ₽/);assert.doesNotMatch(reply,/4 500/);
  await handlers.get('searcher:open')(event,'https://t.me/test/1');assert.equal(opened[0],'https://t.me/test/1');
  await assert.rejects(()=>handlers.get('searcher:open')(event,'javascript:alert(1)'),/HTTPS/);
  const longSpec='Полное ТЗ\n'+'Python скрипт\n'.repeat(6000);
  assert.equal(await handlers.get('searcher:copy')(event,longSpec),true);assert.equal(copied[0],longSpec);
 }finally{app.emit('before-quit');assert.equal(daemon?.calls.includes('stop'),false);if(previous===undefined)delete process.env.SEARCHER_DATA_DIR;else process.env.SEARCHER_DATA_DIR=previous;fs.rmSync(dir,{recursive:true,force:true});}
});
