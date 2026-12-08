// RC2.1 speed (audit H-RC21-2): proves that IIS (ARR) passes a pushed chat reply on line by line.
//
//   node scripts/check-push-iis.mjs engage [--dev]          through the local IIS site, with the real hostname for SNI
//   node scripts/check-push-iis.mjs --url https://host       any address (for example from outside, or a test server)
//
// It reads /api/health/push-probe, which sends one line at once and a second about 1.2 seconds later. Through a proxy
// that passes lines on as they are written the first line arrives well before the second; through a buffering proxy
// (ARR's default response buffer) both arrive together at the end. Exit 0 and "streaming" only when the lines arrived
// apart. scripts/Enable-PushedReplies.ps1 switches ENGAGE_TURN_PUSH on only after this passes.
import http from 'node:http';
import https from 'node:https';
import {pathToFileURL} from 'node:url';

// The first line must arrive at least this much before the second (the probe leaves about 1,200 ms between them).
export const MIN_GAP_MS=600;
export const judgePushProbe=({firstMs,lastMs,lines})=>lines>=2&&Number.isFinite(firstMs)&&Number.isFinite(lastMs)&&lastMs-firstMs>=MIN_GAP_MS;

export function probePush({url,hostname,address,timeoutMs=15000}){
 const target=new URL('/api/health/push-probe',url||('https://'+hostname));
 const client=target.protocol==='https:'?https:http;
 const started=performance.now();
 return new Promise((resolve,reject)=>{
  const request=client.get({hostname:target.hostname,port:target.port||undefined,path:target.pathname,servername:target.hostname,family:4,
   headers:{'Cache-Control':'no-cache','Accept-Encoding':'identity'},timeout:timeoutMs,
   ...(address?{lookup:(_name,options,callback)=>options.all?callback(null,[{address,family:4}]):callback(null,address,4)}:{})},response=>{
   if(response.statusCode!==200){response.resume();return reject(new Error('push probe: HTTP '+response.statusCode));}
   let buffered='',lines=0,firstMs=NaN,lastMs=NaN;
   response.setEncoding('utf8');
   response.on('data',chunk=>{buffered+=chunk;let at;while((at=buffered.indexOf('\n'))>=0){const line=buffered.slice(0,at);buffered=buffered.slice(at+1);if(!line.trim())continue;lines++;const now=performance.now()-started;if(lines===1)firstMs=now;lastMs=now;}});
   response.on('end',()=>{const result={lines,firstMs:Math.round(firstMs),lastMs:Math.round(lastMs),contentType:String(response.headers['content-type']||''),contentEncoding:String(response.headers['content-encoding']||'')};resolve({...result,streaming:judgePushProbe(result)});});
   response.on('error',reject);
  });
  request.on('timeout',()=>request.destroy(new Error('push probe: timeout')));
  request.on('error',reject);
 });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const urlAt=process.argv.indexOf('--url');
  const app=process.argv[2];
  const result=urlAt>=0?await probePush({url:process.argv[urlAt+1]}):
   await probePush({hostname:app+(process.argv.includes('--dev')?'-dev':'')+'.mialab.co.uk',address:'127.0.0.1'});
  console.log(JSON.stringify(result));
  if(!result.streaming){console.error('The two probe lines arrived together: the proxy is buffering responses. Set ARR responseBufferLimit to 0 (docs/RESPONSIVENESS.md, RC2.1 speed).');process.exitCode=1;}
 }catch(error){console.error(error.message);process.exitCode=1;}
}
