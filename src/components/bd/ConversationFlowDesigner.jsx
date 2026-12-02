import {CalendarClock,ExternalLink,MessageSquare,PhoneCall,Plus,Trash2,GitBranch} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {BOX,flowLayout,conceptLabel,addStepAfter,addRoute,removeStep,renameRoute} from '@/lib/conversationFlow';

// v0.10 visual flow designer: the business's own conversation flows as a flowchart. Each band is one kind of enquiry
// ("When a visitor asks about …"); each box is a step; arrows show where the conversation goes next, with any
// condition in plain English. Click a box to edit it; add or remove steps and conversations here. A tested
// conversation lights up the path it took.
const OUTCOME_ICON={calendar:CalendarClock,callback_request:PhoneCall,booking_link:ExternalLink};
// SVG shapes take explicit colours (theme variables), not utility classes.
const COLOURS={band:'hsl(var(--muted) / 0.45)',box:'hsl(var(--background))',border:'hsl(var(--border))',line:'hsl(var(--muted-foreground))',selected:'hsl(var(--primary))',selectedFill:'hsl(var(--primary) / 0.08)',lit:'#059669',litFill:'#ecfdf5'};
const OUTCOME_SHORT={calendar:'Books from calendar',callback_request:'Team calls back',booking_link:'Booking link'};

export default function ConversationFlowDesigner({graph,selected,onSelect,onChange,highlight=[],disabled=false}){
 const layout=flowLayout(graph||{});
 const lit=new Set(highlight),order=new Map(highlight.map((id,i)=>[id,i+1]));
 const edit=(next,select)=>{onChange(next);if(select)onSelect(select);};
 const selectedRoute=(graph?.routes||[]).find(route=>route.entry===selected);
 return <div className="space-y-3">
  <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Edit the flow">
   <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>{const {graph:next,id}=addRoute(graph,globalThis.prompt?.('What kind of enquiry is this? For example "Wedding dress appointments"')||'New conversation');edit(next,id);}}><GitBranch className="mr-1.5 h-4 w-4"/>Add a conversation</Button>
   <Button type="button" size="sm" variant="outline" disabled={disabled||!selected} onClick={()=>{const {graph:next,id}=addStepAfter(graph,selected);edit(next,id);}}><Plus className="mr-1.5 h-4 w-4"/>Add a step after this one</Button>
   <Button type="button" size="sm" variant="outline" disabled={disabled||!selected} onClick={()=>{edit(removeStep(graph,selected),'');}}><Trash2 className="mr-1.5 h-4 w-4"/>Remove this step</Button>
   {selectedRoute&&<label className="flex items-center gap-2 text-xs">Conversation name<input aria-label="Conversation name" className="rounded border px-2 py-1" value={selectedRoute.label} disabled={disabled} onChange={e=>onChange(renameRoute(graph,selectedRoute.id,e.target.value))}/></label>}
   {highlight.length>0&&<span className="text-xs text-emerald-700">Highlighted: the path your test conversation took</span>}
  </div>
  {!layout.boxes.length&&<p className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground">No conversations yet. Upload example conversations, create them from your knowledge, or choose Add a conversation.</p>}
  {layout.boxes.length>0&&<div className="overflow-auto rounded-lg border bg-muted/20" style={{maxHeight:560}}>
   <svg role="img" aria-label="Conversation flow" width={layout.width} height={layout.height+20} className="block">
    <defs>{[["flow-arrow",COLOURS.line],["flow-arrow-lit",COLOURS.lit]].map(([id,colour])=><marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={colour}/></marker>)}</defs>
    {layout.bands.map(band=><g key={band.route.id||'loose'}>
     <rect x="4" y={band.y+6} width={layout.width-8} height={band.height+12} rx="10" fill={COLOURS.band} stroke={COLOURS.border} strokeDasharray={band.route.id?'':'4 4'}/>
     <foreignObject x="12" y={band.y+10} width={BOX.labelWidth-24} height={band.height+4}><div className="flex h-full flex-col justify-center text-xs"><span className="text-muted-foreground">{band.route.id?'When a visitor asks about':''}</span><span className="font-semibold leading-tight">{band.route.label}</span></div></foreignObject>
    </g>)}
    {layout.lines.map(line=>{const on=lit.has(line.edge.from)&&lit.has(line.edge.to);return <g key={line.edge.id}>
     <path d={line.path} fill="none" stroke={on?COLOURS.lit:COLOURS.line} strokeWidth={on?2.5:1.5} markerEnd={on?"url(#flow-arrow-lit)":"url(#flow-arrow)"}/>
     {line.label&&<foreignObject x={line.labelX-(BOX.gapX-10)/2} y={line.labelY-30} width={BOX.gapX-10} height="30"><div className="flex h-full items-end justify-center text-center text-[10px] leading-tight text-muted-foreground">{line.label}</div></foreignObject>}
    </g>;})}
    {layout.boxes.map(box=>{const node=box.node||{},isSelected=box.id===selected,on=lit.has(box.id),Icon=OUTCOME_ICON[node.outcome];
     const asks=(node.follow_up_concepts||[]).map(conceptLabel);
     return <g key={box.id} transform={`translate(${box.x},${box.y+12})`} role="button" tabIndex={0} aria-label={'Step: '+node.purpose} aria-pressed={isSelected}
      onClick={()=>onSelect(box.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect(box.id);}}} className="cursor-pointer focus:outline-none">
      <rect width={BOX.width} height={BOX.height} rx="8" fill={isSelected?COLOURS.selectedFill:on?COLOURS.litFill:COLOURS.box} stroke={isSelected?COLOURS.selected:on?COLOURS.lit:COLOURS.border} strokeWidth={isSelected||on?2:1}/>
      <foreignObject x="8" y="6" width={BOX.width-16} height={BOX.height-12}><div className="flex h-full flex-col justify-between text-[11px] leading-tight">
       <span className="line-clamp-2 font-medium">{on&&<span className="mr-1 rounded bg-emerald-600 px-1 text-[9px] text-white">{order.get(box.id)}</span>}{node.purpose||'Untitled step'}</span>
       <span className="flex items-center gap-1 truncate text-muted-foreground">{(node.variants||[]).length?<MessageSquare className="h-3 w-3 shrink-0" aria-label="Has approved replies"/>:null}{Icon&&<Icon className="h-3 w-3 shrink-0" aria-hidden="true"/>}
        <span className="truncate">{Icon?OUTCOME_SHORT[node.outcome]:asks.length?'Asks: '+asks.join(', '):(node.phrases||[]).length?(node.phrases.length+' example phrases'):'Click to edit'}</span></span>
      </div></foreignObject>
     </g>;})}
   </svg>
  </div>}
 </div>;
}
