import VoiceNoteButton from '@/components/agent/VoiceNoteButton';
import AssistantBehaviourFields from './AssistantBehaviourFields';
import {assistantBehaviour} from '../../../server/shared/assistant-behaviour.mjs';
import { useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import ChatColours from './ChatColours';
import { colourProblems } from '../../../server/shared/widget-colours.mjs';

const EMPTY = {
  accent_colour: '#0E1B2A',
  // Build six: '' means not set (the standard look).
  banner_colour: '',
  banner_text_colour: '',
  background_colour: '',
  text_colour: '',
  logo_url: '',
  agent_name: '',
  placeholder: '',
  assistant_behaviour: assistantBehaviour(),
  business_context: '',
  cards_enabled: false,
  card_image_hosts: '',
};

// Spec v3.2 E2: logo upload. PNG, JPEG, SVG or WebP up to 1 MB. Raster images are resized here to 256 by 256 (the
// whole image fitted inside, on a transparent background) before upload; SVG is sent as it is and cleaned by Engage.
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml', 'image/webp'];
export const LOGO_MAX_BYTES = 1024 * 1024;
export function logoProblem(file) {
  if (!file) return 'Choose an image file.';
  if (!LOGO_TYPES.includes(file.type)) return 'Choose a PNG, JPEG, SVG or WebP image.';
  if (file.size > LOGO_MAX_BYTES) return 'The logo must be 1 MB or smaller. This file is ' + (file.size / 1048576).toFixed(2) + ' MB.';
  return '';
}
const readDataUrl = (file) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
async function prepareLogoFile(file) {
  if (file.type === 'image/svg+xml') { const preview = await readDataUrl(file); return { contentType: file.type, data: preview.split(',')[1] || '', preview }; }
  const source = await readDataUrl(file);
  const image = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = source; });
  const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256;
  const scale = Math.min(256 / image.naturalWidth, 256 / image.naturalHeight), width = image.naturalWidth * scale, height = image.naturalHeight * scale;
  const context = canvas.getContext('2d'); context.imageSmoothingQuality = 'high';
  context.drawImage(image, (256 - width) / 2, (256 - height) / 2, width, height);
  const preview = canvas.toDataURL('image/png');
  return { contentType: 'image/png', data: preview.split(',')[1] || '', preview };
}
const uploadedLogo = (workspace) => {
  const asset = workspace?.logo_asset;
  return asset?.hash && asset?.ext ? '/api/logo/' + workspace.id + '/' + asset.hash + '.' + asset.ext : '';
};

