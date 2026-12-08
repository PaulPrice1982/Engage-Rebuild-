import {useEffect,useRef,useState} from 'react';
import {AlertTriangle,ArrowDown,ArrowUp,CalendarClock,CircleStop,ClipboardList,ExternalLink,FileText,HelpCircle,MessageSquare,PhoneCall,Plus,StickyNote,Trash2,GitBranch,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {conceptLabel,conceptOptions,addRoute,removeStep,renameRoute,removeConnection,updateConnection,pathsFrom,movePath,describeConditions,
 CONDITION_OPERATORS,makeCondition,conditionValueText,visioLayout,routeSubgraph,decisionFor,shapeText,shapeOutline,flowchartSvg,escapeXml,addBranch,
 connectSteps,makeLastPath,LEGEND,ANYTIME_HELP,STEP_TYPES,stepType,inferStepType,setStepType,addTypedStep,followWarning,replyLinks,
 pointToNewStep,DETAILS_FORM_HELP,CHOOSE_CONCEPT,branchFact,stepList} from '@/lib/conversationFlow';

// v0.7 flowchart designer, drawn the way you would draw a process in Visio (Paul's brief): a Start pill for each kind of
// enquiry, a rectangle for each step saying what the assistant says or asks, a decision diamond wherever a step has more
// than one way out (with the visitor's answer on each branch), and End pills for outcomes. Top to bottom by default,
// left to right on request; zoom, fit to screen, export as SVG or PNG and print for the customer to sign off.
//  - Click a rectangle to edit the step (the step editor below the flowchart). Click a diamond to add, reorder or edit
//    its branches. Click a connector to edit that path. Add a step after any shape.
//  - Drag from the round handle on a step onto another step to connect them.
// The diamond is a view of the step's outgoing connections: every edit goes through the graph functions in
// src/lib/conversationFlow.js, so the stored graph, its validation and the runtime are unchanged.
// Pointer events, so dragging works with a finger on an iPad as well as a mouse; every shape is reachable with Tab and
// opens with Enter or Space.
const OUTCOME_ICON={calendar:CalendarClock,callback_request:PhoneCall,booking_link:ExternalLink};
// SVG shapes take explicit colours (theme variables), not utility classes.
const COLOURS={text:'hsl(var(--foreground))',type:'#1d4ed8',muted:'hsl(var(--muted-foreground))',needs:'#b45309',panel:'hsl(var(--muted) / 0.45)',border:'hsl(var(--border))',
 line:'hsl(var(--muted-foreground))',halo:'hsl(var(--background))',selected:'hsl(var(--primary))',lit:'#059669',
 fill:{step:'hsl(var(--background))',decision:'hsl(38 92% 50% / 0.12)',start:'hsl(217 91% 60% / 0.14)',end:'hsl(160 84% 39% / 0.14)',note:'hsl(48 96% 53% / 0.14)'},
 stroke:{step:'hsl(var(--foreground) / 0.7)',decision:'#b45309',start:'#1d4ed8',end:'#047857',note:'#a16207'}};
const DRAG_THRESHOLD=4,ZOOMS=[0.25,0.33,0.5,0.67,0.8,1,1.25,1.5,2];
const clampZoom=value=>Math.min(2,Math.max(0.2,value));
const today=()=>{const d=new Date();return String(d.getDate()).padStart(2,'0')+'/'+String(d.getMonth()+1).padStart(2,'0')+'/'+d.getFullYear();};
const slug=text=>String(text||'conversation-flows').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60)||'conversation-flows';

function download(name,blob){
 const url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
// PNG: draw the standalone SVG (no HTML inside it, so the canvas stays exportable) at up to twice the size.
async function svgToPng(svg,width,height){
 const scale=Math.max(0.1,Math.min(2,16000/width,16000/height,Math.sqrt(60e6/(width*height))));
 const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'})),image=new Image();
 try{
  await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('The flowchart could not be drawn as an image.'));image.src=url;});
  const canvas=document.createElement('canvas');canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
  const context=canvas.getContext('2d');context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
  return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('The flowchart is too large for a PNG. Export as SVG instead.')),'image/png'));
 }finally{URL.revokeObjectURL(url);}
}
// Print from a hidden frame holding only the flowchart, scaled to the page width.
function printSvg(svg,title,anytime=[]){
 const frame=document.createElement('iframe');frame.setAttribute('aria-hidden','true');frame.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0';
 document.body.appendChild(frame);const doc=frame.contentDocument;
 doc.open();doc.write('<!doctype html><html><head><meta charset="utf-8"><title>'+escapeXml(title)+'</title><style>@page{margin:10mm}html,body{margin:0;font-family:Arial,Helvetica,sans-serif}svg{display:block;width:100%;height:auto}.replies{page-break-before:always;font-size:11pt}.replies li{margin:0 0 4pt}</style></head><body>'+svg+
  (anytime.length?'<section class="replies"><h2>'+escapeXml(ANYTIME_HELP)+'</h2><ul>'+anytime.map(reply=>'<li>'+escapeXml(reply.question)+'</li>').join('')+'</ul></section>':'')+'</body></html>');doc.close();
 setTimeout(()=>{frame.contentWindow?.focus();frame.contentWindow?.print();setTimeout(()=>frame.remove(),2000);},150);
}

