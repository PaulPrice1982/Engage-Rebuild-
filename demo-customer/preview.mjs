import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(fileURLToPath(new URL('./dist/',import.meta.url)));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml'};
http.createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/demo-customer/,'');
  const file=path.resolve(root,'.'+(pathname.endsWith('/')?pathname+'index.html':pathname));
  if(!file.startsWith(root+path.sep)&&file!==root)throw Error('Invalid path');
  res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Referrer-Policy':'strict-origin-when-cross-origin'});res.end(await readFile(file));
 }catch{res.writeHead(404);res.end('Not found');}
}).listen(5182,'127.0.0.1',()=>console.log('Demo website: http://127.0.0.1:5182/demo-customer/'));
