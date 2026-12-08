// Bounded RSS/Atom XML reader. No Python, DTD, external entities or code execution.
const {decode,tokens,htmlToText,extractElement,links}=require('./html-text');
const {looksTruncated}=require('./order-text');
// Prefer a complete expanded field to a teaser. Never shorten the chosen value.
function bestContent(candidates){
 const populated=candidates.filter(c=>c.description.trim());
 const complete=populated.filter(c=>!looksTruncated(c.description));
 const expanded=populated.filter(c=>c.expanded);
 const longest=values=>values.reduce((best,c)=>!best||c.description.length>best.description.length?c:best,null);
 const chosen=longest(expanded.length?expanded:populated);
 const alternate=longest(complete);
 return chosen&&looksTruncated(chosen.description)&&alternate?.description.length>=chosen.description.length?alternate:chosen||{description:'',html:''};
}
function plain(value){return htmlToText(value).replace(/\s+/g,' ').trim();}
function xmlTree(xml) {
  if(typeof xml!=='string'||Buffer.byteLength(xml)>2_000_000)throw Error('Слишком большая лента');
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('DTD и внешние сущности запрещены');
  const doc={name:'#document',children:[]},stack=[doc];let i=0,count=0;
  while(i<xml.length){
    const node=stack[stack.length-1];
    if(xml[i]!=='<'){const end=xml.indexOf('<',i);const stop=end<0?xml.length:end;node.children.push(decode(xml.slice(i,stop)));i=stop;continue;}
    if(xml.startsWith('<!--',i)){const end=xml.indexOf('-->',i+4);if(end<0)throw Error('Некорректный XML-комментарий');i=end+3;continue;}
    if(xml.startsWith('<![CDATA[',i)){const end=xml.indexOf(']]>',i+9);if(end<0)throw Error('Некорректная CDATA');node.children.push(xml.slice(i+9,end));i=end+3;continue;}
    if(xml.startsWith('<?',i)){const end=xml.indexOf('?>',i+2);if(end<0)throw Error('Некорректный XML');i=end+2;continue;}
    let end=i+1,quote='';for(;end<xml.length;end++){const c=xml[end];if(quote){if(c===quote)quote='';}else if(c==='"'||c==="'")quote=c;else if(c==='>')break;}
    if(end===xml.length)throw Error('Незакрытый XML-тег');
    const tag=xml.slice(i+1,end);i=end+1;
    if(tag.startsWith('/')){const name=tag.slice(1).trim();if(stack.length===1||node.name!==name)throw Error('Несогласованные XML-теги');stack.pop();continue;}
    const m=tag.match(/^([A-Za-z_][\w:.-]*)([\s\S]*?)\/?\s*$/);if(!m)throw Error('Некорректный XML-тег');
    const attrs={};let rest=m[2];
    while(rest.trim()){
      const a=rest.match(/^\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/);
      if(!a||Object.hasOwn(attrs,a[1]))throw Error('Некорректные XML-атрибуты');attrs[a[1]]=decode(a[2]??a[3]);rest=rest.slice(a[0].length);
    }
    const child={name:m[1],attrs,children:[]};node.children.push(child);
    if(++count>30000||stack.length>100)throw Error('Слишком сложная XML-лента');
    if(!/\/\s*$/.test(tag))stack.push(child);
  }
  if(stack.length!==1)throw Error('Незакрытый XML');
  const roots=doc.children.filter(x=>typeof x==='object');if(roots.length!==1||doc.children.some(x=>typeof x==='string'&&x.trim().replace(/^\uFEFF/,'')))throw Error('Некорректный XML-документ');
  return roots[0];
}
const local=node=>node.name.split(':').pop();
function text(node){return typeof node==='string'?node:node.children.map(text).join('');}
function nodeValue(node){
 if(!node)return '';
 if(!node.children.some(child=>typeof child==='object'))return text(node);
 const escaped=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
 const serialize=value=>typeof value==='string'?escaped(value):'<'+local(value)+Object.entries(value.attrs).map(([k,v])=>' '+k+'="'+escaped(v)+'"').join('')+'>'+value.children.map(serialize).join('')+'</'+local(value)+'>';
 return node.children.map(serialize).join('');
}
function parseFeed(xml,source){
 const root=xmlTree(xml);if(!['rss','feed','RDF'].includes(local(root)))throw Error('Источник не является RSS / Atom');
 const entries=[];function walk(n){if(typeof n!=='object')return;if(['item','entry'].includes(local(n))){if(entries.length<100)entries.push(n);return;}for(const c of n.children)walk(c);}walk(root);
 return entries.map(entry=>{
  const children=entry.children.filter(x=>typeof x==='object');
  const value=(...names)=>text(children.find(n=>names.includes(local(n)))||'');
  const link=children.find(n=>local(n)==='link'&&(!n.attrs.rel||n.attrs.rel==='alternate'));
  const title=plain(value('title'));
  // Full content takes precedence over RSS description / Atom summary, regardless of XML order.
  const expanded=new Set(['encoded','content','full-text','fulltext','full_text']);
  const content=bestContent(children.filter(n=>expanded.has(local(n))||['description','summary'].includes(local(n))).map(n=>{
   const html=nodeValue(n);return {html,description:n.attrs.type==='text'?html:htmlToText(html),expanded:expanded.has(local(n))};
  }));
  const original=content.html;
  const description=content.description;
  let url=link?(link.attrs.href||text(link).trim()):value('guid');try{url=new URL(url,source.url).href;}catch{}
  return {title,description:description||title,text:description||title,url,contentSource:'feed',sourceTruncated:looksTruncated(description||title),client:{links:links(original)},createdAt:value('pubDate','published','updated','date'),source:source.name,sourceId:source.id};
 });
}
function parseJSONFeed(input,source){
 const data=JSON.parse(input);if(!data.version?.startsWith('https://jsonfeed.org/version/')||!Array.isArray(data.items))throw Error('Источник не является JSON Feed');
 return data.items.slice(0,100).map(item=>{
  const candidates=[];
  for(const name of ['content_text','full_text','full-text','fulltext'])if(typeof item[name]==='string')candidates.push({description:item[name],html:'',expanded:true});
  for(const name of ['content_html','content','description','summary'])if(typeof item[name]==='string')candidates.push({description:htmlToText(item[name]),html:item[name],expanded:['content_html','content'].includes(name)});
  const content=bestContent(candidates);const description=content.description||String(item.title||'');
  return {title:plain(item.title),description,text:description,url:item.url||item.external_url,contentSource:'feed',sourceTruncated:looksTruncated(description),client:{links:links(content.html)},createdAt:item.date_published||item.date_modified,source:source.name,sourceId:source.id};
 });
}
function parseTelegram(html,source){
 if(!/tgme_channel_info|tgme_widget_message/.test(html))throw Error('Нет публичной страницы Telegram');
 const posts=tokens(html).filter(t=>/^[A-Za-z\d_]+\/\d+$/.test(t.attrs['data-post']||''));const result=[];
 for(let i=0;i<posts.length;i++){
  const block=html.slice(posts[i].start,posts[i+1]?.start??html.length);
  const message=extractElement(block,t=>(t.attrs.class||'').split(/\s+/).includes('tgme_widget_message_text'));
  if(!message)continue;
  const description=htmlToText(message.html,{includeLinkTargets:true});if(!description.trim())continue;
  const time=tokens(block).find(t=>t.name==='time'&&t.attrs.datetime);
  result.push({description,text:description,url:'https://t.me/'+posts[i].attrs['data-post'],contentSource:'telegram-public',client:{links:links(message.html)},createdAt:time?.attrs.datetime,source:source.name,sourceId:source.id});
 }
 if(!result.length)throw Error('Telegram не вернул публичных текстовых сообщений (канал недоступен или пуст)');
 return result.slice(-50);
}
module.exports={decode,plain,parseFeed,parseJSONFeed,parseTelegram};