// replies: the business's instant replies (question, answer, status, proposal_id), when known.
export default function ConversationFlowDesigner({graph,selected,onSelect,onChange,highlight=[],disabled=false,replies}){
 const routes=graph?.routes||[];
 const [direction,setDirection]=useState('down'),[zoom,setZoom]=useState(1),[notice,setNotice]=useState('');
 // Opened from the list of conversations: show that conversation on its own (All conversations is one click away).
 const [routeId,setRouteId]=useState(()=>routes.find(route=>route.entry===selected)?.id||'');
 const [selectedEdge,setSelectedEdge]=useState(''),[focus,setFocus]=useState(null),[drag,setDrag]=useState(null),[palette,setPalette]=useState(null);
 // v0.7 accessibility: the shape or path that has keyboard focus is drawn with a navy outline (H5), and "Connect this step
 // to..." joins two existing steps without dragging (H6).
 const [focused,setFocused]=useState(''),[connecting,setConnecting]=useState(false);
 const svgRef=useRef(null),scrollRef=useRef(null),gesture=useRef(null),suppressClick=useRef(false);
 const shownRoute=routes.find(route=>route.id===routeId)||null;
 const view=shownRoute?routeSubgraph(graph||{},shownRoute.id):(graph||{});
 const layout=visioLayout(view,{direction,replies});
 const lit=new Set(highlight),order=new Map(highlight.map((id,i)=>[id,i+1]));
 const steps=layout.shapes.filter(shape=>shape.kind==='step');
 const edit=(next,select)=>{onChange(next);if(select!==undefined)onSelect(select);};
 // A reply note belongs to its step: choosing it opens the step, with the note's answers shown under the flowchart.
 const pick=(kind,id)=>{setSelectedEdge('');setFocus(kind==='step'?null:{kind,id});onSelect(kind==='step'||kind==='note'?id:'');};
 const selectedRoute=routes.find(route=>route.entry===selected)||(focus?.kind==='start'?routes.find(route=>route.id===focus.id):null);
 const edge=(graph?.edges||[]).find(item=>item.id===selectedEdge)||null;
 const decisionId=focus?.kind==='decision'?focus.id:'';
 const stepAt=(x,y)=>steps.find(box=>x>=box.x&&x<=box.x+box.w&&y>=box.y&&y<=box.y+box.h);
 const point=event=>{const rect=svgRef.current?.getBoundingClientRect();return rect?{x:(event.clientX-rect.left)/zoom,y:(event.clientY-rect.top)/zoom}:{x:0,y:0};};

 // Add a step after whatever is chosen, or on the chosen path: the palette of step types opens first. After a Start
 // pill the step becomes the first step; after a step with a way out (or a diamond) it is a new branch with a condition
 // to fill in; on a path it goes between the two steps; otherwise it simply follows. A Decision adds branches instead.
 const target=selectedEdge?{kind:'edge',id:selectedEdge}:focus?.kind==='note'?{kind:'step',id:focus.id}:focus||(selected?{kind:'step',id:selected}:null);
 const addTyped=(key,options)=>{
  const result=addTypedStep(graph,palette||target,key,options);
  if(result.error)return result;
  setPalette(null);onChange(result.graph);
  if(result.decision){setSelectedEdge('');setFocus({kind:'decision',id:result.decision});onSelect('');}
  else pick('step',result.id);
  return result;
 };
 // Fit the whole journey, top to bottom as well as across: the box can grow to 75% of the window height.
 const fit=()=>{const box=scrollRef.current;const width=box?.clientWidth||900,height=Math.max(240,(globalThis.innerHeight||800)*0.75-4);setZoom(clampZoom(Math.min((width-16)/layout.width,(height-16)/layout.height,1)));};
 const step=direction=>{const index=ZOOMS.findIndex(value=>value>=zoom-0.001);setZoom(ZOOMS[Math.min(ZOOMS.length-1,Math.max(0,(index<0?ZOOMS.length-1:index)+direction))]);};
 const title=(shownRoute?'Conversation flow: '+shownRoute.label:'Conversation flows')+' ('+today()+')';
 const exportAs=async kind=>{
  setNotice('');
  try{
   const svg=flowchartSvg(layout,{title}),name=slug(shownRoute?.label)+'-flowchart';
   if(kind==='svg')download(name+'.svg',new Blob([svg],{type:'image/svg+xml'}));
   else if(kind==='png')download(name+'.png',await svgToPng(svg,layout.width,layout.height+40));
   else printSvg(flowchartSvg(layout,{title,anytime:false}),title,layout.anytime);
  }catch(error){setNotice(error?.message||'The flowchart could not be exported. Please try again.');}
 };

 const startConnect=(event,box)=>{if(disabled||event.button>0)return;event.stopPropagation();const p=point(event);gesture.current={kind:'connect',from:box.id,start:p};setDrag({from:box.id,x:p.x,y:p.y});svgRef.current?.setPointerCapture?.(event.pointerId);};
 // Dragging empty space scrolls the flowchart (the browser's own touch scrolling is off here so handles can be dragged).
 const startPan=event=>{if(event.button>0||gesture.current)return;const box=scrollRef.current;if(!box)return;gesture.current={kind:'pan',start:{x:event.clientX,y:event.clientY},scroll:{x:box.scrollLeft,y:box.scrollTop},moved:false,pointer:event.pointerId};};
 const onMove=event=>{const g=gesture.current;if(!g)return;
  if(g.kind==='pan'){const dx=event.clientX-g.start.x,dy=event.clientY-g.start.y;// Capture only once it is really a drag, so a tap on a shape still reaches that shape as a click.
  if(!g.moved&&Math.hypot(dx,dy)>=DRAG_THRESHOLD){g.moved=true;svgRef.current?.setPointerCapture?.(g.pointer);}if(scrollRef.current){scrollRef.current.scrollLeft=g.scroll.x-dx;scrollRef.current.scrollTop=g.scroll.y-dy;}return;}
  const p=point(event);setDrag({from:g.from,x:p.x,y:p.y});};
 const onUp=event=>{const g=gesture.current;gesture.current=null;svgRef.current?.releasePointerCapture?.(event.pointerId);const p=point(event);setDrag(null);if(!g)return;
  // The click that follows releasing a drag must not undo what the drag selected.
  suppressClick.current=g.kind==='connect'||g.moved===true;
  if(g.kind!=='connect')return;
  const to=stepAt(p.x,p.y);
  if(to&&to.id!==g.from)joinSteps(g.from,to.id);};
 // The drag and the keyboard "Connect this step to..." both end here.
 const joinSteps=(from,to)=>{const {graph:next,id}=connectSteps(graph,from,to);onChange(next);setFocus(null);setSelectedEdge(id);onSelect('');setConnecting(false);};
 const activate=(event,kind,id)=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();pick(kind,id);}};
 const connectFrom=drag?steps.find(box=>box.id===drag.from):null;
 const isPicked=shape=>shape.kind==='step'?shape.id===selected:shape.kind==='note'?focus?.kind==='note'&&focus.id===shape.id:focus?.kind===shape.kind&&focus.id===shape.id;
 const noteFor=focus?.kind==='note'?layout.shapes.find(shape=>shape.kind==='note'&&shape.id===focus.id):null;
 const ariaFor=shape=>shape.kind==='step'?'Step: '+(shape.node?.purpose||'Untitled step'):shape.kind==='decision'?'Decision: '+shape.decision.question+' ('+shape.decision.branches.length+' branches)':shape.kind==='start'?shape.label:shape.kind==='note'?'Instant replies at this step: '+shape.replies.map(item=>item.question||'linked reply').join('; '):'End: '+shape.label;

 return <div className="space-y-3">
  <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Edit the flow">
   <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>{const {graph:next,id}=addRoute(graph,globalThis.prompt?.('What kind of enquiry is this? For example "Wedding dress appointments"')||'New conversation');setRouteId('');edit(next,id);}}><GitBranch className="mr-1.5 h-4 w-4"/>Add a conversation</Button>
   <Button type="button" size="sm" variant="outline" disabled={disabled||!target} aria-haspopup="menu" aria-expanded={Boolean(palette)} onClick={()=>setPalette(palette?null:target)}><Plus className="mr-1.5 h-4 w-4"/>{target?.kind==='edge'?'Add a step on this path':'Add a step after this one'}</Button>
   <Button type="button" size="sm" variant="outline" disabled={disabled||!selected} aria-expanded={connecting&&Boolean(selected)} onClick={()=>setConnecting(!connecting)}>Connect this step to...</Button>
   {connecting&&selected&&!disabled&&<label className="flex items-center gap-2 text-xs">Connect to<select aria-label="Connect this step to" className="rounded border bg-background px-2 py-1" value="" autoFocus
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setConnecting(false);}}} onChange={event=>{if(event.target.value)joinSteps(selected,event.target.value);}}>
    <option value="">Choose a step</option>{(graph?.nodes||[]).filter(n=>n.id!==selected).map(n=><option key={n.id} value={n.id}>{n.purpose||'Untitled step'}</option>)}</select></label>}
   <Button type="button" size="sm" variant="outline" disabled={disabled||!selected} onClick={()=>edit(removeStep(graph,selected),'')}><Trash2 className="mr-1.5 h-4 w-4"/>Remove this step</Button>
   {selectedRoute&&<label className="flex items-center gap-2 text-xs">Conversation name<input aria-label="Conversation name" className="rounded border px-2 py-1" value={selectedRoute.label} disabled={disabled} onChange={e=>onChange(renameRoute(graph,selectedRoute.id,e.target.value))}/></label>}
  </div>
  <div className="flex flex-wrap items-center gap-2 text-xs" role="toolbar" aria-label="View and share the flowchart">
   <label className="flex items-center gap-1">Show<select aria-label="Show" className="rounded border bg-background px-2 py-1" value={routeId} onChange={e=>setRouteId(e.target.value)}>
    <option value="">All conversations</option>{routes.map(route=><option key={route.id} value={route.id}>{route.label}</option>)}</select></label>
   <Button type="button" size="sm" variant="outline" aria-pressed={direction==='right'} onClick={()=>setDirection(direction==='down'?'right':'down')}>{direction==='down'?'Left to right':'Top to bottom'}</Button>
   <Button type="button" size="sm" variant="outline" aria-label="Zoom out" disabled={zoom<=ZOOMS[0]} onClick={()=>step(-1)}>Zoom out</Button>
   <span aria-live="polite" className="w-10 text-center">{Math.round(zoom*100)}%</span>
   <Button type="button" size="sm" variant="outline" aria-label="Zoom in" disabled={zoom>=2} onClick={()=>step(1)}>Zoom in</Button>
   <Button type="button" size="sm" variant="outline" onClick={fit}>Fit to screen</Button>
   <Button type="button" size="sm" variant="ghost" disabled={layout.empty} onClick={()=>exportAs('svg')}>Export as SVG</Button>
   <Button type="button" size="sm" variant="ghost" disabled={layout.empty} onClick={()=>exportAs('png')}>Export as PNG</Button>
   <Button type="button" size="sm" variant="ghost" disabled={layout.empty} onClick={()=>exportAs('print')}>Print</Button>
   {highlight.length>0&&<span className="text-emerald-700">Highlighted: the path your test conversation took</span>}
  </div>
  {notice&&<p role="alert" className="text-xs text-destructive">{notice}</p>}
  {palette&&!disabled&&<StepPalette graph={graph} target={palette} replies={replies} onAdd={addTyped} onClose={()=>setPalette(null)}/>}
  {!layout.empty&&<p className="text-xs text-muted-foreground">Click a step to change what the assistant says or asks. Click a diamond to add, reorder or edit its branches. Drag from the round handle on a step onto another step to connect them, or choose a step and use Connect this step to.</p>}
  {!layout.empty&&<ul aria-label="Key" className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
   <li className="flex items-start gap-1.5"><svg width="22" height="14" aria-hidden="true" className="mt-0.5 shrink-0"><rect x="1" y="1" width="20" height="12" rx="2" fill="none" stroke={COLOURS.needs} strokeWidth="1.5" strokeDasharray="4 2"/></svg><span>{LEGEND.needs}</span></li>
   <li className="flex items-start gap-1.5"><svg width="22" height="14" aria-hidden="true" className="mt-0.5 shrink-0"><path d="M1,7 H21" stroke={COLOURS.line} strokeWidth="1.5" strokeDasharray="5 3"/></svg><span>{LEGEND.loop}</span></li>
   <li className="flex items-start gap-1.5"><svg width="22" height="14" aria-hidden="true" className="mt-0.5 shrink-0"><path d="M1,1 H16 L21,6 V13 H1 Z" fill={COLOURS.fill.note} stroke={COLOURS.stroke.note}/></svg><span>{LEGEND.note}</span></li>
  </ul>}
  {layout.empty&&<p className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground">No conversations yet. Upload example conversations, create them from your knowledge, or choose Add a conversation.</p>}
  {!layout.empty&&<div ref={scrollRef} className="overflow-auto rounded-lg border bg-muted/20" style={{maxHeight:'75vh'}}>
   <svg ref={svgRef} role="group" aria-label={'Conversation flowchart, '+(direction==='down'?'top to bottom':'left to right')} data-direction={layout.direction} width={Math.ceil(layout.width*zoom)} height={Math.ceil(layout.height*zoom)} viewBox={`0 0 ${layout.width} ${layout.height}`}
    className="block select-none" style={{touchAction:'none'}} fontFamily="inherit"
    onPointerDown={startPan} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={()=>{gesture.current=null;setDrag(null);}} onClick={event=>{if(suppressClick.current){suppressClick.current=false;return;}if(event.target===svgRef.current){setSelectedEdge('');setFocus(null);}}}>
    <defs>{[['flow-arrow',COLOURS.line],['flow-arrow-lit',COLOURS.lit],['flow-arrow-selected',COLOURS.selected]].map(([id,colour])=><marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={colour}/></marker>)}</defs>
    {layout.panels.map(panel=><g key={panel.key}><rect x={panel.x} y={panel.y} width={panel.w} height={panel.h} rx="12" fill={COLOURS.panel} stroke={COLOURS.border} strokeDasharray={panel.loose?'4 4':undefined}/>
     {panel.loose&&<text x={panel.x+12} y={panel.y+18} fontSize="11" fill={COLOURS.muted}>{panel.label}</text>}</g>)}
    {layout.connectors.map(line=>{const on=lit.has(line.from)&&(lit.has(line.to)||line.kind==='into'),picked=Boolean(line.edge)&&line.edge.id===selectedEdge;const colour=picked?COLOURS.selected:on?COLOURS.lit:COLOURS.line;
     return <g key={line.key} data-connector={line.kind} data-main={line.main?'true':undefined}>
      {focused==='p:'+line.key&&<path d={line.path} fill="none" stroke="#0E1B2A" strokeWidth="3" pointerEvents="none" data-focus-ring=""/>}
      <path d={line.path} fill="none" stroke={colour} strokeWidth={picked||on?2.5:1.5} strokeDasharray={line.loop?'6 4':line.kind==='note'?'2 3':undefined} markerEnd={line.kind==='note'?undefined:`url(#${picked?'flow-arrow-selected':on?'flow-arrow-lit':'flow-arrow'})`}/>
      {line.edge&&<path d={line.path} fill="none" stroke="transparent" strokeWidth="16" style={{cursor:'pointer'}} role="button" tabIndex={0} className="kb-svg-focus"
       onFocus={()=>setFocused('p:'+line.key)} onBlur={()=>setFocused(current=>current==='p:'+line.key?'':current)}
       aria-label={'Path to '+((graph.nodes||[]).find(n=>n.id===line.edge.to)?.purpose||line.edge.to)+(line.label?': '+line.label.text:'')}
       onClick={event=>{event.stopPropagation();setFocus(null);setSelectedEdge(line.edge.id);onSelect('');}} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();setFocus(null);setSelectedEdge(line.edge.id);onSelect('');}}}><title>{describeConditions(line.edge.when)||line.label?.text||'Always'}</title></path>}
      {line.label&&<text data-label="answer" x={line.label.x} y={line.label.y} fontSize="10.5" fill={COLOURS.text} textAnchor={line.label.anchor} transform={line.label.rotate?`rotate(-90 ${line.label.x} ${line.label.y})`:undefined} paintOrder="stroke" stroke={COLOURS.halo} strokeWidth="4" strokeLinejoin="round" pointerEvents="none">
       {line.label.lines.map((text,i)=><tspan key={i} x={line.label.x} dy={i?12:0}>{text}</tspan>)}</text>}
     </g>;})}
    {connectFrom&&<line x1={connectFrom.x+connectFrom.w} y1={connectFrom.y+connectFrom.h/2} x2={drag.x} y2={drag.y} stroke={COLOURS.selected} strokeWidth="2" strokeDasharray="5 4" markerEnd="url(#flow-arrow-selected)"/>}
    {layout.shapes.map(shape=>{const picked=isPicked(shape),node=shape.node||{},on=shape.kind==='step'&&lit.has(shape.id),needs=shape.kind==='step'&&shape.summary?.needs;
     const outline=shapeOutline(shape),Icon=shape.kind==='step'?OUTCOME_ICON[node.outcome]:null;
     const dropTarget=connectFrom&&shape.kind==='step'&&connectFrom.id!==shape.id&&stepAt(drag.x,drag.y)?.id===shape.id;
     const keyed=focused==='s:'+shape.key;
     const stroke=picked||dropTarget||keyed?COLOURS.selected:on?COLOURS.lit:needs?COLOURS.needs:COLOURS.stroke[shape.kind];
     return <g key={shape.key} data-shape={shape.kind} transform={`translate(${Math.round(shape.x)},${Math.round(shape.y)})`} role="button" tabIndex={0} aria-label={ariaFor(shape)} aria-pressed={picked}
      onClick={event=>{event.stopPropagation();if(suppressClick.current){suppressClick.current=false;return;}pick(shape.kind,shape.id);}} onKeyDown={event=>activate(event,shape.kind,shape.id)} style={{cursor:'pointer'}} className="kb-svg-focus focus:outline-none"
      onFocus={()=>setFocused('s:'+shape.key)} onBlur={()=>setFocused(current=>current==='s:'+shape.key?'':current)}>
      {keyed&&<rect x={-5} y={-5} width={Math.round(shape.w+10)} height={Math.round(shape.h+10)} rx="10" fill="none" stroke="#0E1B2A" strokeWidth="2" pointerEvents="none" data-focus-ring=""/>}
      {needs&&<title>{LEGEND.needs}</title>}
      {shape.kind==='note'&&<title>{shape.replies.map(item=>(item.question||'Linked instant reply')+': '+(item.active?item.answer||'':'no longer active')).join('\n')}</title>}
      {outline.tag==='path'?<path d={outline.d} fill={on?'#ecfdf5':COLOURS.fill[shape.kind]} stroke={stroke} strokeWidth={keyed?3:picked||on||dropTarget?2.5:shape.kind==='note'?1.2:1.5} strokeDasharray={needs&&!picked&&!on?'5 3':undefined}/>
       :outline.tag==='polygon'?<polygon points={outline.points} fill={COLOURS.fill.decision} stroke={stroke} strokeWidth={keyed?3:picked||dropTarget?2.5:1.5}/>
       :<rect width={outline.width} height={outline.height} rx={outline.rx} fill={on?'#ecfdf5':COLOURS.fill[shape.kind]} stroke={stroke} strokeWidth={keyed?3:picked||on||dropTarget?2.5:1.5} strokeDasharray={needs&&!picked&&!on?'5 3':undefined}/>}
      {shapeText(shape).map((row,i)=><text key={i} x={row.x} y={row.y} fontSize={row.size} fontWeight={row.weight} textAnchor={row.anchor} fill={row.role==='muted'?COLOURS.muted:row.role==='needs'?COLOURS.needs:row.role==='type'?COLOURS.type:COLOURS.text} letterSpacing={row.role==='type'?0.6:undefined} data-role={row.role} pointerEvents="none">{row.text}</text>)}
      {shape.kind==='step'&&<g transform={`translate(${shape.w-24},4)`} pointerEvents="none">
       {on&&<text x="-6" y="12" fontSize="10" fontWeight="700" fill={COLOURS.lit} textAnchor="end">{order.get(shape.id)}</text>}
       {needs?<AlertTriangle width="14" height="14" color={COLOURS.needs} aria-label="Needs a fact"/>:Icon?<Icon width="14" height="14" color={COLOURS.muted} aria-hidden="true"/>:(node.variants||[]).length?<MessageSquare width="14" height="14" color={COLOURS.muted} aria-label="Has approved replies"/>:null}</g>}
      {shape.kind==='step'&&!disabled&&<circle cx={shape.w} cy={shape.h/2} r="8" fill={COLOURS.fill.step} stroke={COLOURS.selected} strokeWidth="2" style={{cursor:'crosshair',touchAction:'none'}} aria-hidden="true" data-connect-handle="" onPointerDown={event=>startConnect(event,shape)}><title>{'Drag to connect '+(node.purpose||'this step')+' to another step'}</title></circle>}
     </g>;})}
   </svg>
  </div>}
  {!layout.empty&&<StepList groups={stepList(view)} selected={selected} onPick={id=>pick('step',id)}/>}
  {noteFor&&<section aria-label="Instant replies at this step" className="space-y-2 rounded-lg border p-4 text-sm">
   <div className="flex items-start justify-between gap-3"><p className="font-semibold">Instant replies at “{noteFor.node?.purpose||(graph?.nodes||[]).find(n=>n.id===noteFor.id)?.purpose||noteFor.id}”</p><button type="button" aria-label="Close" onClick={()=>setFocus(null)}><X className="h-4 w-4"/></button></div>
   <ul className="space-y-2">{noteFor.replies.map(item=><li key={item.key} className="rounded border p-2"><p className="font-medium">Visitor asks: {item.question||'a linked instant reply'}</p>
    {item.active?<p className="text-muted-foreground">Instant reply: {item.answer}</p>:<p className="text-amber-700">This instant reply is no longer active, so this flow cannot be published. Accept it again on the Instant replies page, or remove the link in the step editor.</p>}</li>)}</ul>
   <p className="text-xs text-muted-foreground">Link or unlink instant replies in the step editor below.</p>
  </section>}
  {Array.isArray(replies)&&layout.anytime.length>0&&<AnytimeReplies replies={layout.anytime}/>}
  {decisionId&&<DecisionEditor graph={graph} nodeId={decisionId} disabled={disabled} onChange={onChange} onEditPath={id=>{setFocus(null);setSelectedEdge(id);}} onAddStep={id=>setPalette({kind:'edge',id})} onClose={()=>setFocus(null)}/>}
  {edge&&<BranchEditor graph={graph} edge={edge} disabled={disabled} onChange={onChange} onClose={()=>setSelectedEdge('')}/>}
 </div>;
}

