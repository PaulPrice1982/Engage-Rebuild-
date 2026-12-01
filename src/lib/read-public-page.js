// Public Reader API only: no Base44 session, tenant documents or API credentials are sent.
export async function readPublicPageInBrowser(raw) {
 let url;
 try {url=new URL(/^https?:\/\//i.test(raw.trim())?raw.trim():'https://'+raw.trim());}catch{throw new Error('Enter a valid public HTTP or HTTPS page address.');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port||!url.hostname.includes('.')||/^[\d.]+$/.test(url.hostname)||url.hostname.includes(':')||/\.(local|internal|localhost|test|invalid|onion)$/.test(url.hostname))throw new Error('Use a public HTTP or HTTPS address without credentials or a custom port.');
 url.hash='';
 const response=await fetch('https://r.jina.ai/',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({url:url.href}),signal:AbortSignal.timeout(60000)});
 if(!response.ok)throw new Error(response.status===429?'The free public-page reader is busy. Please wait a minute and try again, or upload the page.':'The public-page reader could not read this page (HTTP '+response.status+'). Try uploading the page instead.');
 if(Number(response.headers.get('content-length')||0)>2000000)throw new Error('This page is too large. Add a smaller page.');
 const reader=response.body?.getReader();if(!reader)throw new Error('No readable page was returned.');
 const parts=[];let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2000000){await reader.cancel();throw new Error('This page is too large. Add a smaller page.');}parts.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
 let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new Error('The public-page reader returned an invalid response.');}
 const text=typeof result.data?.content==='string'?result.data.content.trim():'';
 if(result.code!==200||typeof text!=='string'||text.length<40)throw new Error('This page contains too little readable text. Try uploading the page instead.');
 if(text.length>400000)throw new Error('This page is too large. Add a smaller page.');
 return {url:url.href,title:String(result.data.title||url.hostname).slice(0,140),text};
}
