/* Searcher: переключение темы. Тёмная — историческая тема по умолчанию,
   светлая добавляется атрибутом data-theme="light" на <html>.
   Выбор хранится в localStorage ('searcher-theme'); без выбора тема
   следует настройке операционной системы. */
(function(){
'use strict';
var KEY='searcher-theme';
function systemTheme(){try{return window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}catch(error){return 'dark';}}
function current(){try{return localStorage.getItem(KEY)||systemTheme();}catch(error){return 'dark';}}
function apply(theme,notify){
  document.documentElement.setAttribute('data-theme',theme);
  if(notify&&window.searcher&&typeof window.searcher.themeBackground==='function'){
    try{window.searcher.themeBackground(theme==='light'?'#e5eafa':'#080b15');}catch(error){}
  }
}
apply(current(),false);
function sync(){
  var button=document.getElementById('theme-toggle');
  if(!button)return;
  var light=current()==='light';
  button.setAttribute('aria-pressed',String(light));
  button.setAttribute('aria-label',light?'Переключить на тёмную тему':'Переключить на светлую тему');
  var icon=button.querySelector('[data-theme-icon]');
  if(icon)icon.textContent=light?'☾':'☀';
  var label=button.querySelector('[data-theme-label]');
  if(label)label.textContent=light?'Тёмная тема':'Светлая тема';
}
window.searcherTheme={
  get:function(){return current();},
  set:function(theme){
    theme=theme==='light'?'light':'dark';
    try{localStorage.setItem(KEY,theme);}catch(error){}
    apply(theme,true);
    sync();
  },
  toggle:function(){this.set(current()==='light'?'dark':'light');}
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',sync);else sync();
document.addEventListener('click',function(event){
  var button=event.target&&event.target.closest?event.target.closest('#theme-toggle'):null;
  if(button)window.searcherTheme.toggle();
});
try{
  var media=window.matchMedia('(prefers-color-scheme: light)');
  var onChange=function(){
    try{if(localStorage.getItem(KEY))return;}catch(error){}
    apply(current(),true);
    sync();
  };
  if(media.addEventListener)media.addEventListener('change',onChange);else if(media.addListener)media.addListener(onChange);
}catch(error){}
})();
