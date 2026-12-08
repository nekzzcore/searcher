const fs=require('node:fs');
// Small .env reader: no interpolation or command execution, existing environment wins.
function loadEnv(file){
 if(!fs.existsSync(file))return;
 for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){
  const m=line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);if(!m||Object.hasOwn(process.env,m[1]))continue;
  let value=m[2];if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);else value=value.replace(/\s+#.*$/,'').trim();
  if(value)process.env[m[1]]=value;
 }
}
module.exports={loadEnv};
