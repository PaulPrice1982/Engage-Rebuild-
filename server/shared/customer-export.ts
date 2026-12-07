// v0.7 staff console: data export for one customer (GDPR subject access or a customer leaving). Platform owners only.
//
// The request only queues a 'customer_export' background job (shared/jobs.ts). The worker reads the customer's
// records a page at a time and writes a zip straight to disk under STORAGE_PATH/exports, one JSON file per kind of
// record, so a large customer never sits in memory and visitor replies are not slowed. Credentials, tokens and other
// secrets are removed with the same redaction as the staff audit log. The download works for EXPORT_HOURS after the
// archive is ready; after that it is refused and the file is deleted.
import {open,mkdir,rm,stat} from 'node:fs/promises';
import path from 'node:path';
import {deflateRawSync} from 'node:zlib';
import * as zlib from 'node:zlib';
import {randomBytes} from 'node:crypto';
import {redact} from './staff-governance.ts';

export const EXPORT_HOURS=24;
export const exportRoot=()=>path.resolve(process.env.STORAGE_PATH||'var/uploads','exports');
const PAGE=500,MAX_ROWS=200_000;

// What goes in the archive: file name, entity and a label for the screen. Settings come from the workspace itself.
export const EXPORT_PARTS=[
 {file:'conversations.json',entity:'Conversation',label:'Conversations'},
 {file:'messages.json',entity:'Message',label:'Conversation messages'},
 {file:'leads.json',entity:'LeadRequest',label:'Leads'},
 {file:'lead-answers.json',entity:'LeadAnswer',label:'Lead answers'},
 {file:'lead-activity.json',entity:'LeadActivity',label:'Lead activity'},
 {file:'contacts.json',entity:'Contact',label:'Contacts'},
 {file:'callback-requests.json',entity:'CallbackRequest',label:'Callback requests'},
 {file:'bookings.json',entity:'Booking',label:'Bookings'},
 {file:'knowledge-sources.json',entity:'KnowledgeSource',label:'Knowledge sources'},
 {file:'knowledge-content.json',entity:'KnowledgeChunk',label:'Knowledge content'},
 {file:'enquiry-questions.json',entity:'BDQuestion',label:'Enquiry questions'},
 {file:'enquiry-setup.json',entity:'BDConfigVersion',label:'Enquiry setup'},
 {file:'callback-settings.json',entity:'CallbackConfig',label:'Callback settings'},
 {file:'assistant-guidance.json',entity:'AgentGuidance',label:'Assistant guidance'},
] as const;

// CRC-32 for the zip headers. zlib.crc32 exists from Node 22.2; the table version covers older runtimes.
let table:Uint32Array|null=null;
export function crc32(bytes:Buffer){
 const native=(zlib as any).crc32;if(typeof native==='function')return native(bytes)>>>0;
 if(!table){table=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c>>>0;}}
 let c=0xffffffff;for(const byte of bytes)c=table[(c^byte)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;
}