// RC2.1 accessibility (M6 follow-up): the same journey as a plain list under the flowchart, for keyboard and screen-reader
// users. Closed by default with the count, like Can be asked at any point. Each step's name is a real button that opens
// the step editor, as clicking the rectangle does; each way out says the answer and the step it leads to.
export function StepList({groups,selected,onPick}){
 const [open,setOpen]=useState(false);
 const count=groups.reduce((total,group)=>total+group.steps.length,0);
 return <section aria-label="Steps in words" data-step-list="" className="rounded-lg border p-3 text-sm">
  <button type="button" aria-expanded={open} aria-controls="flow-step-list" className="flex w-full items-center justify-between text-left font-medium" onClick={()=>setOpen(!open)}>
   <span>Steps in words ({count} step{count===1?'':'s'})</span><span className="text-xs text-muted-foreground">{open?'Hide':'Show'}</span></button>
  {open&&<div id="flow-step-list" className="mt-2 space-y-3">
   <p className="text-xs text-muted-foreground">The same journey as the flowchart, as a list. Choose a step’s name to change it.</p>
   {groups.map(group=><div key={group.key||'loose'} className="space-y-1">
    <h3 className="font-semibold">{group.label}</h3>
    <ol className="space-y-2">{group.steps.map(step=><li key={step.id} data-step-id={step.id} className="rounded border p-2">
     <p><span className="text-xs font-semibold uppercase tracking-wide text-blue-700">{step.type}</span>{' '}
      <button type="button" className="font-medium underline underline-offset-2" aria-pressed={step.id===selected} onClick={()=>onPick(step.id)}>{step.title}</button></p>
     <p className="text-muted-foreground">{step.says}</p>
     {step.collects&&<p className="text-muted-foreground">{step.collects}</p>}
     {step.needs&&<p className="text-amber-700">Needs a fact: the reply at this step relied on a fact your approved knowledge does not have yet. Add it under Knowledge.</p>}
     {step.ends?<p>The conversation ends here.</p>:<>
      {step.question&&<p>{step.question}</p>}
      <ul aria-label={'Where '+step.title+' leads'} className="list-disc pl-5">{step.leads.map((lead,i)=><li key={i}>{lead.label}: goes to {lead.toTitle}{lead.detail&&lead.detail!==lead.label?<span className="text-muted-foreground"> ({lead.detail})</span>:null}</li>)}</ul></>}
    </li>)}</ol>
   </div>)}
  </div>}
 </section>;
}

