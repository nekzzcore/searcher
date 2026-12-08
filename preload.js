const {contextBridge,ipcRenderer}=require('electron');
const invoke=(name,...args)=>ipcRenderer.invoke('searcher:'+name,...args);
contextBridge.exposeInMainWorld('searcher',{
  runtime:()=>invoke('runtime'),forceFetch:()=>invoke('forceFetch'),telegramStart:c=>invoke('telegramStart',c),telegramSubmit:v=>invoke('telegramSubmit',v),telegramCancel:()=>invoke('telegramCancel'),
  state:()=>invoke('state'),settings:p=>invoke('settings',p),run:r=>invoke('run',r),
  update:(id,p)=>invoke('update',id,p),open:url=>invoke('open',url),copy:text=>invoke('copy',text),
  proposal:(id,options)=>invoke('proposal',id,options),
  export:()=>invoke('export'),geocode:q=>invoke('geocode',q),enrich:(id,url)=>invoke('enrich',id,url),
  themeBackground:color=>invoke('themeBackground',color),
  onEvent:callback=>{const listener=(_event,payload)=>callback(payload);ipcRenderer.on('searcher:event',listener);return()=>ipcRenderer.removeListener('searcher:event',listener);}
});