export default function AgentPanel({ workspace, onWorkspaceChange }) {
  const { toast } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadingBehaviour,setLoadingBehaviour]=useState(false);
  const [editedBehaviour,setEditedBehaviour]=useState({});
  // Next 4: small talk is shown only where Detent has enabled it for this workspace, and is off until the owner switches it on.
  const [smallTalk,setSmallTalk]=useState({available:false,enabled:false,edited:false,liveEngine:false});
  // A chosen logo is previewed here and only uploaded when the assistant is saved; Remove logo also waits for Save.
  const [logo,setLogo]=useState({pending:null,remove:false,error:''});
  const logoInput=useRef(null);
  const chooseLogo=async(event)=>{
    const file=event?.target?.files?.[0];if(event?.target)event.target.value='';
    const problem=logoProblem(file);if(problem){setLogo(previous=>({...previous,error:problem}));return;}
    try{const pending=await prepareLogoFile(file);setLogo({pending,remove:false,error:''});}
    catch{setLogo(previous=>({...previous,error:'This image could not be read. Choose another file.'}));}
  };

  // Build six fix (15/12/2026): the form takes a new or saved workspace in the same render, before anything is shown
  // or clickable. As a passive effect it ran after the Save button was enabled again, so a change made in that
  // moment, such as Reset to default, was overwritten by the saved values.
  const [formFor, setFormFor] = useState(null);
  if (formFor !== workspace) {
    setFormFor(workspace);
    setEditedBehaviour({});
    setLogo({pending:null,remove:false,error:''});
    setForm({
      accent_colour: workspace.accent_colour || '#0E1B2A',
      banner_colour: workspace.banner_colour || '',
      banner_text_colour: workspace.banner_text_colour || '',
      background_colour: workspace.background_colour || '',
      text_colour: workspace.text_colour || '',
      logo_url: workspace.logo_url || '',
      agent_name: workspace.agent_name || 'Assistant',
      placeholder: workspace.placeholder || 'Ask a question…',
      assistant_behaviour: assistantBehaviour(workspace),
      business_context: workspace.business_context || '',
      cards_enabled: workspace.cards_enabled === true,
      card_image_hosts: (Array.isArray(workspace.card_image_hosts) ? workspace.card_image_hosts : []).join(', '),
    });
  }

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
    setSmallTalk({available:false,enabled:workspace.small_talk===true,edited:false,liveEngine:false});
    base44.functions.invoke('updateAgentSettings',{action:'get',workspaceId:workspace.id}).then((response)=>{
      const data=response?.data??response;
      if(current&&data?.smallTalk)setSmallTalk(previous=>({...previous,available:data.smallTalk.available===true,liveEngine:data.smallTalk.liveEngine===true,...(previous.edited?{}:{enabled:data.smallTalk.enabled===true})}));
    }).catch(()=>{});
    return ()=>{current=false;};
  },[workspace.id]);

  const setField = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));

  const save = async (event) => {
    event.preventDefault();
    setError('');
    // Build six: a colour combination that fails WCAG AA is never sent (the API refuses it too).
    const colourProblem=colourProblems(form)[0];
    if(colourProblem){setError(colourProblem.message+' Use the suggested colour or choose another.');return;}
    setSaving(true);
    try {
      const {assistant_behaviour,...fields}=form;
      let saved=workspace;
      if(logo.pending){
        const uploaded=await base44.functions.invoke('manageWorkspaceLogo',{workspaceId:workspace.id,action:'upload',contentType:logo.pending.contentType,data:logo.pending.data});
        saved=(uploaded?.data??uploaded)?.workspace||saved;
      }else if(logo.remove){
        const removed=await base44.functions.invoke('manageWorkspaceLogo',{workspaceId:workspace.id,action:'remove'});
        saved=(removed?.data??removed)?.workspace||{...saved,logo_asset:null};
      }
      if(logo.pending||logo.remove)setLogo({pending:null,remove:false,error:''});
      const behaviourChanges=Object.fromEntries(Object.keys(editedBehaviour).map(key=>[key,assistant_behaviour[key]]));
      const settings={...fields,...(Object.keys(behaviourChanges).length?{assistant_behaviour:behaviourChanges}:{}),...(smallTalk.edited?{small_talk:smallTalk.enabled}:{})};
      const response = await base44.functions.invoke('updateAgentSettings', { workspaceId: workspace.id, settings });
      const data = response?.data ?? response;
      onWorkspaceChange?.(data.workspace || {...saved, ...fields,assistant_behaviour});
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
          <p className="mt-1.5 text-sm text-muted-foreground">
            Set how your assistant opens conversations and looks on your website.
          </p>
        </div>

        <h3 className="text-sm font-semibold">Identity and appearance</h3>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="agent_name">Assistant name</Label>
            <Input id="agent_name" value={form.agent_name} onChange={setField('agent_name')} />
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="accent_colour">Widget colour</Label><Input id="accent_colour" type="color" value={form.accent_colour} onChange={setField('accent_colour')}/></div><div className="space-y-2"><Label htmlFor="logo_url">Logo URL</Label><Input id="logo_url" value={form.logo_url} onChange={setField('logo_url')} placeholder="Your logo address"/></div></div>
        <div className="space-y-2" aria-label="Logo">
          <Label htmlFor="logo_file">Logo</Label>
          <div className="flex flex-wrap items-center gap-3">
            <img data-testid="logo-preview" src={logo.pending?.preview || (!logo.remove && uploadedLogo(workspace)) || (/^https:\/\//i.test(form.logo_url) ? form.logo_url : '') || '/brand/assistant-avatar-default.svg'} alt="Logo preview" className="h-16 w-16 rounded-full border bg-white object-contain" />
            <input ref={logoInput} id="logo_file" type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="sr-only" onChange={chooseLogo} />
            <Button type="button" variant="outline" disabled={saving} onClick={() => logoInput.current?.click()}>Upload logo</Button>
            {(logo.pending || (!logo.remove && uploadedLogo(workspace))) && <Button type="button" variant="ghost" disabled={saving} onClick={() => setLogo({ pending: null, remove: !!uploadedLogo(workspace), error: '' })}>Remove logo</Button>}
          </div>
          <p className="text-xs text-muted-foreground">PNG, JPEG, SVG or WebP, up to 1 MB. Images are resized to 256 by 256 pixels for the chat avatar and launcher. An uploaded logo is used in place of the Logo URL.</p>
          {logo.pending && <p role="status" className="text-xs">Preview only. Select Save assistant to use this logo.</p>}
          {logo.remove && !logo.pending && <p role="status" className="text-xs">The uploaded logo will be removed when you select Save assistant{form.logo_url ? '. The Logo URL will be used instead.' : '. The default logo will be used.'}</p>}
          {logo.error && <p role="alert" className="text-sm text-rose-600">{logo.error}</p>}
        </div>
        <ChatColours values={{banner_colour:form.banner_colour,banner_text_colour:form.banner_text_colour,background_colour:form.background_colour,text_colour:form.text_colour}} accent={form.accent_colour} disabled={saving}
          logo={logo.pending?.preview || (!logo.remove && uploadedLogo(workspace)) || (/^https:\/\//i.test(form.logo_url) ? form.logo_url : '') || '/brand/assistant-avatar-default.svg'}
          agentName={form.agent_name} businessName={workspace.business_name}
          onChange={(field,value)=>setForm(prev=>({...prev,[field]:value,...(field==='banner_colour'&&!value?{banner_text_colour:''}:{})}))}/>
        {loadingBehaviour?<p role="status" className="text-sm text-muted-foreground">Loading conversation behaviour…</p>:<AssistantBehaviourFields value={form.assistant_behaviour} onChange={(assistant_behaviour,key)=>{
          setForm(prev=>({...prev,assistant_behaviour}));
          setEditedBehaviour(prev=>({...prev,[key]:true}));
        }} workspaceId={workspace.id} busy={saving}/>}

        {/* The live assistant handles greetings and thanks itself; the switch only affects the previous engine, so it is hidden then. */}
        {!smallTalk.liveEngine&&!smallTalk.available&&<p className="rounded-md border p-3 text-sm text-muted-foreground">Friendly small talk (short, warm replies to greetings and thanks) is not switched on for your account. Ask Detent if you would like it.</p>}
        {!smallTalk.liveEngine&&smallTalk.available&&<div className="flex items-start gap-3 rounded-md border p-3">
          <Checkbox id="small_talk" checked={smallTalk.enabled} disabled={saving} onCheckedChange={(checked)=>setSmallTalk(previous=>({...previous,enabled:checked===true,edited:true}))}/>
          <div className="space-y-1">
            <Label htmlFor="small_talk">Friendly small talk</Label>
            <p className="text-sm text-muted-foreground">Reply briefly and warmly to greetings, thanks, compliments and light chat, then steer back to how the assistant can help. It never gives facts, advice or prices in small talk. Off by default.</p>
          </div>
        </div>}

        {/* Product and page cards (2026-12-09): off by default. Cards are built only from this business's own pages, catalogue and store. */}
        <div className="flex items-start gap-3 rounded-md border p-3">
          <Checkbox id="cards_enabled" checked={form.cards_enabled===true} disabled={saving} onCheckedChange={(checked)=>setForm(prev=>({...prev,cards_enabled:checked===true}))}/>
          <div className="space-y-2">
            <Label htmlFor="cards_enabled">Product and page cards</Label>
            <p className="text-sm text-muted-foreground">Show visitors cards for matching pages on your website, your listings and, when your shop is connected, your products with Add to basket. Cards only use your own website, catalogue and store, never other sites. In a voice call the assistant gives a short summary and the cards appear on screen. Off by default.</p>
            {form.cards_enabled&&<div className="space-y-1">
              <Label htmlFor="card_image_hosts">Extra image addresses (optional)</Label>
              <Input id="card_image_hosts" value={form.card_image_hosts||''} disabled={saving} onChange={setField('card_image_hosts')} placeholder="images.example.com"/>
              <p className="text-xs text-muted-foreground">Images on your own website already show. Add up to 10 other host names your images are served from, separated by commas. Images must use https.</p>
            </div>}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="placeholder">Question box hint</Label>
          <div className="flex items-start gap-2"><Input id="placeholder" value={form.placeholder} onChange={setField('placeholder')} /><VoiceNoteButton workspaceId={workspace.id} disabled={saving} onText={text=>setForm(prev=>({...prev,placeholder:text}))}/></div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="business_context">Team notes (not used by the assistant)</Label>
          <div className="flex items-start gap-2"><Textarea
            id="business_context"
            rows={3}
            value={form.business_context}
            onChange={setField('business_context')}
            placeholder="Optional notes for your team. Add customer-facing facts as an approved knowledge source."
          /><VoiceNoteButton workspaceId={workspace.id} disabled={saving} onText={text=>setForm(prev=>({...prev,business_context:[prev.business_context,text].filter(Boolean).join('\n')}))}/></div>
        </div>

        {error && <p className="text-sm text-rose-600">{error}</p>}

        <Button type="submit" disabled={saving||loadingBehaviour||colourProblems(form).length>0}>
          {saving ? 'Saving…' : 'Save assistant'}
        </Button>
      </form>


    </div>
  );
}