// Instant replies linked to no step: closed by default with the count, searchable, ten at a time.
export function AnytimeReplies({replies}){
 const [open,setOpen]=useState(false),[search,setSearch]=useState(''),[shown,setShown]=useState(10);
 const term=search.trim().toLowerCase();
 const matching=term?replies.filter(reply=>(reply.question+' '+reply.answer).toLowerCase().includes(term)):replies;
 return <section aria-label="Instant replies that can be asked at any point" className="rounded-lg border p-3 text-sm">
  <button type="button" aria-expanded={open} className="flex w-full items-center justify-between text-left font-medium" onClick={()=>setOpen(!open)}>
   <span>Can be asked at any point ({replies.length} instant repl{replies.length===1?'y':'ies'})</span><span className="text-xs text-muted-foreground">{open?'Hide':'Show'}</span></button>
  {open&&<div className="mt-2 space-y-2">
   <p className="text-xs text-muted-foreground">{ANYTIME_HELP.replace('Can be asked at any point. ','')} To make one lead into a conversation, link it to that conversation’s first step in the step editor.</p>
   <input type="search" aria-label="Search instant replies" placeholder="Search questions and answers" className="w-full rounded border bg-background px-2 py-1.5" value={search} onChange={e=>{setSearch(e.target.value);setShown(10);}}/>
   {!matching.length&&<p className="text-xs text-muted-foreground">No instant replies match.</p>}
   <ul className="space-y-1">{matching.slice(0,shown).map(reply=><li key={reply.proposal_id||reply.question}><span className="font-medium">{reply.question}</span><span className="block text-xs text-muted-foreground">{reply.answer}</span></li>)}</ul>
   {matching.length>shown&&<Button type="button" size="sm" variant="outline" onClick={()=>setShown(shown+10)}>Show more ({matching.length-shown} left)</Button>}
  </div>}
 </section>;
}

