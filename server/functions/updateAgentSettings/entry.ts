import {revokePilotEmails,requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { normaliseOrigin } from '../../shared/guardrails.ts';
import { SECTOR_KEYS, sectorTemplate, adoptedGuidance, effectiveProfile, PREVIOUS_SECTOR_SCRIPTS } from '../../shared/persona.ts';
import {normaliseAssistantBehaviour,readAssistantBehaviour} from '../../shared/assistant-behaviour.mjs';
import {capabilityEnabled,tenantCapability} from '../../shared/capabilities.ts';
import {SMALL_TALK_MODES,smallTalkMode} from '../../shared/small-talk.ts';
import {auditStaff,changedFields} from '../../shared/staff-governance.ts';
import {applySectorPreset} from '../../shared/sector-preset.ts';
import {liveEngineEnabled} from '../../shared/live-switch.ts';
import {bareHost} from '../../shared/cards.ts';
import {COLOUR_FIELDS,colourProblems} from '../../shared/widget-colours.mjs';
export default async function(req) {
 try {
  const base44=createClientFromRequest(req), user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in to change settings.'},{status:401});
  const body=await req.json(), auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const values=body.settings || {}, changes={};
  // Next 4: small talk is offered only where the workspace has small_talk_v1; the owner's setting defaults to off.
  const smallTalk={available:tenantCapability(auth.workspace,'small_talk_v1'),enabled:auth.workspace.small_talk===true,mode:smallTalkMode(auth.workspace),
   // 09/12 audit: the live assistant does not use the small talk setting, so the console hides it while Live is on.
   liveEngine:liveEngineEnabled(),
   // Detent staff also see whether the environment allows small talk at all (ENGAGE_CAPABILITIES).
   ...(user.role==='admin'?{environment:capabilityEnabled('small_talk_v1')}:{})};
  if(body.action==='get')return Response.json({behaviour:await readAssistantBehaviour(base44.asServiceRole,auth.workspace),smallTalk});
  for(const [key,max] of Object.entries({agent_name:80,placeholder:120,business_context:1500,logo_url:500,agent_instructions:4000,sector_script:4000})) {
   if(typeof values[key] === 'string') changes[key]=values[key].trim().slice(0,Number(max));
  }
  if(['voice_enabled','voice_name','answer_provider','answer_model','transcription_model','speech_model'].some(key=>key in values))return Response.json({error:'AI settings are managed in the Command Centre.'},{status:403});
  if (values.access_mode !== undefined) {
   if (!['public','internal'].includes(values.access_mode)) return Response.json({error:'Choose public website or internal staff access.'},{status:400});
   changes.access_mode=values.access_mode;
  }
  if (values.member_emails !== undefined) {
   if (!Array.isArray(values.member_emails) || values.member_emails.length > 100) return Response.json({error:'Enter up to 100 individual staff email addresses.'},{status:400});
   const emails=values.member_emails.map(value=>String(value).trim().toLowerCase());
   if(emails.some(email=>!/^\S+@\S+\.\S+$/.test(email))) return Response.json({error:'Check the staff email addresses.'},{status:400});
   changes.member_emails=[...new Set(emails)];
  }
  if(values.assistant_behaviour!==undefined){
   if(!values.assistant_behaviour||typeof values.assistant_behaviour!=='object'||Array.isArray(values.assistant_behaviour))return Response.json({error:'Check the assistant behaviour settings.'},{status:400});
   const current=await readAssistantBehaviour(base44.asServiceRole,auth.workspace);
   changes.assistant_behaviour=normaliseAssistantBehaviour({...current,...values.assistant_behaviour});
  }
  if(/^#[0-9a-f]{6}$/i.test(values.accent_colour || ''))changes.accent_colour=values.accent_colour;
  // Build six: banner, banner text, background and text colours. Each is #rrggbb or '' (not set: today's look). The
  // combination about to be saved must reach WCAG AA (text on the background and banner text on the banner, 4.5:1),
  // checked only when one of them changes, so an older saved combination never blocks saving anything else.
  for(const {field,label} of COLOUR_FIELDS){
   if(!(field in values))continue;
   const value=String(values[field]??'').trim();
   if(value&&!/^#[0-9a-f]{6}$/i.test(value))return Response.json({error:label+' must be a colour such as #1F7A4D.'},{status:400});
   changes[field]=value.toUpperCase();
  }
  if(COLOUR_FIELDS.some(({field})=>field in changes&&changes[field]!==String(auth.workspace[field]||'').toUpperCase())){
   const problems=colourProblems({...auth.workspace,...changes});
   if(problems.length)return Response.json({error:problems[0].message+' Choose another colour or use the suggested colour '+problems[0].suggestion+'.',field:problems[0].field,suggestion:problems[0].suggestion},{status:400});
  }
  if(Array.isArray(values.allowed_origins)){
   const origins=values.allowed_origins.map(normaliseOrigin);
   if(origins.some(o=>!o) || origins.length>20)return Response.json({error:'Enter valid website origins, such as https://example.com.'},{status:400});
   changes.allowed_origins=[...new Set(origins)];
  }
  // Only a changed logo is checked, so an older saved http:// value never blocks saving anything else on the screen.
  if(changes.logo_url && changes.logo_url!==auth.workspace.logo_url && !/^https:\/\//i.test(changes.logo_url))return Response.json({error:'Logo URL must use HTTPS.'},{status:400});
  if(values.sector !== undefined) {
   const sector=String(values.sector||'').trim();
   if(sector && !SECTOR_KEYS.includes(sector))return Response.json({error:'Choose a supported business sector.'},{status:400});
   changes.sector=sector;
   const template=sectorTemplate(sector);
   if(template && sector!==(auth.workspace.sector||'')) {
    // A sector change refreshes the script only while the client has not written their own.
    const supplied=typeof values.sector_script==='string'?values.sector_script.trim():'';
    const current=supplied||String(auth.workspace.sector_script||'').trim();
    const previous=String(sectorTemplate(auth.workspace.sector)?.script||'').trim();
    const unedited=[previous,...(PREVIOUS_SECTOR_SCRIPTS[auth.workspace.sector]||[]).map(text=>text.trim())].filter(Boolean);
    if(!current||unedited.includes(current))changes.sector_script=template.script;
   }
  }
  if(typeof values.auto_approve_sources==='boolean')changes.auto_approve_sources=values.auto_approve_sources;
  // Product and page cards (2026-12-09): the switch, and up to ten extra hosts card images may come from (an image CDN).
  if('cards_enabled' in values){if(typeof values.cards_enabled!=='boolean')return Response.json({error:'Choose On or Off for product and page cards.'},{status:400});changes.cards_enabled=values.cards_enabled;}
  if('card_image_hosts' in values){
   const raw=Array.isArray(values.card_image_hosts)?values.card_image_hosts:String(values.card_image_hosts||'').split(/[\s,]+/);
   const hosts=raw.map(h=>bareHost(h)).filter(Boolean),given=raw.map(h=>String(h||'').trim()).filter(Boolean);
   if(hosts.length!==given.length||hosts.length>10)return Response.json({error:'Enter up to 10 image host names, such as images.example.com.'},{status:400});
   changes.card_image_hosts=[...new Set(hosts)];
  }
  if('small_talk' in values){if(typeof values.small_talk!=='boolean')return Response.json({error:'Choose On or Off for small talk.'},{status:400});changes.small_talk=values.small_talk;}
  // The trigger rule is a Detent decision, not an owner setting.
  if('small_talk_mode' in values){if(user.role!=='admin')return Response.json({error:'The small talk rule is managed by Detent.'},{status:403});if(!(SMALL_TALK_MODES as readonly string[]).includes(values.small_talk_mode))return Response.json({error:'Choose wider or strict.'},{status:400});changes.small_talk_mode=values.small_talk_mode;}
  if('sector_learning_opt_in' in values){if(user.role!=='admin')return Response.json({error:'Pattern sharing is managed by Detent.'},{status:403});if(typeof values.sector_learning_opt_in!=='boolean')return Response.json({error:'Choose On or Off.'},{status:400});changes.sector_learning_opt_in=values.sector_learning_opt_in;}
  if(changes.member_emails)await revokePilotEmails(base44,auth.workspace.id,(auth.workspace.member_emails||[]).filter(email=>!changes.member_emails.includes(email)));
  await base44.asServiceRole.entities.Workspace.update(auth.workspace.id,changes);
  // v0.7: a change made by Detent staff on a customer's behalf is in the staff audit log; customers' own edits are not.
  if(user.role==='admin'){const diff=changedFields(auth.workspace,changes,Object.keys(changes));if(diff.changed.length)await auditStaff(base44.asServiceRole,user,{workspaceId:auth.workspace.id,action:'customer.settings_saved_by_staff',before:diff.before,after:diff.after});}
  const workspace={...auth.workspace,...changes};
  // v0.7 bridal stream: choosing a sector with a preset (Bridal) adds its starter guidance and enquiry questions.
  if(changes.sector&&changes.sector!==(auth.workspace.sector||''))await applySectorPreset(base44.asServiceRole,workspace,user.email);
  const guidance=await adoptedGuidance(base44.asServiceRole,workspace.id);
  return Response.json({workspace,profile:effectiveProfile(workspace,guidance),smallTalk:{...smallTalk,enabled:workspace.small_talk===true,mode:smallTalkMode(workspace)}});
 } catch {return Response.json({error:'Settings could not be saved.'},{status:500});}
}
