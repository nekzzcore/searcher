const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {loadEnv}=require('../engine/env');const {generate}=require('../engine/copilot');const {normalizeOrder}=require('../engine/model');
test('environment loading preserves explicit values and never evaluates input',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'searcher-env-'));const key='SEARCHER_TEST_ENV';const old=process.env[key];
 try{
  const file=path.join(dir,'.env');fs.writeFileSync(file,'SEARCHER_TEST_ENV="literal $(command)"\n');delete process.env[key];loadEnv(file);
  assert.equal(process.env[key],'literal $(command)');process.env[key]='existing';loadEnv(file);assert.equal(process.env[key],'existing');
 }finally{if(old===undefined)delete process.env[key];else process.env[key]=old;fs.rmSync(dir,{recursive:true,force:true});}
});
test('local template and optional Ollama return distinct validated results',async()=>{
 const old=process.env.SEARCHER_AI_MODEL;const original=global.fetch;
 const order=normalizeOrder({text:'Нужен бот Aiogram',url:'https://example.com/job'});
 try{
  delete process.env.SEARCHER_AI_MODEL;assert.match(await generate(order,''),/Aiogram/);
  process.env.SEARCHER_AI_MODEL='test-model';
  global.fetch=async(url,options)=>{assert.equal(url,'http://127.0.0.1:11434/api/generate');const data=JSON.parse(options.body);assert.equal(data.stream,false);assert.match(data.prompt,/<order>/);return {ok:true,json:async()=>({response:'Тестовый отклик'})};};
  assert.equal(await generate(order,''),'Тестовый отклик');
  global.fetch=async()=>({ok:false,status:503});await assert.rejects(()=>generate(order,''),/503/);
 }finally{global.fetch=original;if(old===undefined)delete process.env.SEARCHER_AI_MODEL;else process.env.SEARCHER_AI_MODEL=old;}
});