// A diamond's branches, in the order they are checked: the visitor's answer, where it goes, and its place in the
// order. "Otherwise" is the branch with no condition, checked last.
export function DecisionEditor({graph,nodeId,disabled,onChange,onEditPath,onAddStep,onClose}){
 const node=(graph.nodes||[]).find(item=>item.id===nodeId);
 const decision=decisionFor(graph,nodeId),branches=decision?.branches||pathsFrom(graph,nodeId).map(edge=>({edge,label:'Always',detail:describeConditions(edge.when)||'Always taken',otherwise:true,shadows:false}));
 return <section aria-label="Edit this decision" className="space-y-3 rounded-lg border p-4 text-sm">
  <div className="flex items-start justify-between gap-3"><div><p className="font-semibold">Decision after “{node?.purpose||nodeId}”: {decision?.question||'Where next?'}</p>
   <p className="text-xs text-muted-foreground">The assistant checks these answers in order and follows the first that matches. Otherwise is used when none of the others applies.</p></div>
   <button type="button" aria-label="Close" onClick={onClose}><X className="h-4 w-4"/></button></div>
  <fieldset disabled={disabled} className="space-y-2">
   <ol className="space-y-2" aria-label="Branches">{branches.map((branch,index)=><li key={branch.edge.id} data-branch={branch.label} className={'flex flex-wrap items-center gap-2 rounded border p-2'+(branch.shadows?' border-amber-500':'')}>
    <span className="w-5 text-xs text-muted-foreground">{index+1}.</span>
    <span className="min-w-[140px] flex-1"><span className="block text-[11px] text-muted-foreground">{branch.otherwise?'If none of the answers above applies':branch.shadows?'Always':'If the visitor says'}</span><span className="font-medium">{branch.label}</span><span className="block text-xs text-muted-foreground">{branch.detail}</span></span>
    <label className="flex items-center gap-1 text-xs">Goes to<select aria-label={'Where “'+branch.label+'” goes'} className="rounded border bg-background p-1" value={branch.edge.to} onChange={e=>onChange(e.target.value==='+new'?pointToNewStep(graph,branch.edge.id).graph:updateConnection(graph,branch.edge.id,{to:e.target.value}))}>
     {(graph.nodes||[]).filter(item=>item.id!==nodeId).map(item=><option key={item.id} value={item.id}>{item.purpose||item.id}</option>)}<option value="+new">A new step</option></select></label>
    <Button type="button" size="sm" variant="outline" aria-label={'Check “'+branch.label+'” earlier'} disabled={index===0} onClick={()=>onChange(movePath(graph,branch.edge.id,-1))}><ArrowUp className="h-3.5 w-3.5"/></Button>
    <Button type="button" size="sm" variant="outline" aria-label={'Check “'+branch.label+'” later'} disabled={index===branches.length-1} onClick={()=>onChange(movePath(graph,branch.edge.id,1))}><ArrowDown className="h-3.5 w-3.5"/></Button>
    <Button type="button" size="sm" variant="outline" onClick={()=>onEditPath(branch.edge.id)}>Edit answer</Button>
    {onAddStep&&<Button type="button" size="sm" variant="outline" aria-label={'Add a step on the “'+branch.label+'” branch'} onClick={()=>onAddStep(branch.edge.id)}><Plus className="mr-1 h-3.5 w-3.5"/>Add a step</Button>}
    {branch.shadows&&<Button type="button" size="sm" variant="outline" onClick={()=>onChange(makeLastPath(graph,branch.edge.id))}>Make it the Otherwise branch</Button>}
    {(branch.edge.when||[]).some(c=>c.fact===CHOOSE_CONCEPT)&&<span className="w-full text-xs text-amber-700">Choose what to ask: click Edit answer and pick the detail this branch depends on.</span>}
    {branch.shadows&&<span className="w-full text-xs text-amber-700">This branch has no condition, so the branches after it are never used.</span>}
   </li>)}</ol>
   {decision&&!decision.hasOtherwise&&<p className="text-xs text-muted-foreground">No Otherwise branch: if none of these answers applies, the assistant stays on this step.</p>}
   <Button type="button" size="sm" variant="outline" onClick={()=>onChange(addBranch(graph,nodeId).graph)}><Plus className="mr-1 h-3.5 w-3.5"/>Add a branch</Button>
  </fieldset>
 </section>;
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
    <Button type="button" size="sm" variant="outline" disabled={conditions.length>=12} onClick={()=>setConditions([...conditions,{fact:branchFact((graph.nodes||[]).find(node=>node.id===edge.from)),op:'exists'}])}><Plus className="mr-1 h-3.5 w-3.5"/>Add a condition</Button>
   </div>
   {siblings.length>1&&<div className="flex flex-wrap items-center gap-2"><span>Checked {position+1} of {siblings.length} paths from this step</span>
    <Button type="button" size="sm" variant="outline" disabled={position===0} onClick={()=>onChange(movePath(graph,edge.id,-1))}><ArrowUp className="mr-1 h-3.5 w-3.5"/>Check earlier</Button>
    <Button type="button" size="sm" variant="outline" disabled={position===siblings.length-1} onClick={()=>onChange(movePath(graph,edge.id,1))}><ArrowDown className="mr-1 h-3.5 w-3.5"/>Check later</Button></div>}
   <Button type="button" size="sm" variant="outline" className="text-destructive" onClick={()=>{onChange(removeConnection(graph,edge.id));onClose();}}><Trash2 className="mr-1 h-3.5 w-3.5"/>Delete this path</Button>
  </fieldset>
 </section>;
}

