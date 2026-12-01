// CH09 storage boundary for transcript imports and the draft Conversation Web. Interim location: the tenant's
// draft enquiry configuration record (BDConfigVersion, status draft). It is tenant-scoped, separate from the
// knowledge tables and never copied into a published version. A dedicated TranscriptImport table needs a
// reviewed schema migration (CH14); only this module changes when that happens.
import {ensureDraft} from './bd.ts';
import {RETENTION_DAYS} from './transcript-import.ts';
export const IMPORT_LIMIT=10;

export async function draftRecord(service:any,workspace:any,email=''){
 const {meta}=await ensureDraft(service,workspace,email);
 return service.entities.BDConfigVersion.get(meta.id);
}

const live=(imports:any[],now=Date.now())=>(Array.isArray(imports)?imports:[]).filter(item=>Date.parse(item.expires_at)>now);

export async function listImports(service:any,workspace:any,email=''){
 const record=await draftRecord(service,workspace,email);
 return {record,imports:live(record.transcript_imports)};
}

export async function saveImport(service:any,record:any,job:any){
 const imports=[...live(record.transcript_imports).filter(item=>item.id!==job.id),job].slice(-IMPORT_LIMIT);
 await service.entities.BDConfigVersion.update(record.id,{transcript_imports:imports});
 return job;
}

export async function deleteImport(service:any,record:any,id:string){
 await service.entities.BDConfigVersion.update(record.id,{transcript_imports:live(record.transcript_imports).filter(item=>item.id!==id)});
}

export const draftGraph=(record:any)=>({graph:record.conversation_web||null,revision:Number(record.conversation_web_revision)||0});
export async function saveDraftGraph(service:any,record:any,graph:any,revision:number){
 await service.entities.BDConfigVersion.update(record.id,{conversation_web:graph,conversation_web_revision:revision});
}

export const expiry=(now=new Date())=>new Date(now.getTime()+RETENTION_DAYS*86_400_000).toISOString();
