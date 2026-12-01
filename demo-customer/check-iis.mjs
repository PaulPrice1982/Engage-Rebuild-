import https from 'node:https';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// Reach this server's IIS directly while keeping the real hostname, SNI and TLS validation.
const origin='https://engage-dev.mialab.co.uk';
function get(route){return new Promise((resolve,reject)=>{
 const req=https.get(origin+route,{family:4,lookup:(_hostname,options,callback)=>options.all?callback(null,[{address:'127.0.0.1',family:4}]):callback(null,'127.0.0.1',4)},res=>{
  let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,body}));
 });req.setTimeout(15000,()=>req.destroy(new Error('Local IIS check timed out')));req.on('error',reject);
});}
const expected=JSON.parse(fs.readFileSync(new URL('./dist/demo-version.json',import.meta.url),'utf8'));
const marker=await get('/demo-customer/demo-version.json');assert.equal(marker.status,200);
assert.deepEqual(JSON.parse(marker.body),expected);
const page=await get('/demo-customer/');assert.equal(page.status,200);assert.match(page.body,/Cedar &amp; Fern|Cedar & Fern/);
for(const file of ['site.css','site.js','embed.js','garden-room.svg','mark.svg']){const response=await get('/demo-customer/'+file);assert.equal(response.status,200,file);assert.ok(response.body.length>20,file);}
console.log('Local HTTPS IIS demo marker, page and assets verified with certificate validation.');
