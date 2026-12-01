// Storage boundary for transcript imports and the draft Conversation Web. Imports live in the TranscriptImport
// table (CH14, migration 003), one row per import revision, scoped by workspace_id so tenant erasure and
// retention reach them. The draft Conversation Web stays on the tenant's draft BDConfigVersion record.
// Imports held on the draft record by the interim CH09 storage are copied into the table the first time they are
// read, and removed from the draft only after every copy has been written.
import {ensureDraft} from './bd.ts';
import {RETENTION_DAYS} from './transcript-import.ts';
export const IMPORT_LIMIT=10;
const META=['id','created_date','updated_date','created_by','created_by_id'];
const IMPORT_ID=/^import-[a-f0-9]{12}-[1-9]\d*$/;

export async function draftRecord(service:any,workspace:any,email=''){
 const {meta}=await ensureDraft(service,workspace,email);
 return service.entities.BDConfigVersion.get(meta.id);
}

const isLive=(item:any,now=Date.now())=>Date.parse(item?.expires_at)>now;

// The nested contract every stored import must meet. A failure stops the write; nothing is trimmed to fit.
export function importProblems(job:any){
 const problems:string[]=[];
 if(!job||typeof job!=='object'||Array.isArray(job))return ['not an object'];
 if(!IMPORT_ID.test(String(job.id||'')))problems.push('id');
 if(!Number.isInteger(job.revision)||job.revision<1)problems.push('revision');
 if(!/^[a-f0-9]{64}$/.test(String(job.checksum||'')))problems.push('checksum');
 if(!Number.isFinite(Date.parse(job.expires_at)))problems.push('expires_at');
 if(!['proposed','merged'].includes(job.status))problems.push('status');
 if(!Array.isArray(job.turns))problems.push('turns');
 if(!job.proposal||typeof job.proposal!=='object'||!Array.isArray(job.proposal.items))problems.push('proposal');
 for(const key of ['merged_items','resolved_items','flags'])if(job[key]!==undefined&&!Array.isArray(job[key]))problems.push(key);
 return problems;
}

// Row to job: the import's own id replaces the row id; fields this release does not know are kept.
const toJob=(row:any)=>{const job:any={};for(const [key,value] of Object.entries(row))if(!META.includes(key)&&key!=='workspace_id'&&key!=='import_id')job[key]=value;job.id=row.import_id;return job;};
const toRow=(workspaceId:string,job:any)=>{const {id,...rest}=job;return {...rest,workspace_id:workspaceId,import_id:id};};

async function rows(service:any,workspaceId:string){
 return service.entities.TranscriptImport.filter({workspace_id:workspaceId},'created_date',IMPORT_LIMIT*4);
}

async function moveLegacy(service:any,record:any,existing:any[]){
 const legacy=Array.isArray(record.transcript_imports)?record.transcript_imports:[];
 if(!legacy.length)return false;
 const known=new Set(existing.map(row=>row.import_id));
 for(const job of legacy.filter(item=>isLive(item)&&!known.has(item.id)&&!importProblems(item).length))
  await service.entities.TranscriptImport.create(toRow(record.workspace_id,job));
 await service.entities.BDConfigVersion.update(record.id,{transcript_imports:[]});
 return true;
}

export async function listImports(service:any,workspace:any,email=''){
 const record=await draftRecord(service,workspace,email);
 let stored=await rows(service,workspace.id);
 if(await moveLegacy(service,record,stored))stored=await rows(service,workspace.id);
 const now=Date.now();
 for(const row of stored.filter(row=>!isLive(row,now)))await service.entities.TranscriptImport.delete(row.id);
 return {record:{...record,transcript_imports:[]},imports:stored.filter(row=>isLive(row,now)).map(toJob)};
}

export async function saveImport(service:any,record:any,job:any){
 const problems=importProblems(job);
 if(problems.length)throw Error('Transcript import failed its storage contract: '+problems.join(', '));
 const workspaceId=String(record.workspace_id||'');
 if(!workspaceId)throw Error('Transcript imports need a workspace.');
 const existing=(await service.entities.TranscriptImport.filter({workspace_id:workspaceId,import_id:job.id},'created_date',2))[0];
 if(existing)await service.entities.TranscriptImport.update(existing.id,toRow(workspaceId,job));
 else await service.entities.TranscriptImport.create(toRow(workspaceId,job));
 const live=(await rows(service,workspaceId)).filter(row=>isLive(row));
 for(const row of live.slice(0,Math.max(0,live.length-IMPORT_LIMIT)))await service.entities.TranscriptImport.delete(row.id);
 return job;
}

export async function deleteImport(service:any,record:any,id:string){
 for(const row of await service.entities.TranscriptImport.filter({workspace_id:String(record.workspace_id||''),import_id:String(id)},'created_date',10))
  await service.entities.TranscriptImport.delete(row.id);
}

export const draftGraph=(record:any)=>({graph:record.conversation_web||null,revision:Number(record.conversation_web_revision)||0});
export async function saveDraftGraph(service:any,record:any,graph:any,revision:number){
 await service.entities.BDConfigVersion.update(record.id,{conversation_web:graph,conversation_web_revision:revision});
}

export const expiry=(now=new Date())=>new Date(now.getTime()+RETENTION_DAYS*86_400_000).toISOString();