// A minimal zip writer (deflate, no zip64): entries are written one after another, then the central directory.
export async function createZipWriter(file:string){
 const handle=await open(file,'w');let offset=0;const central:Buffer[]=[];let count=0;
 const dosTime=(d:Date)=>({time:(d.getHours()<<11)|(d.getMinutes()<<5)|(Math.floor(d.getSeconds()/2)),date:((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate()});
 return {
  async add(name:string,content:string|Buffer){
   const raw=Buffer.isBuffer(content)?content:Buffer.from(content,'utf8'),data=deflateRawSync(raw),crc=crc32(raw),nameBytes=Buffer.from(name,'utf8'),{time,date}=dosTime(new Date());
   if(offset+data.length>0xfffffff0)throw Object.assign(new Error('This export is too large for one archive.'),{safe:true});
   const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(time,10);local.writeUInt16LE(date,12);
   local.writeUInt32LE(crc,14);local.writeUInt32LE(data.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(nameBytes.length,26);local.writeUInt16LE(0,28);
   const entry=Buffer.alloc(46);entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(0x0800,8);entry.writeUInt16LE(8,10);entry.writeUInt16LE(time,12);entry.writeUInt16LE(date,14);
   entry.writeUInt32LE(crc,16);entry.writeUInt32LE(data.length,20);entry.writeUInt32LE(raw.length,24);entry.writeUInt16LE(nameBytes.length,28);entry.writeUInt32LE(offset,42);
   central.push(entry,nameBytes);
   await handle.write(Buffer.concat([local,nameBytes]));await handle.write(data);offset+=30+nameBytes.length+data.length;count++;
  },
  async close(){
   const dir=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
   await handle.write(dir);await handle.write(end);await handle.close();return offset+dir.length+22;
  },
  async abort(){await handle.close().catch(()=>{});await rm(file,{force:true});},
 };
}

// Workspace settings without access keys, internal versions or anything credential-like.
export function exportSettings(workspace:any){
 const {access_version,embed_key,previous_agent_status,team_handover_cursors,learning_signal_hash,...rest}=workspace||{};
 return redact(rest);
}

async function allRows(service:any,name:string,workspaceId:string){
 const out:any[]=[];
 for(let skip=0;skip<MAX_ROWS;skip+=PAGE){
  const rows=await service.entities[name].filter({workspace_id:workspaceId},{sort:'created_date',limit:PAGE,skip});
  const list=Array.isArray(rows)?rows:rows?.items||[];out.push(...list.map((row:any)=>redact(row)));
  if(list.length<PAGE)break;
 }
 return out;
}

// Worker side: writes the archive and returns the job result. context is the runCheckpointedJob context.
export async function runCustomerExport(service:any,workspace:any,context:any){
 await mkdir(exportRoot(),{recursive:true});
 const token=randomBytes(16).toString('hex'),file=path.join(exportRoot(),token+'.zip'),zip=await createZipWriter(file);
 const counts:Record<string,number>={},total=EXPORT_PARTS.length+2;
 try{
  const profile=(await service.entities.CustomerProfile?.filter({workspace_id:workspace.id},'-created_date',1).catch(()=>[]))?.[0]||null;
  await zip.add('settings.json',JSON.stringify({workspace:exportSettings(workspace),company:profile?redact(profile):null},null,2));
  await context.step('settings',{done:1,total});
  for(const [index,part] of EXPORT_PARTS.entries()){
   if(context.cancelled())break;
   const rows=await allRows(service,part.entity,workspace.id);counts[part.entity]=rows.length;
   await zip.add(part.file,JSON.stringify(rows,null,2));
   await context.step(part.label,{done:index+2,total});
  }
  const generated=new Date().toISOString();
  await zip.add('README.txt',['Detent Engage data export','Customer: '+(workspace.business_name||workspace.id),'Created: '+generated+' (UTC)','',
   'Each JSON file holds one kind of record for this customer only. settings.json holds the workspace settings and company record.',
   'Passwords, keys, tokens and other credentials are never included. Encrypted conversation archives are not included; ask Detent if you need them.',
   '',...EXPORT_PARTS.map(part=>part.file+': '+(counts[part.entity]??0)+' records')].join('\r\n'));
  const size=await zip.close();
  return {file:token,size,generated_at:generated,expires_at:new Date(Date.now()+EXPORT_HOURS*3600_000).toISOString(),counts};
 }catch(error){await zip.abort();throw error;}
}

export const exportFile=(token:string)=>/^[a-f0-9]{32}$/.test(String(token||''))?path.join(exportRoot(),token+'.zip'):null;
export async function removeExportFile(token:string){const file=exportFile(token);if(file)await rm(file,{force:true}).catch(()=>{});}
export async function exportFileExists(token:string){const file=exportFile(token);if(!file)return false;return stat(file).then(()=>true,()=>false);}
// The view of an export job for the screen: never the file name.
export function publicExport(job:any,at=Date.now()){
 const result=job?.result||{},expired=!!result.expires_at&&Date.parse(result.expires_at)<=at;
 return {id:job.id,status:job.status,stage:job.stage||'',requested_by:job.requested_by||'',queued_at:job.queued_at||job.created_date||'',finished_at:job.finished_at||'',error:job.error||'',
  size:result.size||0,counts:result.counts||{},expires_at:result.expires_at||'',expired,downloadable:job.status==='completed'&&!!result.file&&!expired&&!result.removed};
}
