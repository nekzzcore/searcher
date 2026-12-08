(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SearcherOrderText=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function description(order){return String(order?.description??order?.text??'');}
 function looksTruncated(value){return /(?:\.{3}|…)(?:\s|\u00a0)*$/u.test(String(value??''));}
 return {description,looksTruncated};
});
