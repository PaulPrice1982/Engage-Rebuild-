import {entity,atomic} from '../runtime/store.ts';
import {DEFAULT_CALLBACK,validateConfig} from './callback-schema.ts';
export async function platformDefault(){return (await entity('CallbackConfig').filter({workspace_id:'__platform__',kind:'default'},'-version',1))[0]||{version:1,config:DEFAULT_CALLBACK};}
export async function publishedCallback(workspaceId:string){return (await entity('CallbackConfig').filter({workspace_id:workspaceId,kind:'published'},'-version',1))[0]||null;}
export async function callbackSnapshot(workspaceId:string){const published=await publishedCallback(workspaceId);if(published)return {version:published.version,...published.config,host_workspace_id:workspaceId,...(published.config.provider==='internal'?{host_workspace_id:workspaceId,host_account_id:'internal:'+workspaceId}: {})};const defaults=await platformDefault();return {version:0,...defaults.config,provider:'internal',host_workspace_id:workspaceId,host_account_id:'internal:'+workspaceId,default_version:defaults.version};}
export async function callbackDraft(workspaceId:string){const defaults=await platformDefault(),draft=(await entity('CallbackConfig').filter({workspace_id:workspaceId,kind:'draft'},undefined,1))[0],published=await publishedCallback(workspaceId);const stored=draft||published;
 return {defaults,draft:stored?{...stored,config:stored.inherit?{...defaults.config,...stored.config,fields:stored.config.fields||[],privacy_text:defaults.config.privacy_text,name_enabled:defaults.config.name_enabled}:stored.config}:{inherit:true,default_version:defaults.version,config:{...defaults.config,provider:'internal',host_workspace_id:workspaceId,host_account_id:'internal:'+workspaceId,fields:[]}},published};}
export async function saveCallbackDraft(workspaceId:string,input:any,accountId:string){return atomic('callback-config:'+workspaceId,async()=>{
 const defaults=await platformDefault();const inherit=input.inherit!==false;
 const config=validateConfig({...input.config,privacy_text:defaults.config.privacy_text,name_enabled:defaults.config.name_enabled});
 // Tenant overrides cannot weaken mandatory email/phone or replace the platform privacy policy.
 const before=(await entity('CallbackConfig').filter({workspace_id:workspaceId,kind:'draft'},undefined,1))[0];
 const values={workspace_id:workspaceId,kind:'draft',inherit,default_version:defaults.version,config,updated_by:accountId};return before?entity('CallbackConfig').update(before.id,values):entity('CallbackConfig').create(values);
 });}
