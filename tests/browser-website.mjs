import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {readPublicPageInBrowser} from '../src/lib/read-public-page.js';
let checks=0,calls=[];const original=globalThis.fetch;
globalThis.fetch=async(url,options)=>{calls.push({url,options});return Response.json({code:200,data:{title:'Public demo',content:'These are the actual public products and services on the source page.'}});};
for(const url of ['http://127.0.0.1','http://2130706433','http://[::1]','file:///etc/passwd','https://******@example.com','https://site.internal','https://example.com:8443']){await assert.rejects(()=>readPublicPageInBrowser(url));checks++;}
assert.equal(calls.length,0);checks++;
const result=await readPublicPageInBrowser('http://example.com/page#section');
assert.equal(result.url,'http://example.com/page');checks++;
assert.equal(calls[0].url,'https://r.jina.ai/');checks++;
assert.equal(calls[0].options.credentials,'omit');checks++;
assert.equal(calls[0].options.referrerPolicy,'no-referrer');checks++;
assert.deepEqual(Object.keys(JSON.parse(calls[0].options.body)),['url']);checks++;
assert.ok(!Object.keys(calls[0].options.headers).some(h=>h.toLowerCase()==='authorization'));checks++;
globalThis.fetch=async()=>new Response('',{status:429});await assert.rejects(()=>readPublicPageInBrowser('https://example.com'),/wait a minute/);checks++;
globalThis.fetch=async()=>Response.json({code:200,data:{content:''}});await assert.rejects(()=>readPublicPageInBrowser('https://example.com'),/little readable/);checks++;
globalThis.fetch=async()=>new Response('x'.repeat(2000001));await assert.rejects(()=>readPublicPageInBrowser('https://example.com'),/large/);checks++;
globalThis.fetch=original;console.log(checks+' keyless browser import checks passed.');
