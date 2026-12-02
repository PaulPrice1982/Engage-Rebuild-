import VoiceNoteButton from '@/components/agent/VoiceNoteButton';
import AssistantBehaviourFields from './AssistantBehaviourFields';
import {assistantBehaviour} from '../../../server/shared/assistant-behaviour.mjs';
import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';

const EMPTY = {
  accent_colour: '#0E1B2A',
  logo_url: '',
  agent_name: '',
  placeholder: '',
  assistant_behaviour: assistantBehaviour(),
  business_context: '',
};

export default function AgentPanel({ workspace, onWorkspaceChange }) {
  const { toast } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadingBehaviour,setLoadingBehaviour]=useState(false);
  const [editedBehaviour,setEditedBehaviour]=useState({});
  // Next 4: small talk is shown only where Detent has enabled it for this workspace, and is off until the owner switches it on.
  const [smallTalk,setSmallTalk]=useState({available:false,enabled:false,edited:false});

  useEffect(() => {
    setEditedBehaviour({});
    setForm({
      accent_colour: workspace.accent_colour || '#0E1B2A',
      logo_url: workspace.logo_url || '',
      agent_name: workspace.agent_name || 'Assistant',
      placeholder: workspace.placeholder || 'Ask a question…',
      assistant_behaviour: assistantBehaviour(workspace),
      business_context: workspace.business_context || '',
    });
  }, [workspace]);

  useEffect(()=>{
    if(workspace.assistant_behaviour){setLoadingBehaviour(false);return;}
    let current=true;
    setLoadingBehaviour(true);
    base44.functions.invoke('updateAgentSettings',{action:'get',workspaceId:workspace.id}).then(({data})=>{
      if(current&&data?.behaviour)setForm(previous=>({...previous,assistant_behaviour:data.behaviour}));
      if(current)setLoadingBehaviour(false);
    }).catch(()=>{
      if(current)setError('Assistant behaviour could not be loaded. Refresh before saving.');
    });
    return ()=>{current=false;};
  },[workspace.id,workspace.assistant_behaviour]);

  useEffect(()=>{
    let current=true;
    setSmallTalk({available:false,enabled:workspace.small_talk===true,edited:false});
    base44.functions.invoke('updateAgentSettings',{action:'get',workspaceId:workspace.id}).then((response)=>{
      const data=response?.data??response;
      if(current&&data?.smallTalk)setSmallTalk(previous=>({...previous,available:data.smallTalk.available===true,...(previous.edited?{}:{enabled:data.smallTalk.enabled===true})}));
    }).catch(()=>{});
    return ()=>{current=false;};
  },[workspace.id]);

  const setField = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const save = async (event) => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const {assistant_behaviour,...fields}=form;
      const behaviourChanges=Object.fromEntries(Object.keys(editedBehaviour).map(key=>[key,assistant_behaviour[key]]));
      const settings={...fields,...(Object.keys(behaviourChanges).length?{assistant_behaviour:behaviourChanges}:{}),...(smallTalk.edited?{small_talk:smallTalk.enabled}:{})};
      const response = await base44.functions.invoke('updateAgentSettings', { workspaceId: workspace.id, settings });
      const data = response?.data ?? response;
      onWorkspaceChange?.(data.workspace || {...workspace, ...fields,assistant_behaviour});
      setEditedBehaviour({});
      setSmallTalk(previous=>({...previous,edited:false}));
      toast({ title: 'Agent settings saved' });
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <form onSubmit={save} className="space-y-5">
        <div>
          <h2 className="font-heading text-lg font-semibold tracking-tight">Assistant</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Set how your assistant opens conversations and looks on your website.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="agent_name">Assistant name</Label>
            <Input id="agent_name" value={form.agent_name} onChange={setField('agent_name')} />
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="accent_colour">Widget colour</Label><Input id="accent_colour" type="color" value={form.accent_colour} onChange={setField('accent_colour')}/></div><div className="space-y-2"><Label htmlFor="logo_url">Logo URL</Label><Input id="logo_url" value={form.logo_url} onChange={setField('logo_url')} placeholder="Your logo address"/></div></div>
        {loadingBehaviour?<p role="status" className="text-sm text-muted-foreground">Loading conversation behaviour…</p>:<AssistantBehaviourFields value={form.assistant_behaviour} onChange={(assistant_behaviour,key)=>{
          setForm(prev=>({...prev,assistant_behaviour}));
          setEditedBehaviour(prev=>({...prev,[key]:true}));
        }} workspaceId={workspace.id} busy={saving}/>}

        {!smallTalk.available&&<p className="rounded-md border p-3 text-sm text-muted-foreground">Friendly small talk (short, warm replies to greetings and thanks) is not switched on for your account. Ask Detent if you would like it.</p>}
        {smallTalk.available&&<div className="flex items-start gap-3 rounded-md border p-3">
          <Checkbox id="small_talk" checked={smallTalk.enabled} disabled={saving} onCheckedChange={(checked)=>setSmallTalk(previous=>({...previous,enabled:checked===true,edited:true}))}/>
          <div className="space-y-1">
            <Label htmlFor="small_talk">Friendly small talk</Label>
            <p className="text-sm text-muted-foreground">Reply briefly and warmly to greetings, thanks, compliments and light chat, then steer back to how the assistant can help. It never gives facts, advice or prices in small talk. Off by default.</p>
          </div>
        </div>}

        <div className="space-y-2">
          <Label htmlFor="placeholder">Question box hint</Label>
          <div className="flex items-start gap-2"><Input id="placeholder" value={form.placeholder} onChange={setField('placeholder')} /><VoiceNoteButton workspaceId={workspace.id} disabled={saving} onText={text=>setForm(prev=>({...prev,placeholder:text}))}/></div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="business_context">Agent instructions</Label>
          <div className="flex items-start gap-2"><Textarea
            id="business_context"
            rows={3}
            value={form.business_context}
            onChange={setField('business_context')}
            placeholder="Optional notes for your team. Add customer-facing facts as an approved knowledge source."
          /><VoiceNoteButton workspaceId={workspace.id} disabled={saving} onText={text=>setForm(prev=>({...prev,business_context:[prev.business_context,text].filter(Boolean).join('\n')}))}/></div>
        </div>

        {error && <p className="text-sm text-rose-600">{error}</p>}

        <Button type="submit" disabled={saving||loadingBehaviour}>
          {saving ? 'Saving…' : 'Save assistant'}
        </Button>
      </form>


    </div>
  );
}
