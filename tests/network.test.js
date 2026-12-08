const {test}=require('node:test');const assert=require('node:assert/strict');const {EventEmitter}=require('node:events');const {PassThrough}=require('node:stream');const zlib=require('node:zlib');const https=require('node:https');const dns=require('node:dns').promises;const {request}=require('../engine/network');
async function transport(responses,fn){
 const originalRequest=https.request,originalLookup=dns.lookup;const seen=[];
 dns.lookup=async()=>[{address:'8.8.8.8',family:4}];
 https.request=(url,options,callback)=>{
  seen.push(url.href);options.lookup(url.hostname,{all:true},(error,ips)=>{assert.equal(error,null);assert.equal(ips[0].address,'8.8.8.8');});
  const req=new EventEmitter();req.destroy=error=>{if(error)req.emit('error',error);req.emit('close');};
  req.end=()=>setImmediate(()=>{const item=responses.shift();const response=new PassThrough();response.statusCode=item.status;response.headers=item.headers||{};callback(response);response.end(item.body||'');setImmediate(()=>req.emit('close'));});return req;
 };
 try{await fn(seen);}finally{https.request=originalRequest;dns.lookup=originalLookup;}
}
test('HTTPS transport follows validated redirects and decodes bounded gzip',async()=>{
 await transport([{status:302,headers:{location:'https://second.test/rss'}},{status:200,headers:{'content-encoding':'gzip'},body:zlib.gzipSync('<rss><channel/></rss>')}],async seen=>{
  assert.equal(await request('https://first.test/rss'),'<rss><channel/></rss>');assert.deepEqual(seen,['https://first.test/rss','https://second.test/rss']);
 });
});
test('HTTPS transport decodes feed charset instead of corrupting Cyrillic text',async()=>{
 await transport([{status:200,headers:{'content-type':'application/xml; charset=windows-1251'},body:Buffer.from([0xcf,0xf0,0xe8,0xe2,0xe5,0xf2])}],async()=>assert.equal(await request('https://encoding.test/rss'),'Привет'));
});
test('HTTPS redirects cannot target local addresses',async()=>{
 await transport([{status:302,headers:{location:'https://127.0.0.1/private'}}],async seen=>{await assert.rejects(()=>request('https://public.test/rss'),/Локальные/);assert.equal(seen.length,1);});
});
