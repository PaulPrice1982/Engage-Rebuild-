import {entities} from './store.ts';
import {recordModelUsage} from '../shared/usage.ts';
import {smtpSettings} from './smtp.ts';
import {sendRecorded} from '../shared/communications.ts';
import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import mammoth from 'mammoth';
import {checkZipLimits} from '../shared/xlsx-lite.ts';
import {PDFParse} from 'pdf-parse';
// v0.7 (staff2): a caller that passes `log` gets the outcome written to the communications log (template, recipient,
// time and delivery status; never the body). Callers without `log` (visitor booking emails) are not logged.
export async function sendEmail({log,...message}:any){
 if(!log)return deliverEmail(message);
 return sendRecorded({entities:entities()},deliverEmail,message,log);
}
// replyTo: one plain address (the business's contact email on a visitor email), so a reply reaches the business.
const REPLY_TO=/^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/;
async function deliverEmail({to,subject,body,html:givenHtml=undefined,template_name,variables={},attachments=undefined,replyTo=undefined}:any){
 const reply=typeof replyTo==='string'&&replyTo.length<=254&&REPLY_TO.test(replyTo)?replyTo:undefined;
 if(process.env.ENGAGE_LOCAL_TEST==='true'){
  // Local test outbox: each message is written whole in outbox.staging, then renamed into outbox, so a reader never sees
  // a half-written message (the background job runner sends while tests read the outbox; a partial file broke readers
  // under load). A rename within one directory tree is atomic.
  const root=process.env.LOCAL_DATA_DIR||'var/local-test',directory=path.join(root,'outbox'),staging=path.join(root,'outbox.staging');
  await mkdir(directory,{recursive:true});await mkdir(staging,{recursive:true});
  const name=Date.now()+'-'+randomBytes(6).toString('hex')+'.json';
  await writeFile(path.join(staging,name),JSON.stringify({to,subject,body,...(reply?{replyTo:reply}:{}),...(givenHtml?{html:givenHtml}:{}),template_name,variables,attachments:attachments?.map((a:any)=>({filename:a.filename,bytes:a.content?.length||0})),created_at:new Date().toISOString()},null,2));
  await rename(path.join(staging,name),path.join(directory,name));return {sent:true,local:true};
 }

 // v0.7 handover: a caller may pass its own html (every visitor value in it already escaped).
 let html=givenHtml;if(template_name){if(!['BookingConfirmed','BookingChanged','BookingAttention'].includes(template_name))throw new Error('Unknown email template');html=await readFile(new URL('../emails/'+template_name+'.html',import.meta.url),'utf8');for(const[k,v]of Object.entries(variables))html=html.replaceAll('{{'+k+'}}',String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)));}
 // v0.7 handoff stream: approved content PDFs are attached (attachments are passed straight to the SMTP sender).
 await smtpSettings.send({to,subject,text:body,html,...(reply?{replyTo:reply}:{}),...(attachments?{attachments}:{})});return {sent:true};
}
// accept(text) lets the caller refuse a file before it is stored (for example example conversations, which are not
// knowledge); a refused file is never written to private storage and has no file_uri.
export async function extractDocument(file:File,{accept}:{accept?:(text:string)=>boolean}={}){const buffer=Buffer.from(await file.arrayBuffer());let text='';if(/\.docx$/i.test(file.name)){checkZipLimits(buffer);text=(await mammoth.extractRawText({buffer})).value;}else{const parser=new PDFParse({data:buffer});try{text=(await parser.getText()).text;}finally{await parser.destroy();}}if(accept&&!accept(text))return {text,file_uri:''};const key=randomBytes(24).toString('hex')+(/\.docx$/i.test(file.name)?'.docx':'.pdf');const dir=path.resolve(process.env.STORAGE_PATH||'var/uploads');await mkdir(dir,{recursive:true});await writeFile(path.join(dir,key),buffer,{flag:'wx'});return {text,file_uri:'local-private:'+key};}
export async function invokeLLM(request:any){if(!process.env.OPENAI_API_KEY)throw new Error('Configure OPENAI_API_KEY on the API service.');if(request.file_urls?.length)throw new Error('Use local document extraction.');const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OPENAI_MODEL||'gpt-4.1-mini',input:request.prompt,store:false,max_output_tokens:4000,...(request.response_json_schema?{text:{format:{type:'json_schema',name:'engage_result',strict:false,schema:request.response_json_schema}}}:{})}),signal:AbortSignal.timeout(60000)});if(!response.ok)throw new Error('AI provider request failed ('+response.status+').');const data:any=await response.json();await recordModelUsage({entities:entities()}, {id:request.usage_workspace_id||'__platform__'},'openai',process.env.OPENAI_MODEL||'gpt-4.1-mini',data);if(data.status!=='completed')throw new Error('AI provider did not complete the response.');const output=(data.output||[]).flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('');return request.response_json_schema?JSON.parse(output):output;}
export const integrations={Core:{InvokeLLM:invokeLLM,SendEmail:sendEmail}};
