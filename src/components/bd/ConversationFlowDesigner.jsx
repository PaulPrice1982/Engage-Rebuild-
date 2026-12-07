import {useRef,useState} from 'react';
import {AlertTriangle,ArrowDown,ArrowUp,CalendarClock,ExternalLink,MessageSquare,PhoneCall,Plus,Trash2,GitBranch,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {BOX,flowLayout,conceptLabel,conceptOptions,addStepAfter,addRoute,removeStep,renameRoute,setStepPosition,clearPositions,addConnection,removeConnection,
 updateConnection,pathsFrom,movePath,describeConditions,CONDITION_OPERATORS,makeCondition,conditionValueText} from '@/lib/conversationFlow';

// v0.10 visual flow designer: the business's own conversation flows as a flowchart. Each band is one kind of enquiry;
// each box is a step; arrows show where the conversation goes next, with any condition in plain English.
//  - Drag a box to move it (saved with the flow). Drag from the round handle on a box onto another box to connect them.
//  - Click an arrow to edit its branch: where it goes, the conditions, the order paths are checked, and when it moves on.
//  - A tested conversation lights up the path it took.
// Pointer events, so dragging works with a finger on an iPad as well as a mouse; arrow keys move a selected box.
const OUTCOME_ICON={calendar:CalendarClock,callback_request:PhoneCall,booking_link:ExternalLink};
// SVG shapes take explicit colours (theme variables), not utility classes.
const COLOURS={needs:'#b45309',band:'hsl(var(--muted) / 0.45)',box:'hsl(var(--background))',border:'hsl(var(--border))',line:'hsl(var(--muted-foreground))',selected:'hsl(var(--primary))',selectedFill:'hsl(var(--primary) / 0.08)',lit:'#059669',litFill:'#ecfdf5'};
const OUTCOME_SHORT={calendar:'Books from calendar',callback_request:'Team calls back',booking_link:'Booking link'};
const DRAG_THRESHOLD=4;

export default function ConversationFlowDesigner({graph,selected,onSelect,onChange,highlight=[],disabled=false}){
 const layout=flowLayout(graph||{});
 const lit=new Set(highlight),order=new Map(highlight.map((id,i)=>[id,i+1]));
 const svgRef=useRef(null),scrollRef=useRef(null),gesture=useRef(null),suppressClick=useRef(false);
 const [drag,setDrag]=useState(null),[selectedEdge,setSelectedEdge]=useState('');
 const edit=(next,select)=>{onChange(next);if(select!==undefined)onSelect(select);};
 const selectedRoute=(graph?.routes||[]).find(route=>route.entry===selected);
 const edge=(graph?.edges||[]).find(item=>item.id===selectedEdge)||null;
 const boxAt=(x,y)=>layout.boxes.find(box=>x>=box.x&&x<=box.x+BOX.width&&y>=box.y+12&&y<=box.y+12+BOX.height);
 const point=event=>{const rect=svgRef.current?.getBoundingClientRect();return rect?{x:event.clientX-rect.left,y:event.clientY-rect.top}:{x:0,y:0};};

 const startMove=(event,box)=>{if(disabled||event.button>0)return;event.stopPropagation();const p=point(event);gesture.current={kind:'move',id:box.id,start:p,origin:{x:box.x,y:box.y},moved:false};svgRef.current?.setPointerCapture?.(event.pointerId);};
 const startConnect=(event,box)=>{if(disabled||event.button>0)return;event.stopPropagation();const p=point(event);gesture.current={kind:'connect',from:box.id,start:p};setDrag({kind:'connect',from:box.id,x:p.x,y:p.y});svgRef.current?.setPointerCapture?.(event.pointerId);};
 // Dragging empty space scrolls the flowchart (the browser's own touch scrolling is off here so steps can be dragged).
 const startPan=event=>{if(event.button>0||gesture.current)return;const box=scrollRef.current;if(!box)return;gesture.current={kind:'pan',start:{x:event.clientX,y:event.clientY},scroll:{x:box.scrollLeft,y:box.scrollTop},moved:false};svgRef.current?.setPointerCapture?.(event.pointerId);};
 const onMove=event=>{const g=gesture.current;if(!g)return;
  if(g.kind==='pan'){const dx=event.clientX-g.start.x,dy=event.clientY-g.start.y;if(Math.hypot(dx,dy)>=DRAG_THRESHOLD)g.moved=true;if(scrollRef.current){scrollRef.current.scrollLeft=g.scroll.x-dx;scrollRef.current.scrollTop=g.scroll.y-dy;}return;}
  const p=point(event);
  if(g.kind==='move'){const dx=p.x-g.start.x,dy=p.y-g.start.y;if(!g.moved&&Math.hypot(dx,dy)<DRAG_THRESHOLD)return;g.moved=true;setDrag({kind:'move',id:g.id,x:g.origin.x+dx,y:g.origin.y+dy});}
  else setDrag({kind:'connect',from:g.from,x:p.x,y:p.y});};
 const onUp=event=>{const g=gesture.current;gesture.current=null;svgRef.current?.releasePointerCapture?.(event.pointerId);const p=point(event);setDrag(null);if(!g)return;
  // The click that follows releasing a drag must not undo what the drag selected.
  suppressClick.current=g.kind==='connect'||g.moved===true;
  if(g.kind==='pan')return;
  if(g.kind==='move'){if(g.moved)onChange(setStepPosition(graph,g.id,g.origin.x+p.x-g.start.x,g.origin.y+p.y-g.start.y));else{setSelectedEdge('');onSelect(g.id);}return;}
  const target=boxAt(p.x,p.y);
  if(target&&target.id!==g.from){const {graph:next,id}=addConnection(graph,g.from,target.id);onChange(next);setSelectedEdge(id);onSelect('');}};
 const keyMove=(event,box)=>{
  if(event.key==='Enter'||event.key===' '){event.preventDefault();setSelectedEdge('');onSelect(box.id);return;}
  const step={ArrowLeft:[-8,0],ArrowRight:[8,0],ArrowUp:[0,-8],ArrowDown:[0,8]}[event.key];
  if(step&&!disabled&&box.id===selected){event.preventDefault();onChange(setStepPosition(graph,box.id,box.x+step[0],box.y+step[1]));}
 };
 const positionOf=box=>drag?.kind==='move'&&drag.id===box.id?{x:drag.x,y:drag.y}:{x:box.x,y:box.y};
 const dragged=drag?.kind==='move'?layout.boxes.find(box=>box.id===drag.id):null;
 const connectFrom=drag?.kind==='connect'?layout.boxes.find(box=>box.id===drag.from):null;

 return <div className="space-y-3">
  <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Edit the flow">
   <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>{const {graph:next,id}=addRoute(graph,globalThis.prompt?.('What kind of enquiry is this? For example "Wedding dress appointments"')||'New conversation');edit(next,id);}}><GitBranch className="mr-1.5 h-4 w-4"/>Add a conversation</Button>
   <Button type="button" size="sm" variant="outline" disabled={disabled||!selected} onClick={()=>{const {graph:next,id}=addStepAfter(graph,selected);edit(next,id);}}><Plus className="mr-1.5 h-4 w-4"/>Add a step after this one</Button>
   <Button type="button" size="sm" variant="outline" disabled={disabled||!selected} onClick={()=>edit(removeStep(graph,selected),'')}><Trash2 className="mr-1.5 h-4 w-4"/>Remove this step</Button>
   <Button type="button" size="sm" variant="ghost" disabled={disabled||!(graph?.nodes||[]).some(node=>node.layout)} onClick={()=>onChange(clearPositions(graph))}>Tidy layout</Button>
   {selectedRoute&&<label className="flex items-center gap-2 text-xs">Conversation name<input aria-label="Conversation name" className="rounded border px-2 py-1" value={selectedRoute.label} disabled={disabled} onChange={e=>onChange(renameRoute(graph,selectedRoute.id,e.target.value))}/></label>}
   {highlight.length>0&&<span className="text-xs text-emerald-700">Highlighted: the path your test conversation took</span>}
  </div>
  {layout.boxes.length>0&&<p className="text-xs text-muted-foreground">Drag a step to move it. Drag from the round handle on a step onto another step to connect them. Click an arrow to set when that path is taken.</p>}
  {!layout.boxes.length&&<p className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground">No conversations yet. Upload example conversations, create them from your knowledge, or choose Add a conversation.</p>}
  {layout.boxes.length>0&&<div ref={scrollRef} className="overflow-auto rounded-lg border bg-muted/20" style={{maxHeight:600}}>
   <svg ref={svgRef} role="application" aria-label="Conversation flow" width={layout.width+(dragged?BOX.width:0)} height={layout.height+20+(dragged?BOX.height:0)} className="block select-none" style={{touchAction:'none'}}
    onPointerDown={startPan} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={()=>{gesture.current=null;setDrag(null);}} onClick={event=>{if(suppressClick.current){suppressClick.current=false;return;}if(event.target===svgRef.current)setSelectedEdge('');}}>
    <defs>{[['flow-arrow',COLOURS.line],['flow-arrow-lit',COLOURS.lit],['flow-arrow-selected',COLOURS.selected]].map(([id,colour])=><marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={colour}/></marker>)}</defs>
    {layout.bands.map(band=><g key={band.route.id||'loose'}>
     <rect x="4" y={band.y+6} width={layout.width-8} height={band.height+12} rx="10" fill={COLOURS.band} stroke={COLOURS.border} strokeDasharray={band.route.id?'':'4 4'}/>
     <foreignObject x="12" y={band.y+10} width={BOX.labelWidth-24} height={Math.max(40,band.height+4)}><div className="flex h-full flex-col justify-center text-xs"><span className="text-muted-foreground">{band.route.id?'When a visitor asks about':''}</span><span className="font-semibold leading-tight">{band.route.label}</span></div></foreignObject>
    </g>)}
    {layout.lines.map(line=>{const on=lit.has(line.edge.from)&&lit.has(line.edge.to),picked=line.edge.id===selectedEdge;const colour=picked?COLOURS.selected:on?COLOURS.lit:COLOURS.line;
     const hidden=drag?.kind==='move'&&(line.edge.from===drag.id||line.edge.to===drag.id);
     return <g key={line.edge.id} opacity={hidden?0.25:1}>
      <path d={line.path} fill="none" stroke={colour} strokeWidth={picked||on?2.5:1.5} markerEnd={`url(#${picked?'flow-arrow-selected':on?'flow-arrow-lit':'flow-arrow'})`}/>
      <path d={line.path} fill="none" stroke="transparent" strokeWidth="16" style={{cursor:'pointer'}} role="button" aria-label={'Path to '+((graph.nodes||[]).find(n=>n.id===line.edge.to)?.purpose||line.edge.to)} tabIndex={0}
       onClick={event=>{event.stopPropagation();setSelectedEdge(line.edge.id);onSelect('');}} onKeyDown={event=>{if(event.key==='Enter'){setSelectedEdge(line.edge.id);onSelect('');}}}/>
      {line.label&&<foreignObject x={line.labelX-(BOX.gapX-10)/2} y={line.labelY-30} width={BOX.gapX-10} height="30" pointerEvents="none"><div className="flex h-full items-end justify-center text-center text-[10px] leading-tight text-muted-foreground">{line.label}</div></foreignObject>}
     </g>;})}
    {connectFrom&&<line x1={connectFrom.x+BOX.width} y1={connectFrom.y+12+BOX.height/2} x2={drag.x} y2={drag.y} stroke={COLOURS.selected} strokeWidth="2" strokeDasharray="5 4" markerEnd="url(#flow-arrow-selected)"/>}
    {layout.boxes.map(box=>{const node=box.node||{},isSelected=box.id===selected,on=lit.has(box.id),Icon=OUTCOME_ICON[node.outcome],at=positionOf(box);
     // Spec v3.2 D2: a step built from uploaded conversations whose reply needs a fact approved knowledge lacks.
     const needs=Array.isArray(node.needs_facts)&&node.needs_facts.length>0;
     const asks=(node.follow_up_concepts||[]).map(conceptLabel),target=connectFrom&&connectFrom.id!==box.id&&boxAt(drag.x,drag.y)?.id===box.id;
     return <g key={box.id} transform={`translate(${at.x},${at.y+12})`} role="button" tabIndex={0} aria-label={'Step: '+node.purpose} aria-pressed={isSelected}
      onPointerDown={event=>startMove(event,box)} onKeyDown={event=>keyMove(event,box)} style={{cursor:disabled?'pointer':'grab',touchAction:'none'}} className="focus:outline-none">
      <rect width={BOX.width} height={BOX.height} rx="8" fill={isSelected?COLOURS.selectedFill:on?COLOURS.litFill:COLOURS.box} stroke={isSelected||target?COLOURS.selected:on?COLOURS.lit:needs?COLOURS.needs:COLOURS.border} strokeWidth={isSelected||on||target||needs?2:1} strokeDasharray={needs&&!isSelected&&!on?'5 3':undefined}/>
      <foreignObject x="8" y="6" width={BOX.width-22} height={BOX.height-12} pointerEvents="none"><div className="flex h-full flex-col justify-between text-[11px] leading-tight">
       <span className="line-clamp-2 font-medium">{on&&<span className="mr-1 rounded bg-emerald-600 px-1 text-[9px] text-white">{order.get(box.id)}</span>}{node.purpose||'Untitled step'}</span>
       <span className="flex items-center gap-1 truncate text-muted-foreground">{(node.variants||[]).length?<MessageSquare className="h-3 w-3 shrink-0" aria-label="Has approved replies"/>:null}{Icon&&<Icon className="h-3 w-3 shrink-0" aria-hidden="true"/>}
        {needs&&<AlertTriangle className="h-3 w-3 shrink-0 text-amber-700" aria-label="Needs a fact"/>}<span className="truncate">{needs?'Needs a fact':Icon?OUTCOME_SHORT[node.outcome]:asks.length?'Asks: '+asks.join(', '):(node.phrases||[]).length?(node.phrases.length+' example phrases'):'Click to edit'}</span></span>
      </div></foreignObject>
      {!disabled&&<circle cx={BOX.width} cy={BOX.height/2} r="8" fill={COLOURS.box} stroke={COLOURS.selected} strokeWidth="2" style={{cursor:'crosshair',touchAction:'none'}} role="button" aria-label={'Connect '+node.purpose+' to another step'} onPointerDown={event=>startConnect(event,box)}/>}
     </g>;})}
   </svg>
  </div>}
  {edge&&<BranchEditor graph={graph} edge={edge} disabled={disabled} onChange={onChange} onClose={()=>setSelectedEdge('')}/>}
 </div>;
}

// Edit one path between steps: where it goes, when it is taken, the order it is checked in, and when it moves on.
export function BranchEditor({graph,edge,disabled,onChange,onClose}){
 const name=id=>(graph.nodes||[]).find(node=>node.id===id)?.purpose||id;
 const siblings=pathsFrom(graph,edge.from),position=siblings.findIndex(item=>item.id===edge.id);
 const conditions=Array.isArray(edge.when)?edge.when:[],concepts=conceptOptions(graph);
 const setConditions=list=>onChange(updateConnection(graph,edge.id,{when:list}));
 const setRow=(index,fact,op,raw)=>{const spec=CONDITION_OPERATORS.find(item=>item.value===op);const built=makeCondition(fact,op,raw)||(spec?.needsValue?{fact,op,value:spec.list?[]:''}:{fact,op});setConditions(conditions.map((c,i)=>i===index?built:c));};
 return <section aria-label="Edit this path" className="space-y-3 rounded-lg border p-4 text-sm">
  <div className="flex items-start justify-between gap-3"><div><p className="font-semibold">Path from “{name(edge.from)}”</p><p className="text-xs text-muted-foreground">{describeConditions(conditions)||'Always taken when it is checked'}</p></div>
   <button type="button" aria-label="Close" onClick={onClose}><X className="h-4 w-4"/></button></div>
  <fieldset disabled={disabled} className="space-y-3">
   <label className="block">Goes to<select aria-label="Goes to" className="mt-1 w-full rounded border bg-background p-2" value={edge.to} onChange={e=>onChange(updateConnection(graph,edge.id,{to:e.target.value}))}>
    {(graph.nodes||[]).filter(node=>node.id!==edge.from).map(node=><option key={node.id} value={node.id}>{node.purpose||node.id}</option>)}</select></label>
   <label className="block">Moves on<select aria-label="Moves on" className="mt-1 w-full rounded border bg-background p-2" value={edge.on==='automatic'?'automatic':'visitor_input'} onChange={e=>onChange(updateConnection(graph,edge.id,{on:e.target.value}))}>
    <option value="visitor_input">After the visitor replies</option><option value="automatic">Straight away</option></select></label>
   <div className="space-y-2" role="group" aria-label="Only take this path when"><p className="font-medium">Only take this path when</p>
    {!conditions.length&&<p className="text-xs text-muted-foreground">No conditions: this path is taken whenever it is reached in order.</p>}
    {conditions.map((condition,index)=>{const spec=CONDITION_OPERATORS.find(item=>item.value===condition.op);return <div key={index+':'+condition.fact+':'+condition.op} className="flex flex-wrap items-center gap-2">
     {index>0&&<span className="text-xs text-muted-foreground">and</span>}
     <select aria-label="Detail" className="rounded border bg-background p-1.5" value={condition.fact} onChange={e=>setRow(index,e.target.value,condition.op,conditionValueText(condition))}>
      {[...concepts,...(concepts.some(c=>c.value===condition.fact)?[]:[{value:condition.fact,label:conceptLabel(condition.fact)}])].map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>
     <select aria-label="Condition" className="rounded border bg-background p-1.5" value={condition.op} onChange={e=>setRow(index,condition.fact,e.target.value,conditionValueText(condition))}>
      {CONDITION_OPERATORS.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select>
     {spec?.needsValue&&<input aria-label="Value" className="min-w-[140px] flex-1 rounded border p-1.5" placeholder={spec.list?'For example: lace, satin':spec.number?'A number':'Value'} defaultValue={conditionValueText(condition)}
      onBlur={e=>setRow(index,condition.fact,condition.op,e.target.value)}/>}
     <button type="button" aria-label="Remove this condition" onClick={()=>setConditions(conditions.filter((_,i)=>i!==index))}><X className="h-4 w-4"/></button>
    </div>;})}
    <Button type="button" size="sm" variant="outline" disabled={conditions.length>=12} onClick={()=>setConditions([...conditions,{fact:(graph.nodes||[]).find(node=>node.id===edge.from)?.follow_up_concepts?.[0]||'service.need',op:'exists'}])}><Plus className="mr-1 h-3.5 w-3.5"/>Add a condition</Button>
   </div>
   {siblings.length>1&&<div className="flex flex-wrap items-center gap-2"><span>Checked {position+1} of {siblings.length} paths from this step</span>
    <Button type="button" size="sm" variant="outline" disabled={position===0} onClick={()=>onChange(movePath(graph,edge.id,-1))}><ArrowUp className="mr-1 h-3.5 w-3.5"/>Check earlier</Button>
    <Button type="button" size="sm" variant="outline" disabled={position===siblings.length-1} onClick={()=>onChange(movePath(graph,edge.id,1))}><ArrowDown className="mr-1 h-3.5 w-3.5"/>Check later</Button></div>}
   <Button type="button" size="sm" variant="outline" className="text-destructive" onClick={()=>{onChange(removeConnection(graph,edge.id));onClose();}}><Trash2 className="mr-1 h-3.5 w-3.5"/>Delete this path</Button>
  </fieldset>
 </section>;
}
