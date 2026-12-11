import {resolve4,resolve6} from 'node:dns/promises';
import {isIP} from 'node:net';

// url: the address the page was finally read from (the extraction service follows redirects itself), checked again below.
type PageResult={location?:string,html?:string,url?:string};
export function publicIPv4(address:string){
 if(isIP(address)!==4)return false;
 const [a,b,c]=address.split('.').map(Number);
 return !(a===0||a===10||a===127||a>=224||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&((b===0&&(c===0||c===2))||b===168||(b===88&&c===99)))||(a===198&&(b===18||b===19||(b===51&&c===100)))||(a===203&&b===0&&c===113));
}
export function websiteUrl(raw:string){
 let url;try{url=new URL(raw);}catch{throw new Error('Enter a valid HTTP or HTTPS page address.');}
 const host=url.hostname.toLowerCase();
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||(url.port&&url.port!==(url.protocol==='https:'?'443':'80'))||isIP(host)||host.includes(':')||!host.includes('.')||host.endsWith('.')||['localhost','local','internal','test','invalid','example','onion'].some(t=>host===t||host.endsWith('.'+t)))throw new Error('Use a public HTTP or HTTPS website address without credentials or a custom port.');
 url.hash='';return url;
}
export function dnsIPv4(records:string[]){return records.filter(value=>isIP(value)===4);}
// Build five: IPv6. Only global unicast (2000::/3) is public, less documentation (2001:db8::/32), Teredo (2001::/32) and
// 6to4 (2002::/16), which can carry any IPv4 address. That refuses ::, ::1, link-local fe80::/10, unique-local fc00::/7,
// multicast, IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96 and NAT64 64:ff9b::/96.
export function publicIPv6(address:string){
 const raw=String(address||'').split('%')[0].toLowerCase();
 if(isIP(raw)!==6)return false;
 let text=raw;
 const v4=/(\d+\.\d+\.\d+\.\d+)$/.exec(text);
 if(v4){const [a,b,c,d]=v4[1].split('.').map(Number);text=text.slice(0,-v4[1].length)+((a<<8)|b).toString(16)+':'+((c<<8)|d).toString(16);}
 const [head,tail]=text.includes('::')?text.split('::'):[text,null];
 const left=head?head.split(':'):[],right=tail?tail.split(':'):[];
 const groups=tail===null?left:[...left,...Array(8-left.length-right.length).fill('0'),...right];
 if(groups.length!==8)return false;
 const [g0,g1]=groups.map(g=>parseInt(g||'0',16));
 if((g0&0xe000)!==0x2000)return false;
 if(g0===0x2001&&(g1===0x0db8||g1===0))return false;
 return g0!==0x2002;
}
export const publicAddress=(address:string)=>isIP(address)===4?publicIPv4(address):isIP(String(address||'').split('%')[0])===6&&publicIPv6(address);
const settled=(work:Promise<string[]>)=>work.catch((error:any)=>error?.code==='ENODATA'?[]:Promise.reject(error));
export async function addressesFor(host:string):Promise<string[]>{
 let timer;try{return await Promise.race([Promise.all([settled(resolve4(host).then(dnsIPv4)),settled(resolve6(host))]).then(([a,b])=>[...a,...b]),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Website lookup timed out.')),5000);})]);}
 finally{clearTimeout(timer);}
}
// Build five: the error for a reader response that is not OK. A rate limit (429) carries the reader's Retry-After in
// milliseconds (seconds or an HTTP date; 10 s when absent), which the background site import waits out once; requests
// made for a person (single-page import, discovery) show the message as before.
export function readerError(response:Response){
 if(response.status!==429)return new Error('The public-page extraction service returned HTTP '+response.status+'.');
 const error:any=new Error('Website extraction is busy. Please try again shortly.');
 const header=String(response.headers.get('retry-after')||'').trim();
 const seconds=Number(header),date=Date.parse(header);
 error.retryAfterMs=header&&Number.isFinite(seconds)?Math.max(0,seconds*1000):header&&Number.isFinite(date)?Math.max(0,date-Date.now()):10_000;
 return error;
}
// The hosted platform rewrites numeric-IP HTTP requests and has no usable raw socket transport.
// Only the fixed extraction-service URL is fetched here; supplied URLs never become our fetch destination.
function readerKey(){try{return process.env.JINA_API_KEY?.trim();}catch{return undefined;}}
export async function readerPage(url:URL,apiKey=readerKey()):Promise<PageResult>{
 const response=await fetch('https://r.jina.ai/',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json',Accept:'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},body:JSON.stringify({url:url.href}),signal:AbortSignal.timeout(45000)});
 if(!response.ok)throw readerError(response);
 if(Number(response.headers.get('content-length')||0)>2000000)throw new Error('This page is too large. Add a smaller page.');
 const stream=response.body?.getReader();if(!stream)throw new Error('The website returned no readable content.');
 const parts:Uint8Array[]=[];let size=0;
 while(true){const {done,value}=await stream.read();if(done)break;size+=value.length;if(size>2000000){await stream.cancel();throw new Error('This page is too large. Add a smaller page.');}parts.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const value of parts){bytes.set(value,offset);offset+=value.length;}
 let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new Error('The extraction service returned an invalid response.');}
 if(result.code!==200||typeof result.data?.content!=='string'||result.data.content.trim().length<40)throw new Error('This page could not be read. It may block automated access or require sign-in.');
 const escape=(value:unknown)=>String(value||'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 // Build five website imports: the service reports where it finally read the page; fetchWebsite checks that address too.
 let final='';try{const reported=new URL(String(result.data.url||''));if(['http:','https:'].includes(reported.protocol))final=reported.href;}catch{}
 return {html:'<title>'+escape(result.data.title||url.hostname)+'</title><main>'+escape(result.data.content)+'</main>',...(final?{url:final}:{})};
}

// Build five website imports: a short text file (robots.txt, a sitemap) read through the same extraction service, with
// no minimum length. Throws when the service cannot read it; the caller decides what that means.
export async function readerText(url:URL,apiKey=readerKey()):Promise<string>{
 const response=await fetch('https://r.jina.ai/',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json',Accept:'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},body:JSON.stringify({url:url.href}),signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw readerError(response);
 if(Number(response.headers.get('content-length')||0)>2000000)throw new Error('This file is too large.');
 const stream=response.body?.getReader();if(!stream)throw new Error('This file could not be read.');
 const parts:Uint8Array[]=[];let size=0;
 while(true){const {done,value}=await stream.read();if(done)break;size+=value.length;if(size>2000000){await stream.cancel();throw new Error('This file is too large.');}parts.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const value of parts){bytes.set(value,offset);offset+=value.length;}
 const body=new TextDecoder().decode(bytes);
 let result;try{result=JSON.parse(body);}catch{throw new Error('The extraction service returned an invalid response.');}
 if(result.code!==200||typeof result.data?.content!=='string')throw new Error('This file could not be read.');
 return result.data.content;
}
// Reads a text file at a public address: the host must resolve only to public addresses, as for pages.
export async function fetchWebsiteText(raw:string,{lookup=addressesFor,read=(url:URL)=>readerText(url)}:{lookup?:(host:string)=>Promise<string[]>,read?:(url:URL)=>Promise<string>}={}){
 const url=websiteUrl(raw);
 const addresses=await lookup(url.hostname);
 if(!addresses.length||addresses.some(ip=>!publicAddress(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
 return read(url);
}

// Build five website imports: the page's rendered HTML from the same extraction service (X-Return-Format: html). The site
// import uses it only for what the readable text loses: the page's canonical link and its links. The knowledge text
// still comes from readerPage. Same 2 MB cap and timeout; never used on the reply path.
export async function readerHtml(url:URL,apiKey=readerKey()):Promise<PageResult>{
 const response=await fetch('https://r.jina.ai/',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json',Accept:'application/json','X-Return-Format':'html',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},body:JSON.stringify({url:url.href}),signal:AbortSignal.timeout(45000)});
 if(!response.ok)throw readerError(response);
 if(Number(response.headers.get('content-length')||0)>2000000)throw new Error('This page is too large. Add a smaller page.');
 const stream=response.body?.getReader();if(!stream)throw new Error('The website returned no readable content.');
 const parts:Uint8Array[]=[];let size=0;
 while(true){const {done,value}=await stream.read();if(done)break;size+=value.length;if(size>2000000){await stream.cancel();throw new Error('This page is too large. Add a smaller page.');}parts.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const value of parts){bytes.set(value,offset);offset+=value.length;}
 let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new Error('The extraction service returned an invalid response.');}
 if(result.code!==200||typeof result.data?.content!=='string')throw new Error('This page could not be read. It may block automated access or require sign-in.');
 let final='';try{const reported=new URL(String(result.data.url||''));if(['http:','https:'].includes(reported.protocol))final=reported.href;}catch{}
 return {html:result.data.content,...(final?{url:final}:{})};
}
export async function readPublicHtml(url:URL,addresses:string[]){
 if(!addresses.length||addresses.some(ip=>!publicAddress(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
 return readerHtml(url);
}
export async function readPublicPage(url:URL,addresses:string[]){
 if(!addresses.length||addresses.some(ip=>!publicAddress(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
 return readerPage(url);
}
export async function fetchWebsite(raw:string,{lookup=addressesFor,read=readPublicPage}:{lookup?:(host:string)=>Promise<string[]>,read?:(url:URL,addresses:string[])=>Promise<PageResult>}={}){
 let url=websiteUrl(raw);
 for(let hop=0;hop<4;hop++){
 const addresses=await lookup(url.hostname);
 if(!addresses.length||addresses.some(ip=>!publicAddress(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
 const result=await read(url,addresses);
 if(!result.location){
  // Build five: where the reader ended up after following redirects must also be a public website address.
  if(result.url){
   const final=websiteUrl(result.url);
   if(final.href!==url.href){
    const reached=await lookup(final.hostname);
    if(!reached.length||reached.some(ip=>!publicAddress(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
    url=final;
   }
  }
  return {url:url.href,html:result.html||''};
 }
 if(hop===3)throw new Error('Too many website redirects. Use the final page address.');
 url=websiteUrl(new URL(result.location,url).href);
 }
 throw new Error('Website could not be read.');
}
