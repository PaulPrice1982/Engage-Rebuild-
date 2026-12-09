import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
// Next 4: Detent-only control for which turns may become small talk. Owners switch small talk on or off on Assistant;
// this sets the trigger rule. Wider (default): any turn with no business answer. Strict: only turns classified outside.
export default function SmallTalkStaffSettings({workspace,onChange}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[environment,setEnvironment]=useState('checking'),[liveEngine,setLiveEngine]=useState(false);
 // The environment capability is server configuration, so it is read from the server rather than the workspace.
 useEffect(()=>{let current=true;setEnvironment('checking');
  base44.functions.invoke('updateAgentSettings',{action:'get',workspaceId:workspace.id}).then(response=>{const value=(response?.data??response)?.smallTalk?.environment;if(current)setLiveEngine((response?.data??response)?.smallTalk?.liveEngine===true);if(current)setEnvironment(value===true?'on':value===false?'off':'unknown');}).catch(()=>{if(current)setEnvironment('unknown');});
  return ()=>{current=false;};},[workspace.id]);
 const environmentText={checking:'checking',on:'on',off:'off, so small talk cannot run in this environment',unknown:'could not be checked'}[environment];
 const mode=workspace.small_talk_mode==='strict'?'strict':'wider';
 const capability=Array.isArray(workspace.capabilities)&&workspace.capabilities.includes('small_talk_v1');
 const change=async value=>{setBusy(true);setError('');try{const {data}=await base44.functions.invoke('updateAgentSettings',{workspaceId:workspace.id,settings:{small_talk_mode:value}});onChange(data.workspace);}catch(err){setError(err?.response?.data?.error||'The small talk rule could not be saved.');}finally{setBusy(false);}};
 // Under the live engine small talk settings are never read, so the rule is not offered.
 if(liveEngine)return <section className="mt-5 rounded-lg border p-4"><p className="text-xs text-muted-foreground">Small talk rule: not used. The live assistant replies to greetings and thanks itself.</p></section>;
 return <section className="mt-5 rounded-lg border p-4">
  <label className="flex flex-wrap items-center gap-3 text-sm">Small talk rule<select aria-label="Small talk rule" disabled={busy} value={mode} onChange={e=>change(e.target.value)} className="rounded-md border bg-background px-3 py-2"><option value="wider">Wider</option><option value="strict">Strict</option></select></label>
  <p className="mt-2 text-xs text-muted-foreground">Detent only. Wider: a purely social message that got no business answer can get a small talk reply. Strict: only when the model classified the message as outside the business, so small talk rarely fires. Business questions are never small talk.</p>
  <p role="status" className="mt-2 text-xs text-muted-foreground">Environment small_talk_v1: {environmentText}. Workspace small_talk_v1: {capability?'on':'off'}. Owner setting: {workspace.small_talk===true?'on':'off'}. Small talk runs only when all three are on.</p>
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
 </section>;
}
