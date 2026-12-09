// Detent Actions network layer (v0.7). Every request a Detent Action makes to a customer's own endpoint or MCP server
// goes through secureRequest, which fails closed:
//  - HTTPS only, to the exact host saved on the action (or MCP server). The URL is checked again after placeholders are
//    filled, so visitor input can never move a request to another host.
//  - The host is resolved first and every address it resolves to must be public: private, loopback, link-local,
//    carrier-grade NAT, unique-local, multicast, documentation and IPv4-mapped forms of those are refused (SSRF).
//    The connection is then pinned to the checked address, so a second DNS answer cannot swap in a private one.
//  - Redirects are followed only to the same exact host and port over HTTPS, at most twice, and each hop is checked again.
//  - A timeout (default 8 s, at most 20 s) covers the whole exchange; the response body is capped (default 64 KB).
// Nothing here logs a URL, header, body or secret. Errors carry a short code only.
import https from 'node:https';
import {lookup as dnsLookup} from 'node:dns/promises';
import {BlockList,isIP} from 'node:net';

export const DEFAULT_TIMEOUT_MS=8000,MAX_TIMEOUT_MS=20000,DEFAULT_MAX_BYTES=64*1024,MAX_RESPONSE_BYTES=256*1024,MAX_REDIRECTS=2;

