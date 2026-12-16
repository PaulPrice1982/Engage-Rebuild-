// Build 6.1 (2026.12.16v0.16): Conversation behaviour for live voice (customer portal, Voice & region, and the staff
// view of the same page). See server/shared/voice-conversation-settings.ts for what is stored and how a call uses it.
//
// Who can do what:
//  - the business's primary admin and its admins (and Detent staff) can change the settings and reset them;
//  - the business's other users (agent users) can read them only;
//  - only Detent staff can switch "MCP servers allowed" for a workspace (off for every workspace by default). The change
//    is written to the staff audit log with the staff user and time, before the switch changes. Owners see "Not available yet"
//    and the API refuses any MCP change. MCP servers themselves are not offered yet (MCP_STATUS): even with the gate on,
//    registering one is refused, so no MCP address or secret is ever stored.
// A save writes the Workspace row, which clears the configuration cache, so the next voice call uses it.
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {customerRoleFor} from '../../shared/workspace-users.ts';
import {isStaff} from '../../shared/staff-governance.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {moveSwitchOn} from '../../shared/booking-move.ts';
import {liveSpeakerSilenceMs} from '../../runtime/live-brain-voice.ts';
import {VOICE_CONVERSATION_FIELD,VOICE_FUNCTIONS,LIMITS,RECOMMENDED,TURN_MODES,EAGERNESS,MCP_STATUS,SettingsError,
 validateVoiceConversation,readVoiceConversation,effectiveVoiceConversation} from '../../shared/voice-conversation-settings.ts';

const json=(body:any,status=200)=>Response.json(body,{status});
export const MCP_GATE_FIELD='mcp_servers_allowed';
// v0.16.1 (audit): says plainly that the feature has not shipped, whatever the staff switch says.
export const AVAILABLE_ON_REQUEST='Not available yet. Connecting your own MCP servers is coming soon.';

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),user:any=await requestUser(base44,req);
  if(!user)return json({error:'Sign in.'},401);
  const body:any=await req.json().catch(()=>({}));
  if(!body.workspaceId)return json({error:'No workspace selected.'},400);
  const service=base44.asServiceRole;
  const workspace=await service.entities.Workspace.get(String(body.workspaceId)).catch(()=>null);
  if(!workspace)return json({error:'Workspace not found.'},404);
  if(user.pilot_workspace_id&&user.pilot_workspace_id!==workspace.id)return json({error:'You do not have access to this.'},403);
  const staffUser=user.role==='admin';
  if(!staffUser&&workspace.customer_state&&workspace.customer_state!=='active')return json({error:'This customer account is suspended or deleted. Contact Detent.'},403);
  const role=staffUser?'detent_staff':customerRoleFor(workspace,user.email);
  if(!role)return json({error:'You do not have access to this.'},403);
  const canEdit=role==='detent_staff'||role==='primary_admin'||role==='customer_admin';
  const silenceDefault=liveSpeakerSilenceMs();
  const gateOn=(ws:any)=>ws?.[MCP_GATE_FIELD]===true;

  const payload=(ws:any)=>{
   const off=new Set(effectiveVoiceConversation(ws,{silenceDefault}).functions_off);
   return {canEdit,staff:isStaff(user),
    settings:effectiveVoiceConversation(ws,{silenceDefault}),
    customised:Object.keys(readVoiceConversation(ws)).length>0,
    recommended:{...RECOMMENDED,silence_duration_ms:silenceDefault,functions_off:[]},
    limits:LIMITS,modes:TURN_MODES,eagerness:EAGERNESS,
    functions:VOICE_FUNCTIONS.map((f:any)=>({key:f.key,label:f.label,help:f.help,locked:!!f.locked,on:!off.has(f.key),...(f.warning?{warning:f.warning}:{}),...(f.booking?{booking:true}:{})})),
    // The voice assistant never moves a booking; the team's switch is shown so the owner sees both in one place.
    moveBookings:moveSwitchOn(ws),
    // MCP: the staff gate, then the feature itself. Never any address, header or secret.
    mcp:gateOn(ws)?{allowed:true,available:MCP_STATUS.available,message:MCP_STATUS.reason,servers:[]}:{allowed:false,available:false,message:AVAILABLE_ON_REQUEST,servers:[]}};
  };

  if(body.action==='get')return json(payload(workspace));

  if(body.action==='set_mcp_gate'){
   // Staff only, audited. A customer admin calling this directly is refused.
   if(!isStaff(user))return json({error:'Only Detent staff can change this.'},403);
   if(typeof body.allowed!=='boolean')return json({error:'Choose on or off.'},400);
   const before=gateOn(workspace);
   if(before===body.allowed)return json(payload(workspace));
   // v0.16.1 (audit): the audit record is written first; if it cannot be written the switch is not changed.
   try{await recordStaffAudit(service,{workspaceId:workspace.id,actor:String(user.email||user.id||''),action:'voice.mcp_servers_allowed',before:{allowed:before},after:{allowed:body.allowed},by:'detent_staff',reason:String(body.reason||'').slice(0,500)});}
   catch{return json({error:'The change could not be recorded in the audit log, so it was not made. Please retry.'},503);}
   const updated=await service.entities.Workspace.update(workspace.id,{[MCP_GATE_FIELD]:body.allowed});
   return json(payload({...workspace,...updated,[MCP_GATE_FIELD]:body.allowed}));
  }

  if(['save','reset','add_mcp_server','save_mcp_server','remove_mcp_server'].includes(String(body.action))&&!canEdit)
   return json({error:'Only the account owner or an admin can change conversation behaviour.'},403);

  if(['add_mcp_server','save_mcp_server','remove_mcp_server'].includes(String(body.action))){
   if(!gateOn(workspace))return json({error:AVAILABLE_ON_REQUEST,mcpGate:false},403);
   return json({error:MCP_STATUS.reason,comingSoon:true},409);
  }

  if(body.action==='reset'){
   const before=readVoiceConversation(workspace);
   const updated=await service.entities.Workspace.update(workspace.id,{[VOICE_CONVERSATION_FIELD]:null});
   if(staffUser)await recordStaffAudit(service,{workspaceId:workspace.id,actor:String(user.email||''),action:'voice.conversation_reset',before,after:{},by:'detent_staff'}).catch(()=>{});
   return json(payload({...workspace,...updated,[VOICE_CONVERSATION_FIELD]:null}));
  }

  if(body.action==='save'){
   if(body.settings&&typeof body.settings==='object'&&('mcp_servers' in body.settings||'mcp' in body.settings)&&!gateOn(workspace))
    return json({error:AVAILABLE_ON_REQUEST,mcpGate:false},403);
   let next;
   try{next=validateVoiceConversation(body.settings,{silenceDefault});}
   catch(error){if(error instanceof SettingsError)return json({error:error.message},400);throw error;}
   const before=readVoiceConversation(workspace);
   const value=Object.keys(next).length?next:null;
   const updated=await service.entities.Workspace.update(workspace.id,{[VOICE_CONVERSATION_FIELD]:value});
   if(staffUser)await recordStaffAudit(service,{workspaceId:workspace.id,actor:String(user.email||''),action:'voice.conversation_saved',before,after:next,by:'detent_staff'}).catch(()=>{});
   return json(payload({...workspace,...updated,[VOICE_CONVERSATION_FIELD]:value}));
  }
  return json({error:'Unknown action.'},400);
 }catch{return json({error:'Conversation behaviour could not be saved. Please retry.'},500);}
}
