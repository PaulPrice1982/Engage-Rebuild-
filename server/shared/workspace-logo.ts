// Spec v3.2 E2: an uploaded logo for the chat avatar and launcher.
//
// Rules: PNG, JPEG, SVG or WebP, up to 1 MB. Raster images are resized to 256 by 256 in the browser before upload
// (no image library is a dependency of the API, and a native one such as sharp would change the IIS and container
// builds), and the API checks the real dimensions so nothing larger than 256 by 256 is ever stored. SVG is cleaned
// here: scripts and event handlers are removed; external references, entity declarations and embedded HTML are
// refused. Files live under STORAGE_PATH/logos/<workspaceId>/<hash>.<ext>, are written only for the signed-in
// workspace and are served by Engage over HTTPS with long cache headers at an address that contains the content hash,
// so the address changes whenever the logo changes.
import {createHash} from 'node:crypto';
import path from 'node:path';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {logoPath} from './logo-url.mjs';
export {logoPath,effectiveLogoUrl} from './logo-url.mjs';

export const LOGO_MAX_BYTES=1024*1024;
export const LOGO_SIZE=256;
export const LOGO_TYPES:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/svg+xml':'svg','image/webp':'webp'};
export const LOGO_MESSAGES={
 type:'Choose a PNG, JPEG, SVG or WebP image.',
 size:'The logo must be 1 MB or smaller. Choose a smaller file.',
 empty:'The logo file is empty. Choose another file.',
 mismatch:'The file does not match its type. Choose a PNG, JPEG, SVG or WebP image.',
 dimensions:'The logo could not be read. Choose another image.',
 tooLarge:'The logo must be resized to 256 by 256 pixels. Upload it again from Assistant settings.',
 svg:'This SVG cannot be used because it links to other files or contains embedded content. Export a plain SVG and try again.',
};
export class LogoError extends Error{constructor(message:string){super(message);this.name='LogoError';}}

const WORKSPACE=/^[A-Za-z0-9_-]{1,80}$/;
const HASH=/^[a-f0-9]{32}$/;
export const validWorkspaceId=(value:any)=>WORKSPACE.test(String(value??''));
export const validLogoName=(hash:any,ext:any)=>HASH.test(String(hash??''))&&Object.values(LOGO_TYPES).includes(String(ext??''));

// The real type from the file's first bytes; the declared type must agree.
export function sniffType(bytes:Buffer){
 if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))return 'image/png';
 if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
 if(bytes.length>=12&&bytes.toString('latin1',0,4)==='RIFF'&&bytes.toString('latin1',8,12)==='WEBP')return 'image/webp';
 const head=bytes.subarray(0,2048).toString('utf8').replace(/^﻿/,'').trimStart();
 if(/^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^\[>]*(?:\[[\s\S]*?\])?\s*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head))return 'image/svg+xml';
 return '';
}

// Width and height of a PNG, JPEG or WebP, read from its header. Null when it cannot be read.
export function rasterSize(bytes:Buffer,type:string):{width:number,height:number}|null{
 try{
  if(type==='image/png'){if(bytes.toString('latin1',12,16)!=='IHDR')return null;return {width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};}
  if(type==='image/jpeg'){
   let i=2;
   while(i+9<bytes.length){
    if(bytes[i]!==0xff){i++;continue;}
    const marker=bytes[i+1];
    if(marker===0xd8||marker===0x01||(marker>=0xd0&&marker<=0xd7)){i+=2;continue;}
    const length=bytes.readUInt16BE(i+2);
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return {height:bytes.readUInt16BE(i+5),width:bytes.readUInt16BE(i+7)};
    i+=2+length;
   }
   return null;
  }
  if(type==='image/webp'){
   const chunk=bytes.toString('latin1',12,16);
   if(chunk==='VP8X')return {width:1+bytes.readUIntLE(24,3),height:1+bytes.readUIntLE(27,3)};
   if(chunk==='VP8L'){const b=bytes.readUInt32LE(21);return {width:1+(b&0x3fff),height:1+((b>>14)&0x3fff)};}
   if(chunk==='VP8 ')return {width:bytes.readUInt16LE(26)&0x3fff,height:bytes.readUInt16LE(28)&0x3fff};
   return null;
  }
 }catch{return null;}
 return null;
}

