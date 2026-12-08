// RC2.1 (auditor #44): one person's subject access or erasure request inside one customer. Platform owners only, with
// the same check as the whole-customer export and archive (requireStaffRole(user,'owner'), which includes every email in
// ENGAGE_PLATFORM_OWNERS). docs/PRIVACY-REQUESTS.md describes it; its manual SQL procedure stays as the fallback.
//
// Actions (each takes workspaceId and the person's email, phone or both; include and exclude adjust the conversations):
//  preview  counts by table and the conversations found, with how each was found. Nothing is changed or audited.
//  export   the subject access export as a JSON download. Audited (customer.subject_exported) with ids and counts.
//  erase    after confirm, with the request date and the second person who checked it: the subject ledger line is
//           written, then everything found is erased children first in one transaction, with the audit event
//           (customer.subject_erased) in the same transaction. Refused if the records changed since the preview.
// The person's email and phone are never logged, audited or stored in the ledger; a reason that contains them is refused.
import {appendFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {requireStaffRole,auditStaff} from '../../shared/staff-governance.ts';
import {subjectIdentifiers,findSubject,subjectPreview,subjectExport,eraseSubject,subjectAuditDetail,subjectTotal,mentionsSubject,validUkDate,subjectLedgerLine} from '../../shared/subject-request.ts';

// privacy-subject-erasures.jsonl sits beside PRIVACY_ERASURE_LEDGER (outside the database and its backups). A local or
// test server without PRIVACY_ERASURE_LEDGER uses its local data folder; production refuses to erase without it.
export function subjectLedgerFile(env:any=process.env){
 const ledger=String(env.PRIVACY_ERASURE_LEDGER||'').trim();
 if(ledger)return path.join(path.dirname(path.resolve(ledger)),'privacy-subject-erasures.jsonl');
 if(env.NODE_ENV==='production')return '';
 return path.resolve(env.LOCAL_DATA_DIR||'var/local-test','privacy-subject-erasures.jsonl');
}
const ids=(value:any)=>Array.isArray(value)?value.slice(0,500).map((item:any)=>String(item||'').slice(0,64)).filter(Boolean):[];
const slug=(value:any)=>String(value||'customer').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'customer';
type Options={lock?:(key:string,work:()=>Promise<any>)=>Promise<any>,writeLedger?:(line:string)=>Promise<void>,now?:()=>Date,env?:any};

export default async function(req:Request,{lock=atomic,writeLedger,now=()=>new Date(),env=process.env}:Options={}){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  const denied=requireStaffRole(user,'owner');if(denied)return denied;
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole;
  if(!['preview','export','erase'].includes(String(body.action)))return Response.json({error:'Unknown action.'},{status:400});
  const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
  if(!workspace)return Response.json({error:'Customer not found.'},{status:404});
  const subject=subjectIdentifiers(body);
  if('error' in subject)return Response.json({error:subject.error},{status:400});
  const choice={include:ids(body.include),exclude:ids(body.exclude)};
  const find=()=>findSubject(service,workspace.id,subject,choice);
  if(body.action==='preview')return Response.json(subjectPreview(await find()));
  const reason=String(body.reason||'').trim().slice(0,500);
  if(reason.length<5)return Response.json({error:'Give a reason, for example the request reference.'},{status:400});
  if(mentionsSubject(reason,subject))return Response.json({error:'Leave the person’s email address and phone number out of the reason. It is recorded in the audit log.'},{status:400});
  if(body.action==='export'){
   const plan=await find(),at=now();
   await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.subject_exported',after:subjectAuditDetail(plan),reason});
   const name='engage-subject-access-'+slug(workspace.business_name)+'-'+at.toISOString().slice(0,10).replaceAll('-','')+'.json';
   return new Response(JSON.stringify(subjectExport(plan,workspace,subject,at),null,2),{status:200,headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'no-store'}});
  }
  // erase
  if(body.confirm!==true)return Response.json({error:'Confirm the erasure first.'},{status:400});
  const requestReceived=String(body.requestReceived||'').trim();
  if(!validUkDate(requestReceived,now()))return Response.json({error:'Enter the date the request arrived as DD/MM/YYYY (not in the future).'},{status:400});
  const by=String(user.email||'').trim().toLowerCase(),checkedBy=String(body.checkedBy||'').trim().toLowerCase().slice(0,254);
  if(checkedBy.length<3)return Response.json({error:'Name the second person who checked the identifiers and counts.'},{status:400});
  if(checkedBy===by)return Response.json({error:'The second check must be done by someone else.'},{status:400});
  if(mentionsSubject(checkedBy,subject))return Response.json({error:'The second person must be a Detent colleague, not the person making the request.'},{status:400});
  const file=subjectLedgerFile(env);
  if(!file&&!writeLedger)return Response.json({error:'The subject erasure ledger is not configured (PRIVACY_ERASURE_LEDGER). Nothing was erased. Use the manual procedure or ask the engineering contact.'},{status:409});
  const ledger=writeLedger||(async(line:string)=>{await mkdir(path.dirname(file),{recursive:true});await appendFile(file,line+'\n',{encoding:'utf8',flush:true});});
  const expected=Number(body.expectedTotal);
  const result=await lock(workspace.id,async()=>{
   const plan=await find();
   if(!Number.isInteger(expected)||expected!==subjectTotal(plan))return {changed:true,preview:subjectPreview(plan)};
   if(!subjectTotal(plan))return {empty:true};
   const erasedAt=now().toISOString();
   // The ledger line is written before anything is erased (as the whole-customer purge does), so an erasure is never
   // missing from it after a restore. If the erasure then fails it rolls back, and the line only repeats a request.
   const erased=await eraseSubject(service,plan,(_key,work)=>work(),async()=>ledger(subjectLedgerLine({workspaceId:workspace.id,subject,erasedAt,requestReceived,by,checkedBy})));
   await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.subject_erased',after:subjectAuditDetail(plan,{erased_at:erasedAt,request_received:requestReceived,checked_by:checkedBy}),reason});
   return {erased,erasedAt,total:subjectTotal(plan)};
  });
  if(result.changed)return Response.json({error:'The records changed since the preview. Check the new counts and erase again.',preview:result.preview},{status:409});
  if(result.empty)return Response.json({error:'Nothing was found to erase.'},{status:404});
  return Response.json({erased:result.erased,total:result.total,erasedAt:result.erasedAt,notice:'Erased '+result.total.toLocaleString('en-GB')+' records and recorded the erasure in the subject ledger and the audit log.'});
 }catch{
  // Never log the request body: it holds the person's email or phone.
  console.error(JSON.stringify({event:'subject_request_failed'}));
  return Response.json({error:'The request could not be completed. Nothing was erased unless it says so. Please try again.'},{status:500});
 }
}
