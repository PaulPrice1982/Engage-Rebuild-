import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {validateAI,tenantAI} from '../../shared/ai.ts';
import {auditStaff,changedFields} from '../../shared/staff-governance.ts';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Only super admins can change AI and voice settings.'},{status:403});
 const body=await req.json(),workspace=await base44.asServiceRole.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Workspace not found.'},{status:404});
 let changes;try{changes=validateAI({...tenantAI(workspace),...body.settings});}catch(error){return Response.json({error:error.message},{status:400});}
 if(changes.answer_provider==='openai'&&!process.env.OPENAI_API_KEY)return Response.json({error:'Add OPENAI_API_KEY to the API service environment before activating OpenAI answers.'},{status:400});
 if(changes.answer_provider==='anthropic'&&!process.env.ANTHROPIC_API_KEY)return Response.json({error:'Add an API key in Anthropic integration before activating Claude answers.'},{status:400});
 await base44.asServiceRole.entities.Workspace.update(workspace.id,changes);
 const diff=changedFields(tenantAI(workspace),changes,Object.keys(changes));
 if(diff.changed.length)await auditStaff(base44.asServiceRole,user,{workspaceId:workspace.id,action:'customer.ai_settings_saved',before:diff.before,after:diff.after});
 return Response.json({workspace:{...workspace,...changes}});
 }catch{return Response.json({error:'AI settings could not be saved.'},{status:500});}
}