// SVG cleaning. The document is read tag by tag and written out again from what was read, so what is stored is
// exactly what was checked. Removed: <script> (with its content), on* event attributes, comments, processing
// instructions and editor metadata. Refused: DOCTYPE or ENTITY declarations, links to anything outside the file,
// javascript: or data: addresses, CSS imports, and elements that embed other content (foreignObject, iframe ...).
const ELEMENTS=new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','textpath','defs','lineargradient','radialgradient','stop','clippath','mask','title','desc','use','symbol','pattern','style','filter','fegaussianblur','feoffset','feblend','fecolormatrix','fecomposite','feflood','femerge','femergenode','fedropshadow','marker']);
const DROP_WITH_CONTENT=new Set(['script','metadata']);
const REFUSE=new Set(['foreignobject','iframe','embed','object','image','feimage','animate','animatetransform','animatemotion','set','a','audio','video','canvas','handler','listener','link','meta','base']);
const ATTRIBUTE=/\s+([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const unsafeValue=(value:string)=>{
 const v=value.replace(/&#x?[0-9a-f]+;?/gi,'').replace(/[\s\u0000-\u001f]+/g,'').toLowerCase();
 return /javascript:|vbscript:|data:|@import|expression\(/.test(v)||/url\((?!['"]?#)/.test(v);
};
export function sanitiseSvg(source:string){
 let text=String(source||'').replace(/^﻿/,'');
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw new LogoError(LOGO_MESSAGES.svg);
 text=text.replace(/<\?[\s\S]*?\?>/g,'').replace(/<!--[\s\S]*?-->/g,'');
 const out:string[]=[];const stack:string[]=[];let dropDepth=0,rootSeen=false,i=0;
 const tag=/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=\/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/y;
 while(i<text.length){
  const lt=text.indexOf('<',i);
  const chunk=lt===-1?text.slice(i):text.slice(i,lt);
  if(chunk){if(!dropDepth&&stack.length){if(stack.at(-1)==='style'&&unsafeValue(chunk))throw new LogoError(LOGO_MESSAGES.svg);out.push(chunk.replace(/>/g,stack.at(-1)==='style'?'>':'&gt;'));}}
  if(lt===-1)break;
  if(text.startsWith('<![CDATA[',lt)){
   const end=text.indexOf(']]>',lt);if(end===-1||stack.at(-1)!=='style')throw new LogoError(LOGO_MESSAGES.svg);
   const css=text.slice(lt+9,end);if(unsafeValue(css)||/</.test(css))throw new LogoError(LOGO_MESSAGES.svg);
   if(!dropDepth)out.push(css);i=end+3;continue;
  }
  tag.lastIndex=lt;const match=tag.exec(text);
  if(!match)throw new LogoError(LOGO_MESSAGES.svg);
  i=tag.lastIndex;
  const [,closing,rawName,rawAttributes,selfClosing]=match;
  const qualified=rawName.toLowerCase();
  const prefixed=qualified.includes(':')&&!qualified.startsWith('svg:');
  const name=qualified.replace(/^svg:/,'');
  if(closing){
   if(dropDepth){if(DROP_WITH_CONTENT.has(name)||prefixed)dropDepth--;continue;}
   if(stack.at(-1)!==name)throw new LogoError(LOGO_MESSAGES.svg);
   stack.pop();out.push('</'+name+'>');continue;
  }
  if(REFUSE.has(name))throw new LogoError(LOGO_MESSAGES.svg);
  if(dropDepth||DROP_WITH_CONTENT.has(name)||prefixed){if(!selfClosing)dropDepth++;continue;}
  if(!ELEMENTS.has(name))throw new LogoError(LOGO_MESSAGES.svg);
  if(!stack.length){if(name!=='svg'||rootSeen)throw new LogoError(LOGO_MESSAGES.svg);rootSeen=true;}
  const kept:string[]=[];
  for(const attribute of rawAttributes.matchAll(ATTRIBUTE)){
   const key=attribute[1],lower=key.toLowerCase(),value=attribute[2]??attribute[3]??attribute[4]??'';
   if(/^on/.test(lower))continue;
   if(!/^[a-z_][\w.:-]*$/i.test(key)||value.includes('<'))throw new LogoError(LOGO_MESSAGES.svg);
   if(lower.includes(':')&&!['xlink:href','xml:space','xmlns:xlink','xmlns:svg'].includes(lower))continue;
   if((lower==='href'||lower==='xlink:href')&&!value.trim().startsWith('#'))throw new LogoError(LOGO_MESSAGES.svg);
   if(lower==='xmlns'&&value!=='http://www.w3.org/2000/svg')continue;
   if(unsafeValue(value))throw new LogoError(LOGO_MESSAGES.svg);
   kept.push(' '+key+'="'+value.replace(/"/g,'&quot;')+'"');
  }
  if(name==='svg'&&stack.length===0&&!kept.some(a=>a.startsWith(' xmlns=')))kept.unshift(' xmlns="http://www.w3.org/2000/svg"');
  out.push('<'+name+kept.join('')+(selfClosing?'/>':'>'));
  if(!selfClosing)stack.push(name);
 }
 if(!rootSeen||stack.length||dropDepth)throw new LogoError(LOGO_MESSAGES.svg);
 return out.join('').trim();
}

// Checks an upload and returns exactly the bytes to store with their details. Throws LogoError with a clear message.
export function prepareLogo({contentType,bytes}:{contentType:any,bytes:Buffer}){
 const declared=String(contentType||'').toLowerCase().split(';')[0].trim();
 if(!LOGO_TYPES[declared])throw new LogoError(LOGO_MESSAGES.type);
 if(!bytes?.length)throw new LogoError(LOGO_MESSAGES.empty);
 if(bytes.length>LOGO_MAX_BYTES)throw new LogoError(LOGO_MESSAGES.size);
 const actual=sniffType(bytes);
 if(actual!==declared)throw new LogoError(actual?LOGO_MESSAGES.mismatch:LOGO_MESSAGES.type);
 let stored=bytes,width=LOGO_SIZE,height=LOGO_SIZE;
 if(declared==='image/svg+xml'){
  stored=Buffer.from(sanitiseSvg(bytes.toString('utf8')),'utf8');
  if(stored.length>LOGO_MAX_BYTES)throw new LogoError(LOGO_MESSAGES.size);
 }else{
  const size=rasterSize(bytes,declared);
  if(!size||!size.width||!size.height)throw new LogoError(LOGO_MESSAGES.dimensions);
  if(size.width>LOGO_SIZE||size.height>LOGO_SIZE)throw new LogoError(LOGO_MESSAGES.tooLarge);
  ({width,height}=size);
 }
 const hash=createHash('sha256').update(stored).digest('hex').slice(0,32);
 return {bytes:stored,asset:{hash,type:declared,ext:LOGO_TYPES[declared],bytes:stored.length,width,height}};
}

// Storage. Every path is built from the authenticated workspace id and a checked hash, never from the request path.
export const logoRoot=()=>path.resolve(process.env.STORAGE_PATH||'var/uploads','logos');
const folder=(workspaceId:string)=>{if(!validWorkspaceId(workspaceId))throw Error('Invalid workspace.');return path.join(logoRoot(),workspaceId);};
const fileFor=(workspaceId:string,hash:string,ext:string)=>{if(!validLogoName(hash,ext))throw Error('Invalid logo name.');return path.join(folder(workspaceId),hash+'.'+ext);};
export async function storeLogo(workspaceId:string,prepared:{bytes:Buffer,asset:any}){
 const dir=folder(workspaceId),target=fileFor(workspaceId,prepared.asset.hash,prepared.asset.ext),temporary=target+'.'+process.pid+'.'+Date.now()+'.tmp';
 await mkdir(dir,{recursive:true});await writeFile(temporary,prepared.bytes);await rename(temporary,target);
 return target;
}
export async function readLogo(workspaceId:string,hash:string,ext:string){
 try{return await readFile(fileFor(workspaceId,hash,ext));}catch(error:any){if(error?.code==='ENOENT')return null;throw error;}
}
// Removes every stored logo of the workspace except `keep` (the current one), or all of them.
export async function removeLogos(workspaceId:string,keep:{hash:string,ext:string}|null=null){
 const {readdir}=await import('node:fs/promises');
 let names:string[]=[];try{names=await readdir(folder(workspaceId));}catch(error:any){if(error?.code==='ENOENT')return;throw error;}
 for(const name of names)if(!keep||name!==keep.hash+'.'+keep.ext)await rm(path.join(folder(workspaceId),name),{force:true});
}
export const purgeWorkspaceLogos=(workspaceId:string)=>rm(folder(workspaceId),{recursive:true,force:true});

// The public response for GET /api/logo/<workspace>/<hash>.<ext>. Only the workspace's current logo is served; an
// older address of the same workspace is redirected (not cached) to the current one, so a launcher installed before a
// change still shows the current logo, and a removed logo returns 404 so the launcher falls back to the default mark.
export async function logoResponse({workspaceId,file,getWorkspace,read=readLogo}:{workspaceId:string,file:string,getWorkspace:(id:string)=>Promise<any>,read?:typeof readLogo}){
 const match=/^([a-f0-9]{32})\.([a-z]{3,4})$/.exec(String(file||''));
 if(!validWorkspaceId(workspaceId)||!match||!validLogoName(match[1],match[2]))return {status:404};
 const workspace=await getWorkspace(workspaceId).catch(()=>null);
 const asset=workspace?.id===workspaceId?workspace.logo_asset:null;
 if(!asset?.hash||!validLogoName(asset.hash,asset.ext))return {status:404};
 if(asset.hash!==match[1]||asset.ext!==match[2])return {status:302,location:logoPath(workspace),headers:{'Cache-Control':'no-store'}};
 const bytes=await read(workspaceId,asset.hash,asset.ext);
 if(!bytes)return {status:404};
 return {status:200,bytes,headers:{'Content-Type':asset.type,'Cache-Control':'public, max-age=31536000, immutable','ETag':'"'+asset.hash+'"',
  'Cross-Origin-Resource-Policy':'cross-origin','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox",'X-Content-Type-Options':'nosniff'}};
}
