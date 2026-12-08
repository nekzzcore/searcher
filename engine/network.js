const dns=require('node:dns').promises;
const net=require('node:net');
const https=require('node:https');
const zlib=require('node:zlib');
function publicAddress(ip){
 if(net.isIP(ip)===4){
  const [a,b,c]=ip.split('.').map(Number);
  return !(a===0||a===10||a===127||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a>=224
    ||a===192&&b===0&&(c===0||c===2)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
 }
 return net.isIP(ip)===6&&/^[23]/i.test(ip)&&!/^2001:db8:/i.test(ip);
}
async function resolvePublic(url){
 const u=new URL(url);
 if(u.protocol!=='https:'||u.username||u.password||(u.port&&u.port!=='443'))throw Error('Нужен публичный HTTPS URL без авторизации');
 const host=u.hostname.replace(/^\[|\]$/g,'');
 let dnsTimer;
 const addresses=net.isIP(host)?[{address:host,family:net.isIP(host)}]:await Promise.race([dns.lookup(host,{all:true}),new Promise((_,reject)=>{dnsTimer=setTimeout(()=>reject(Error('DNS lookup timeout')),6000);})]).finally(()=>clearTimeout(dnsTimer));
 if(!addresses.length||addresses.some(a=>!publicAddress(a.address)))throw Error('Локальные и служебные адреса недоступны');
 return {url:u,addresses};
}
async function validatePublic(url){return (await resolvePublic(url)).url;}
async function request(url,headers={},maxBytes=2_000_000,redirects=0){
 const resolved=await resolvePublic(url);
 return new Promise((resolve,reject)=>{
  // Pin the validated addresses for this request to avoid a second DNS lookup/rebinding.
  const req=https.request(resolved.url,{method:'GET',agent:false,
   lookup:(_host,options,callback)=>options?.all?callback(null,resolved.addresses):callback(null,resolved.addresses[0].address,resolved.addresses[0].family),
   headers:{'User-Agent':'Searcher/1.2 (public freelance feed reader)','Accept-Encoding':'gzip, deflate, br',Accept:'text/html, application/json, application/xml',...headers}},response=>{
    const status=response.statusCode;
    if([301,302,303,307,308].includes(status)&&response.headers.location){
     response.resume();
     if(redirects>=3){reject(Error('Слишком много перенаправлений'));req.destroy();return;}
     const target=new URL(response.headers.location,resolved.url).href;
     // Every hop re-validates public HTTPS and pins the resolved destination.
     request(target,headers,maxBytes,redirects+1).then(resolve,reject);return;
    }
    if(status<200||status>=300){
     response.resume();const error=Error(`HTTP ${status}${status>=300&&status<400?' · перенаправления отключены':''}`);error.status=status;
     const retry=response.headers['retry-after'];
     error.retryAfter=Math.min(86400,Math.max(300,Number(retry)||(Date.parse(retry)-Date.now())/1000||300));
     reject(error);req.destroy();return;
    }
    let size=0;const parts=[];
    response.on('data',chunk=>{size+=chunk.length;if(size>maxBytes){req.destroy(Error('Ответ превышает допустимый размер'));return;}parts.push(chunk);});
    response.on('end',()=>{try{
      let data=Buffer.concat(parts);const encoding=response.headers['content-encoding'];
      const options={maxOutputLength:maxBytes};
      if(encoding==='gzip')data=zlib.gunzipSync(data,options);else if(encoding==='deflate')data=zlib.inflateSync(data,options);else if(encoding==='br')data=zlib.brotliDecompressSync(data,options);
      if(data.length>maxBytes)throw Error('Распакованный ответ превышает допустимый размер');
      const charset=String(response.headers['content-type']||'').match(/charset=["']?([\w-]+)/i)?.[1]||data.subarray(0,200).toString('ascii').match(/<\?xml[^>]*encoding=["']([^"']+)/i)?.[1]||'utf-8';
      resolve(new TextDecoder(charset).decode(data));
     }catch(error){reject(error);}});response.on('error',reject);
   });
  const timer=setTimeout(()=>req.destroy(Error('Время запроса истекло')),10000);
  req.on('close',()=>clearTimeout(timer));req.on('error',reject);req.end();
 });
}
module.exports={publicAddress,validatePublic,request};
