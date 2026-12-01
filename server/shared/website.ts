import {resolve4} from 'node:dns/promises';
import {isIP} from 'node:net';

type PageResult={location?:string,html?:string};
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
async function addressesFor(host:string):Promise<string[]>{
 let timer;try{return await Promise.race([resolve4(host).then(dnsIPv4),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Website lookup timed out.')),5000);})]);}
 finally{clearTimeout(timer);}
}
// The hosted platform rewrites numeric-IP HTTP requests and has no usable raw socket transport.
// Only the fixed extraction-service URL is fetched here; supplied URLs never become our fetch destination.
function readerKey(){try{return process.env.JINA_API_KEY?.trim();}catch{return undefined;}}
export async function readerPage(url:URL,apiKey=readerKey()):Promise<PageResult>{
 const response=await fetch('https://r.jina.ai/',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json',Accept:'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},body:JSON.stringify({url:url.href}),signal:AbortSignal.timeout(45000)});
 if(!response.ok)throw new Error(response.status===429?'Website extraction is busy. Please try again shortly.':'The public-page extraction service returned HTTP '+response.status+'.');
 if(Number(response.headers.get('content-length')||0)>2000000)throw new Error('This page is too large. Add a smaller page.');
 const stream=response.body?.getReader();if(!stream)throw new Error('The website returned no readable content.');
 const parts:Uint8Array[]=[];let size=0;
 while(true){const {done,value}=await stream.read();if(done)break;size+=value.length;if(size>2000000){await stream.cancel();throw new Error('This page is too large. Add a smaller page.');}parts.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const value of parts){bytes.set(value,offset);offset+=value.length;}
 let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new Error('The extraction service returned an invalid response.');}
 if(result.code!==200||typeof result.data?.content!=='string'||result.data.content.trim().length<40)throw new Error('This page could not be read. It may block automated access or require sign-in.');
 const escape=(value:unknown)=>String(value||'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 return {html:'<title>'+escape(result.data.title||url.hostname)+'</title><main>'+escape(result.data.content)+'</main>'};
}

export async function readPublicPage(url:URL,addresses:string[]){
 if(!addresses.length||addresses.some(ip=>!publicIPv4(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
 return readerPage(url);
}
export async function fetchWebsite(raw:string,{lookup=addressesFor,read=readPublicPage}={}){
 let url=websiteUrl(raw);
 for(let hop=0;hop<4;hop++){
 const addresses=await lookup(url.hostname);
 if(!addresses.length||addresses.some(ip=>!publicIPv4(ip)))throw new Error('Private or reserved website addresses cannot be imported.');
 const result=await read(url,addresses);
 if(!result.location)return {url:url.href,html:result.html||''};
 if(hop===3)throw new Error('Too many website redirects. Use the final page address.');
 url=websiteUrl(new URL(result.location,url).href);
 }
 throw new Error('Website could not be read.');
}
