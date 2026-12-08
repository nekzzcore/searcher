// In-process Unix-socket substitute for environments that prohibit listen(2).
const {EventEmitter}=require('node:events');const {duplexPair}=require('node:stream');const fs=require('node:fs');
function memoryTransport(){
 const servers=new Map();
 return {
  createServer(accept){const server=new EventEmitter();server.listen=(file,ready)=>{server.file=file;servers.set(file,accept);fs.writeFileSync(file,'');queueMicrotask(ready);};server.close=done=>{servers.delete(server.file);fs.rmSync(server.file,{force:true});queueMicrotask(done);};return server;},
  createConnection(file){const [client,server]=duplexPair();client.setTimeout=server.setTimeout=()=>{};queueMicrotask(()=>{const accept=servers.get(file);if(!accept){client.destroy(Object.assign(Error('No server'),{code:'ECONNREFUSED'}));server.destroy();return;}accept(server);client.emit('connect');});return client;}
 };
}
module.exports={memoryTransport};
