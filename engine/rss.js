const network=require('./network');
const freshness=require('./freshness');
const {parseFeed,parseJSONFeed,parseTelegram}=require('./feed-parser');
const blocks=new Map();
const hostBlocks=new Map();
const hostTimes=new Map();
const sharedRequests=new Map();
const recentBodies=new Map();
async function sharedBody(url){
 const cached=recentBodies.get(url);if(cached&&cached.expires>Date.now())return cached.body;
 if(sharedRequests.has(url))return sharedRequests.get(url);
 const promise=(async()=>{await pace(url);if((hostBlocks.get(new URL(url).hostname)||0)>Date.now())throw Object.assign(Error('Ограничение частоты запросов сервера'),{status:429,retryAfter:Math.ceil((hostBlocks.get(new URL(url).hostname)-Date.now())/1000)});const body=await network.request(url,{Accept:'application/rss+xml, application/atom+xml, application/feed+json, application/json, text/html'});recentBodies.set(url,{body,expires:Date.now()+5000});if(recentBodies.size>32)recentBodies.delete(recentBodies.keys().next().value);return body;})();
 sharedRequests.set(url,promise);try{return await promise;}finally{sharedRequests.delete(url);}
}
async function pace(url){const host=new URL(url).hostname;const now=Date.now();const at=Math.max(now,hostTimes.get(host)||0);hostTimes.set(host,at+2500);if(at>now)await new Promise(r=>setTimeout(r,at-now));}
async function loadFeed(source){
 const endpoints=[{url:source.url,format:source.format||'rss'},...(source.fallbacks||[])];
 const errors=[];let earliest=Infinity,emptyResult=null;
 for(const endpoint of endpoints){
  const host=new URL(endpoint.url).hostname;
  const blocked=Math.max(blocks.get(endpoint.url)||0,hostBlocks.get(host)||0);
  if(blocked>Date.now()){earliest=Math.min(earliest,blocked);errors.push(new URL(endpoint.url).hostname+': ограничение сервера');continue;}
  try{
   if((hostBlocks.get(host)||0)>Date.now())throw Object.assign(Error('Ограничение частоты запросов сервера'),{status:429,retryAfter:Math.ceil((hostBlocks.get(host)-Date.now())/1000)});
   const body=await sharedBody(endpoint.url);
   const parser=endpoint.format==='telegram-web'?parseTelegram:endpoint.format==='jsonfeed'||/^\s*\{/.test(body)?parseJSONFeed:parseFeed;
   const parsed=parser(body,{...source,url:endpoint.url});
   const orders=parsed.filter(o=>freshness.isFresh(o));
   Object.defineProperties(orders,{fetchedVia:{value:endpoint.url},receivedCount:{value:parsed.length},ignoredCount:{value:parsed.length-orders.length},lastPublicationAt:{value:orders.reduce((latest,o)=>!latest||freshness.timestamp(o)>freshness.timestamp(latest)?o.createdAt:latest,null)||orders[0]?.createdAt||null}});
   if(orders.length)return orders;emptyResult=orders;
  }catch(error){
   errors.push(new URL(endpoint.url).hostname+': '+error.message);
   if([403,429].includes(error.status)){
    const until=Date.now()+Math.max(300000,(error.retryAfter||300)*1000);blocks.set(endpoint.url,until);if(error.status===429)hostBlocks.set(host,until);earliest=Math.min(earliest,until);
   }
  }
 }
 if(emptyResult)return emptyResult;
 const error=Error('Источники недоступны: '+errors.join(' · '));
 if(endpoints.every(e=>Math.max(blocks.get(e.url)||0,hostBlocks.get(new URL(e.url).hostname)||0)>Date.now()))error.retryAfter=Math.ceil((earliest-Date.now())/1000);
 throw error;
}
module.exports={parseFeed,parseJSONFeed,parseTelegram,loadFeed};