// ---- Step types: the palette shown by "Add a step", and the type changer in the step editor. ----
const TYPE_ICON={question:HelpCircle,information:FileText,decision:GitBranch,appointment:CalendarClock,callback:PhoneCall,booking_link:ExternalLink,details:ClipboardList,reply:StickyNote,end:CircleStop};
// The Visio shape each type is drawn with, small, with its icon.
export function TypeGlyph({type}){
 const Icon=TYPE_ICON[type.key],stroke=type.shape==='decision'?COLOURS.stroke.decision:type.shape==='note'?COLOURS.stroke.note:type.shape==='terminator'?COLOURS.stroke.end:COLOURS.stroke.step;
 const fill=type.shape==='decision'?COLOURS.fill.decision:type.shape==='note'?COLOURS.fill.note:type.shape==='terminator'?COLOURS.fill.end:COLOURS.fill.step;
 const outline=type.shape==='decision'?<polygon points="20,1 39,14 20,27 1,14" fill={fill} stroke={stroke}/>
  :type.shape==='terminator'?<rect x="1" y="4" width="38" height="20" rx="10" fill={fill} stroke={stroke}/>
  :type.shape==='document'?<path d="M1,2 H31 L39,10 V26 H1 Z M31,2 V10 H39" fill={fill} stroke={stroke}/>
  :type.shape==='form'?<path d="M1,2 H39 V26 H1 Z M1,8 H39" fill={fill} stroke={stroke}/>
  :type.shape==='note'?<path d="M1,2 H31 L39,10 V26 H1 Z M31,2 V10 H39" fill={fill} stroke={stroke}/>
  :<rect x="1" y="2" width="38" height="24" rx="3" fill={fill} stroke={stroke}/>;
 return <svg width="40" height="28" viewBox="0 0 40 28" aria-hidden="true" className="shrink-0">{outline}{Icon&&<Icon x="13" y="7" width="14" height="14" color={stroke}/>}</svg>;
}

