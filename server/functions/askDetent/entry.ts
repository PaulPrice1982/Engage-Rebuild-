import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {helpAccess,helpLibrary,answerHelp,editHelp,HelpInputError} from '../../shared/ask-detent.ts';
import {hiddenHelpKey} from '../../shared/entitlements.ts';
export default async function(req:Request){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in to use Ask Detent.'},{status:401});
 const body=await req.json(),service=client.asServiceRole;
 const managing=['adminList','saveDraft','publish','unpublish','restore'].includes(body.action);
 if(managing&&user.role!=='admin')return Response.json({error:'Only Detent super admins can manage Ask Detent knowledge.'},{status:403});
 if(!await helpAccess(service,user,body.workspaceId))return Response.json({error:'Ask Detent is available to active customer portal accounts.'},{status:403});
 // v0.7 day-one gating: customers do not see guides for features that are not part of their plan; Detent staff see all.
 const workspace=user.role==='admin'?null:await service.entities.Workspace.get(String(body.workspaceId)).catch(()=>null);
 const hide=(key:string)=>!!workspace&&hiddenHelpKey(workspace,key);
 if(body.action==='list'||body.action==='adminList')return Response.json({articles:await helpLibrary(service,body.action==='adminList',hide)});
 if(body.action==='ask'){const result=await answerHelp(service,user,body,hide);return Response.json(result,{status:result.limited?429:200});}
 if(managing)return Response.json({articles:await editHelp(service,user,body)});
 return Response.json({error:'Choose a valid Ask Detent action.'},{status:400});
}catch(error){const input=error instanceof HelpInputError||error instanceof SyntaxError;return Response.json({error:input?error.message:'Ask Detent could not complete that request. Please retry.'},{status:input?400:500});}}