const blocked=new BlockList();
for(const [net,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],
 ['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]] as [string,number][])blocked.addSubnet(net,prefix,'ipv4');
for(const [net,prefix] of [['::',128],['::1',128],['fc00::',7],['fe80::',10],['fec0::',10],['ff00::',8],['2001:db8::',32],['100::',64],['2001::',23],['2002::',16]] as [string,number][])blocked.addSubnet(net,prefix,'ipv6');

// An IPv6 address that embeds an IPv4 one (mapped ::ffff:a.b.c.d, NAT64 64:ff9b::/96, compatible ::a.b.c.d).
function embeddedIpv4(address:string){
 const lower=address.toLowerCase();
 const dotted=/^(?:::ffff:|64:ff9b::|::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);if(dotted)return dotted[1];
 const hex=/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
 if(hex){const a=parseInt(hex[1],16),b=parseInt(hex[2],16);return [a>>8,a&255,b>>8,b&255].join('.');}
 return '';
}
export function blockedAddress(address:string){
 const clean=String(address||'').replace(/^\[|\]$/g,'').split('%')[0];
 const family=isIP(clean);
 if(!family)return true;
 if(family===4)return blocked.check(clean,'ipv4');
 const inner=embeddedIpv4(clean);
 if(inner)return blockedAddress(inner);
 return blocked.check(clean,'ipv6');
}

export class ActionNetworkError extends Error{constructor(public code:string){super(code);}}

// The network policy. Tests swap it for one that resolves a test host to their own local HTTPS server; production never
// calls useDetentActionNetwork, so the strict defaults always apply there.
type Policy={lookup:(host:string)=>Promise<{address:string,family:number}[]>,isBlocked:(address:string)=>boolean,ca?:any};
const strict:Policy={lookup:async host=>(await dnsLookup(host,{all:true,verbatim:true})).map(r=>({address:r.address,family:r.family})),isBlocked:blockedAddress};
let policy:Policy=strict;
export function useDetentActionNetwork(next:Partial<Policy>|null){policy=next?{...strict,...next}:strict;}

export const clampTimeout=(value:any)=>Math.min(MAX_TIMEOUT_MS,Math.max(1000,Math.round(Number(value)||DEFAULT_TIMEOUT_MS)));
export const clampBytes=(value:any)=>Math.min(MAX_RESPONSE_BYTES,Math.max(1024,Math.round(Number(value)||DEFAULT_MAX_BYTES)));

// Parses and checks a URL against the one host it may reach.
export function checkedUrl(raw:string,allowedHost:string){
 let url:URL;try{url=new URL(String(raw));}catch{throw new ActionNetworkError('invalid_url');}
 if(url.protocol!=='https:')throw new ActionNetworkError('https_only');
 if(url.username||url.password)throw new ActionNetworkError('invalid_url');
 const host=url.hostname.toLowerCase().replace(/\.$/,'');
 if(!allowedHost||host!==String(allowedHost).toLowerCase())throw new ActionNetworkError('host_not_allowed');
 return url;
}

async function resolvePublic(host:string){
 const bare=host.replace(/^\[|\]$/g,'');
 const answers=isIP(bare)?[{address:bare,family:isIP(bare)}]:await policy.lookup(bare).catch(()=>{throw new ActionNetworkError('dns_failed');});
 if(!answers.length)throw new ActionNetworkError('dns_failed');
 // Every answer must be public: one private answer is enough to refuse.
 if(answers.some(a=>policy.isBlocked(a.address)))throw new ActionNetworkError('blocked_address');
 return answers[0];
}

export type SecureResponse={status:number,headers:Record<string,string>,body:string,bytes:number,url:string,redirects:number};

// One request with all checks. headers must already hold any secret; they are never echoed or logged here.
// byteLimit raises the response ceiling for a caller that needs more than MAX_RESPONSE_BYTES (the listings catalogue
// feed, shared/catalogue.ts, reads up to 1 MB); Detent Actions never pass it, so their 256 KB ceiling is unchanged.
export async function secureRequest({url,method='GET',headers={},body,allowedHost,timeoutMs=DEFAULT_TIMEOUT_MS,maxBytes=DEFAULT_MAX_BYTES,byteLimit}:{url:string,method?:string,
 headers?:Record<string,string>,body?:string,allowedHost:string,timeoutMs?:number,maxBytes?:number,byteLimit?:number}):Promise<SecureResponse>{
 const deadline=Date.now()+clampTimeout(timeoutMs),cap=byteLimit?Math.min(byteLimit,Math.max(1024,Math.round(Number(maxBytes)||DEFAULT_MAX_BYTES))):clampBytes(maxBytes);
 let current=checkedUrl(url,allowedHost),verb=String(method||'GET').toUpperCase(),payload=body;
 for(let hop=0;;hop++){
  const target=await resolvePublic(current.hostname);
  const remaining=deadline-Date.now();if(remaining<=0)throw new ActionNetworkError('timeout');
  const result=await once(current,verb,headers,payload,target,remaining,cap);
  if(result.status>=300&&result.status<400&&result.location){
   if(hop>=MAX_REDIRECTS)throw new ActionNetworkError('too_many_redirects');
   let next:URL;try{next=new URL(result.location,current);}catch{throw new ActionNetworkError('redirect_blocked');}
   // Same host AND same port: a redirect to another port on the checked host could reach a different service there.
   const port=current.port||'443';
   try{current=checkedUrl(next.href,allowedHost);}catch{throw new ActionNetworkError('redirect_blocked');}
   if((current.port||'443')!==port)throw new ActionNetworkError('redirect_blocked');
   if(result.status===303||((result.status===301||result.status===302)&&verb==='POST')){verb='GET';payload=undefined;}
   continue;
  }
  return {status:result.status,headers:result.headers,body:result.body,bytes:result.bytes,url:current.href,redirects:hop};
 }
}

function once(url:URL,method:string,headers:Record<string,string>,body:string|undefined,target:{address:string,family:number},timeoutMs:number,cap:number){
 return new Promise<{status:number,headers:Record<string,string>,body:string,bytes:number,location:string}>((resolve,reject)=>{
  let settled=false;const done=(fn:()=>void)=>{if(!settled){settled=true;clearTimeout(timer);fn();}};
  const outgoing:Record<string,string>={...headers,'user-agent':'DetentEngage-Actions/1'};
  if(body!==undefined)outgoing['content-length']=String(Buffer.byteLength(body));
  const request=https.request({protocol:'https:',hostname:url.hostname.replace(/^\[|\]$/g,''),port:url.port||443,path:url.pathname+url.search,method,headers:outgoing,
   // Pinned to the address that was checked above.
   lookup:(_host:string,options:any,callback:any)=>options?.all?callback(null,[{address:target.address,family:target.family}]):callback(null,target.address,target.family),
   ca:policy.ca,rejectUnauthorized:true,agent:false},response=>{
   const chunks:Buffer[]=[];let bytes=0;
   response.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>cap){request.destroy();done(()=>reject(new ActionNetworkError('response_too_large')));return;}chunks.push(chunk);});
   response.on('end',()=>done(()=>{const flat:Record<string,string>={};for(const [k,v] of Object.entries(response.headers))if(v!==undefined)flat[k]=Array.isArray(v)?v.join(', '):String(v);
    resolve({status:response.statusCode||0,headers:flat,body:Buffer.concat(chunks).toString('utf8'),bytes,location:String(response.headers.location||'')});}));
   response.on('error',()=>done(()=>reject(new ActionNetworkError('connection_failed'))));
  });
  const timer=setTimeout(()=>{request.destroy();done(()=>reject(new ActionNetworkError('timeout')));},timeoutMs);(timer as any).unref?.();
  request.on('error',(error:any)=>done(()=>reject(new ActionNetworkError(/certificate|self.signed|CERT|SSL|TLS/i.test(String(error?.code||error?.message))?'tls_failed':'connection_failed'))));
  if(body!==undefined)request.write(body);
  request.end();
 });
}

