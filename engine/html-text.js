// Text extraction only: never creates DOM, evaluates HTML or downloads embedded assets.
function decode(value){
 const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0',hellip:'…',ndash:'–',mdash:'—',laquo:'«',raquo:'»',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',bull:'•',copy:'©',thinsp:'\u2009'};
 return String(value??'').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi,(all,key)=>{
  if(key[0]!=='#')return entities[key.toLowerCase()]??all;
  const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
  return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'�';
 });
}
function tokens(html){
 const result=[];let i=0;
 while(i<html.length){
  const start=html.indexOf('<',i);if(start<0)break;
  if(html.startsWith('<!--',start)){const end=html.indexOf('-->',start+4);if(end<0)break;result.push({start,end:end+3,name:'!',closing:false,attrs:{}});i=end+3;continue;}
  if(!/^<\/?[A-Za-z]/.test(html.slice(start,start+3))){i=start+1;continue;}
  let end=start+1,quote='';for(;end<html.length;end++){const c=html[end];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')break;}
  if(end===html.length)break;
  const tag=html.slice(start+1,end),match=tag.match(/^(\/?)\s*([\w:-]+)/);if(!match){i=end+1;continue;}
  const attrs={};for(const a of tag.slice(match[0].length).matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))attrs[a[1].toLowerCase()]=decode(a[2]??a[3]??a[4]);
  result.push({start,end:end+1,name:match[2].toLowerCase(),closing:Boolean(match[1]),selfClosing:/\/\s*$/.test(tag),attrs});i=end+1;
 }
 return result;
}
function htmlToText(html,{includeLinkTargets=false}={}){
 html=String(html??'');let cursor=0,output='',skip='';const anchors=[];
 for(const token of tokens(html)){
  if(!skip)output+=decode(html.slice(cursor,token.start));
  cursor=token.end;
  if(skip){if(token.closing&&token.name===skip)skip='';continue;}
  if(!token.closing&&['script','style'].includes(token.name)){skip=token.name;continue;}
  if(includeLinkTargets&&token.name==='a'){
   if(!token.closing)anchors.push({url:token.attrs.href||'',start:output.length});
   else {
    const anchor=anchors.pop();
    if(anchor){const label=output.substring(anchor.start).trim();const tg=anchor.url.match(/^https:\/\/t\.me\/([\w]+)\/?$/i);
     if(/^(?:https?:|tg:|mailto:)/i.test(anchor.url)&&!label.includes(anchor.url)&&!(tg&&label==='@'+tg[1]))output+=' ('+anchor.url+')';}
   }
  }
  if(token.name==='br')output+='\n';
  else if(['div','p','li','blockquote','pre','h1','h2','h3'].includes(token.name)&&output&&!output.endsWith('\n'))output+='\n';
 }
 if(!skip)output+=decode(html.slice(cursor));
 return output;
}
function extractElement(html,predicate){
 const list=tokens(html);const index=list.findIndex(t=>!t.closing&&predicate(t));if(index<0)return null;
 const opening=list[index];let depth=1;
 for(const t of list.slice(index+1))if(t.name===opening.name){if(t.closing)depth--;else if(!t.selfClosing)depth++;if(depth===0)return {html:html.slice(opening.end,t.start),attrs:opening.attrs};}
 return null;
}
function links(html){return [...new Set(tokens(String(html??'')).filter(t=>t.name==='a'&&!t.closing&&/^https:\/\//i.test(t.attrs.href||'')).map(t=>t.attrs.href))];}
module.exports={decode,tokens,htmlToText,extractElement,links};
