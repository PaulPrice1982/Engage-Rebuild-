// v0.7 handoff stream: Team calendars page (named people, their hours, services and calendars, and routing rules).
import {createClientFromRequest} from '../../runtime/client.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {teamContext,audit} from '../../shared/team-access.ts';
import {teamSettings,savePerson,removePerson,saveRouting} from '../../shared/team-calendars.ts';
const view=(p:any)=>p&&({name:p.name,email:p.email,active:p.active,hours:p.hours,services:p.services,calendar:p.calendar});
export default async function(req:Request){try{
 const body:any=await req.json().catch(()=>({})),client=createClientFromRequest(req);
 const {user,workspace}=await teamContext(client,req,body.workspaceId);
 const action=String(body.action||'get');
 if(action==='savePerson'){const r=await savePerson(workspace,body.person||{},user.email);await audit(user,workspace.id,'team_calendars.person',view(r.before),view(r.after));}
 else if(action==='removePerson'){const before=await removePerson(workspace,body.personId);await audit(user,workspace.id,'team_calendars.person_removed',view(before),null);}
 else if(action==='saveRouting'){const r=await saveRouting(workspace,body.routing||{},user.email);await audit(user,workspace.id,'team_calendars.routing',r.before&&{enabled:r.before.enabled,rules:r.before.rules,fallback:r.before.fallback},{enabled:r.after.enabled,rules:r.after.rules,fallback:r.after.fallback});}
 else if(action!=='get')fail(400,'Unknown action.');
 return Response.json(await teamSettings(workspace));
}catch(error){const status=error instanceof HttpError?error.status:500;return Response.json({error:status<500?(error as Error).message:'Team calendars could not be saved. Please retry.'},{status});}}