// The details a type needs before it is added (or before a step changes to it).
export function StepTypeFields({graph,typeKey,node=null,replies,submitLabel,onSubmit,onCancel=null}){
 const concepts=conceptOptions(graph),free=replyLinks(graph,replies).anytime;
 const [concept,setConcept]=useState(node?.follow_up_concepts?.[0]||'service.need'),[question,setQuestion]=useState(''),[text,setText]=useState(''),[reply,setReply]=useState('');
 const type=stepType(typeKey),paths=node?pathsFrom(graph,node.id).length:0;
 const chosenReply=free.find(item=>(item.proposal_id||item.question)===reply);
 return <form aria-label={type?.name} className="space-y-2" onSubmit={event=>{event.preventDefault();onSubmit({concept,question,text,reply:chosenReply});}}>
  <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{type?.name}.</span> {type?.explain}</p>
  {typeKey==='question'&&<>
   <label className="block text-xs">What the answer is recorded as<select aria-label="What the answer is recorded as" className="mt-1 w-full rounded border bg-background p-2 text-sm" value={concept} onChange={e=>setConcept(e.target.value)}>
    {[...concepts,...(concepts.some(item=>item.value===concept)?[]:[{value:concept,label:conceptLabel(concept)}])].map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
   <label className="block text-xs">What the assistant asks (optional)<input aria-label="What the assistant asks" className="mt-1 w-full rounded border p-2 text-sm" placeholder="For example: When is the wedding?" value={question} onChange={e=>setQuestion(e.target.value)}/></label>
   <p className="text-xs text-muted-foreground">If the visitor has already said it, the assistant skips this question.</p></>}
  {typeKey==='information'&&<>
   <label className="block text-xs">What the assistant explains<textarea aria-label="What the assistant explains" rows={3} className="mt-1 w-full rounded border p-2 text-sm" placeholder="For example: Appointments last about 90 minutes and you are welcome to bring two guests." value={text} onChange={e=>setText(e.target.value)}/></label>
   <p className="text-xs text-muted-foreground">{node&&(node.variants||[]).length?'Leave it empty to keep the current wording. ':''}A price or any other figure needs approved evidence: add it in the step editor under What the assistant says.</p></>}
  {typeKey==='reply'&&(free.length?<label className="block text-xs">Instant reply<select aria-label="Instant reply to link" className="mt-1 w-full rounded border bg-background p-2 text-sm" value={reply} onChange={e=>setReply(e.target.value)}>
    <option value="">Choose an instant reply</option>{free.map(item=><option key={item.proposal_id||item.question} value={item.proposal_id||item.question}>{item.question}</option>)}</select></label>
   :<p className="text-xs text-amber-700">Every active instant reply is already linked to a step. Accept more on the Instant replies page.</p>)}
  {typeKey==='reply'&&node&&(node.variants||[]).length>0&&<p className="text-xs text-muted-foreground">The instant reply’s answer is what the visitor sees, so this step’s own wording is removed.</p>}
  {typeKey==='details'&&<p className="text-xs text-muted-foreground">{DETAILS_FORM_HELP}</p>}
  {typeKey==='end'&&node&&(node.variants||[]).length>0&&<p className="text-xs text-muted-foreground">This step’s own wording is removed: the assistant closes the conversation from your approved knowledge. To end with set wording, keep it as Give information with no step after it.</p>}
  {typeKey==='end'&&paths>0&&<p className="text-xs text-amber-700">This removes the {paths} path{paths===1?'':'s'} after this step, so the conversation ends here.</p>}
  <div className="flex gap-2"><Button type="submit" size="sm">{submitLabel}</Button>{onCancel&&<Button type="button" size="sm" variant="ghost" onClick={onCancel}>Back</Button>}</div>
 </form>;
}

// "Add a step": the step types as a menu (arrow keys, Home, End, Enter, Escape; large enough to tap on an iPad).
export function StepPalette({graph,target,replies,onAdd,onClose}){
 const [active,setActive]=useState(0),[chosen,setChosen]=useState(''),[error,setError]=useState('');
 const menu=useRef(null);
 const types=target?.kind==='start'?STEP_TYPES.filter(type=>type.key!=='decision'):STEP_TYPES;
 const warning=target?.kind==='step'?followWarning(graph,target.id):'';
 useEffect(()=>{if(!chosen)menu.current?.querySelectorAll?.('[role="menuitem"]')?.[active]?.focus?.();},[active,chosen]);
 const add=(key,options={})=>{const result=onAdd(key,options);setError(result?.error||'');};
 const choose=type=>{setError('');if(['question','information','reply'].includes(type.key))setChosen(type.key);else add(type.key);};
 const onKey=event=>{
  const last=types.length-1,move={ArrowDown:active+1,ArrowRight:active+1,ArrowUp:active-1,ArrowLeft:active-1,Home:0,End:last}[event.key];
  if(move!==undefined){event.preventDefault();setActive(move<0?last:move>last?0:move);}
  else if(event.key==='Escape'){event.preventDefault();onClose();}
 };
 return <section aria-label="Choose a step type" className="space-y-2 rounded-lg border bg-background p-3 text-sm shadow-sm">
  <div className="flex items-start justify-between gap-3"><p className="font-semibold">{target?.kind==='edge'?'Add a step on this path':'Add a step'}: choose its type</p><button type="button" aria-label="Close" onClick={onClose}><X className="h-4 w-4"/></button></div>
  {warning&&<p role="alert" className="flex items-start gap-1.5 text-xs text-amber-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0"/>{warning}</p>}
  {!chosen&&<ul ref={menu} role="menu" aria-label="Step types" aria-orientation="vertical" className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3" onKeyDown={onKey}>
   {types.map((type,index)=><li key={type.key} role="none"><button type="button" role="menuitem" data-step-type={type.key} tabIndex={index===active?0:-1} onFocus={()=>setActive(index)} onClick={()=>choose(type)}
    className="flex min-h-[48px] w-full items-start gap-2 rounded border p-2 text-left hover:bg-muted focus:outline-none focus:ring-2 focus:ring-primary">
    <TypeGlyph type={type}/><span><span className="block font-medium">{type.name}</span><span className="block text-xs text-muted-foreground">{type.explain}</span></span></button></li>)}
  </ul>}
  {chosen&&<StepTypeFields graph={graph} typeKey={chosen} replies={replies} submitLabel="Add this step" onSubmit={options=>add(chosen,options)} onCancel={()=>{setChosen('');setError('');}}/>}
  {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
 </section>;
}

// In the step editor: what type this step is (read from its fields), and changing it, keeping its wording where it fits.
export function StepTypeChanger({graph,node,replies,disabled,onChange}){
 const [pending,setPending]=useState(null),[error,setError]=useState('');
 if(!node)return null;
 const current=inferStepType(node,graph),type=stepType(current),chosen=pending?.id===node.id?pending.key:current;
 const paths=pathsFrom(graph,node.id).length;
 return <section aria-label="Step type" className="space-y-2 rounded border p-3 text-sm">
  <div className="flex items-start gap-2"><TypeGlyph type={type}/><div><p className="font-medium">Step type: {type.name}</p><p className="text-xs text-muted-foreground">{type.explain}</p></div></div>
  {current==='details'&&<p className="text-xs text-muted-foreground">{DETAILS_FORM_HELP}</p>}
  {type.ends&&current!=='end'&&paths>0&&<p className="text-xs text-amber-700">This step ends the conversation, but it still has {paths} path{paths===1?'':'s'} after it. They are only used if the visitor carries on talking afterwards.</p>}
  <fieldset disabled={disabled} className="space-y-2">
   <label className="block text-xs">Change the type<select aria-label="Change the step type" className="mt-1 w-full rounded border bg-background p-2 text-sm" value={chosen} onChange={e=>{setError('');setPending(e.target.value===current?null:{id:node.id,key:e.target.value});}}>
    {STEP_TYPES.filter(item=>item.key!=='decision').map(item=><option key={item.key} value={item.key}>{item.name}</option>)}</select></label>
   {chosen!==current&&<StepTypeFields key={node.id+':'+chosen} graph={graph} typeKey={chosen} node={node} replies={replies} submitLabel="Change type" onCancel={()=>setPending(null)}
    onSubmit={options=>{const result=setStepType(graph,node.id,chosen,options);if(result.error){setError(result.error);return;}setPending(null);setError('');onChange(result.graph);}}/>}
   <p className="text-xs text-muted-foreground">To make the conversation go different ways, add a Decision: choose Add a step after this one, then Decision.</p>
  </fieldset>
  {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
 </section>;
}
