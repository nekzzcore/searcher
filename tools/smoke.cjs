// Optional UI smoke test. Install playwright separately; no dependency for normal startup.
const { _electron:electron }=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-ui-'));let app;
 const {SQLiteStore}=require('../engine/sqlite-store');const {normalizeOrder}=require('../engine/model');
 const seeded=new SQLiteStore(dir);seeded.add(normalizeOrder({description:'Нужен Python бот для записи',url:'https://t.me/ui_smoke/1',createdAt:new Date().toISOString(),source:'Smoke test',sourceId:'smoke'}));seeded.close();
 try{
  app=await electron.launch({executablePath:process.env.ELECTRON_BINARY||undefined,args:[...(process.env.SEARCHER_TEST_NO_SANDBOX?['--no-sandbox']:[]),path.resolve(__dirname,'..')],env:{...process.env,SEARCHER_DATA_DIR:dir},timeout:30000});
  const page=await app.firstWindow();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForSelector('#force-fetch');await page.waitForSelector('.order-card');
  assert.match(await page.locator('#daemon-status').textContent(),/Не запущен/);
  const version=await page.evaluate(()=>window.searcher.runtime());assert.equal(version.protocol,10);
  assert.equal(await page.locator('#demo-load, #mode-banner').count(),0);
  await page.click('#settings-open');await page.fill('#portfolio','https://example.com/portfolio');await page.click('#settings-form button[type="submit"]');
  const sourceCount=await page.locator('.source-row').count();
  await page.click('#source-add');await page.fill('#source-name','Test Feed');await page.selectOption('#source-type','rss');await page.fill('#source-value','https://example.com/feed.xml');await page.click('#source-form button[type="submit"]');
  assert.equal(await page.locator('.source-row').count(),sourceCount+1);
  await page.locator('.source-row').last().locator('[data-remove-source]').click();
  assert.equal(await page.locator('.source-row').count(),sourceCount);
  await page.screenshot({path:path.resolve(__dirname,'../artifacts/searcher-desktop.png'),fullPage:true});
  assert.deepEqual(errors,[]);
  const db=new SQLiteStore(dir);const saved=db.data;db.close();
  assert.equal(saved.settings.portfolio,'https://example.com/portfolio');assert.ok(saved.orders.every(o=>!o.demo));
  console.log('UI smoke passed: IPC protocol, settings, source management, persistence and absence of synthetic mode.');
 }finally{if(app)await app.close();fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