// Minimal MCP client over streamable HTTP (JSON-RPC 2.0 POSTs; a reply is JSON or a text/event-stream). Each use opens a
// session (initialize, notifications/initialized) and then sends one request. The auth header value is supplied by the
// caller from the decrypted secret and never returned.
export const MCP_PROTOCOL_VERSION='2025-06-18';
function rpcReply(response:SecureResponse,id:number){
 if(response.status<200||response.status>=300)throw new ActionNetworkError('mcp_http_'+response.status);
 const type=String(response.headers['content-type']||'');
 const messages:any[]=[];
 if(type.includes('text/event-stream')){for(const block of response.body.split(/\r?\n\r?\n/)){const data=block.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(data)try{messages.push(JSON.parse(data));}catch{}}}
 else{try{const parsed=JSON.parse(response.body);messages.push(...(Array.isArray(parsed)?parsed:[parsed]));}catch{throw new ActionNetworkError('mcp_invalid_reply');}}
 const reply=messages.find(m=>m&&m.id===id);
 if(!reply)throw new ActionNetworkError('mcp_invalid_reply');
 if(reply.error)throw new ActionNetworkError('mcp_error');
 return reply.result;
}
export async function mcpCall({url,host,authHeader,secret,method,params,timeoutMs=DEFAULT_TIMEOUT_MS,maxBytes=MAX_RESPONSE_BYTES}:{url:string,host:string,authHeader?:string,secret?:string,method:string,params:any,timeoutMs?:number,maxBytes?:number}){
 const deadline=Date.now()+clampTimeout(timeoutMs);
 const base:Record<string,string>={'content-type':'application/json',accept:'application/json, text/event-stream'};
 if(secret)base[(authHeader||'authorization').toLowerCase()]=secret;
 const post=async(message:any,extra:Record<string,string>={})=>secureRequest({url,method:'POST',allowedHost:host,headers:{...base,...extra},body:JSON.stringify(message),timeoutMs:Math.max(1000,deadline-Date.now()),maxBytes});
 const init=await post({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:MCP_PROTOCOL_VERSION,capabilities:{},clientInfo:{name:'detent-engage-actions',version:'1.0.0'}}});
 rpcReply(init,1);
 const session=init.headers['mcp-session-id'];
 const extra:Record<string,string>={'mcp-protocol-version':MCP_PROTOCOL_VERSION,...(session?{'mcp-session-id':session}:{})};
 await post({jsonrpc:'2.0',method:'notifications/initialized'},extra);
 return rpcReply(await post({jsonrpc:'2.0',id:2,method,params},extra),2);
}
