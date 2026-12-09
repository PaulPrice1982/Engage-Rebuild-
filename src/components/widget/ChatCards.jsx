// Product, listing and page cards under an assistant reply (2026-12-09). A compact row the visitor scrolls sideways, at
// most six cards. Every card was built on the server from the business's own pages, catalogue or store and stored on
// the message, so the same cards come back after a reload and appear in the Command Centre transcript.
// Add to basket goes through shopWithAgent, the same validated tools and the same basket as the shop panel.
// Widget size (9 Dec 2026): two or more cards are one row, each card 240px wide, that the visitor scrolls sideways
// (snapping to each card; the row, links and buttons all take keyboard focus with a visible ring), with descriptions
// cut to two lines, so a reply with cards stays short. A single card is unchanged, except that its photo is never
// taller than 40% of the chat (vh inside the chat frame is the chat panel's height).
import {useState} from 'react';

const httpUrl=value=>{try{const url=new URL(String(value||''));return /^https?:$/.test(url.protocol)?url.href:'';}catch{return '';}};
const httpsUrl=value=>{try{const url=new URL(String(value||''));return url.protocol==='https:'?url.href:'';}catch{return '';}};
// A product card links to the product's page (on the business's site or its store), next to Add to basket.
const LINK_LABEL={page:'Open page',listing:'View details',product:'View product'};

const FOCUS=' focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1';
function Card({card,disabled,onTool,row}){
 const variants=(card.variants||[]).filter(v=>v.purchasable!==false);
 const [variant,setVariant]=useState(variants[0]?.variant_id||'');
 const [state,setState]=useState('');const [busy,setBusy]=useState(false);
 const [imageOk,setImageOk]=useState(true);
 const image=imageOk?httpsUrl(card.image_url):'',link=httpUrl(card.url);
 const run=async(name,args,done)=>{
  if(busy||!onTool)return;setBusy(true);
  try{const result=await onTool(name,args);setState(result?.ok?done:result?.message||'That could not be done just now.');}
  finally{setBusy(false);}
 };
 const canAdd=card.type==='product'&&card.action==='add'&&variants.length>0;
 return <li className="flex w-[min(15rem,70vw)] shrink-0 snap-start flex-col overflow-hidden rounded-md border border-border bg-background text-xs" data-card-type={card.type}>
  {/* A listing photo can be on any https host the business gave it. No referrer is sent, its size is fixed so a slow or
      oversized image cannot push the card about, and a photo that fails to load is simply left out. */}
  {image&&<img src={image} alt={card.title} width={240} height={112} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={()=>setImageOk(false)} className="h-28 max-h-[40vh] w-full object-cover"/>}
  <div className="flex flex-1 flex-col gap-1 p-2.5">
   {card.upsell&&<p className="text-[11px] font-medium text-muted-foreground">You might also like</p>}
   <p className="text-sm font-medium leading-snug">{card.title}</p>
   {card.price&&<p className="font-medium">{card.price}</p>}
   {card.description&&<p className={(row?'line-clamp-2':'line-clamp-3')+' text-muted-foreground'}>{card.description}</p>}
   {card.facts?.length>0&&<dl className="flex flex-wrap gap-x-2 gap-y-0.5 text-muted-foreground">{card.facts.map(f=><div key={f.label} className="flex gap-1"><dt>{f.label}:</dt><dd>{f.value}</dd></div>)}</dl>}
   <div className="mt-auto flex flex-wrap items-center gap-2 pt-1.5">
    {canAdd&&variants.length>1&&<select aria-label={'Option for '+card.title} className="min-h-[24px] rounded-sm border border-input bg-background px-1 py-0.5" value={variant} disabled={busy||disabled||state==='Added'} onChange={event=>setVariant(event.target.value)}>
     {variants.map(v=><option key={v.variant_id} value={v.variant_id}>{v.label}{v.price?' ('+v.price+')':''}</option>)}
    </select>}
    {canAdd&&<button type="button" className={"min-h-[24px] rounded-sm bg-primary px-2.5 py-1 text-primary-foreground disabled:opacity-50"+FOCUS} disabled={busy||disabled||state==='Added'}
     aria-label={(card.upsell?'Add ':'Add to basket: ')+card.title} onClick={()=>run('basket_add',{variant_id:variant,quantity:1,...(card.upsell?{upsell:true}:{})},'Added')}>{state==='Added'?'Added':card.upsell?'Add':'Add to basket'}</button>}
    {card.upsell&&state!=='Added'&&state!=='No thanks'&&<button type="button" className={"min-h-[24px] underline disabled:opacity-50"+FOCUS} disabled={busy||disabled} onClick={()=>run('decline_offer',{},'No thanks')}>No thanks</button>}
    {link&&<a href={link} target="_blank" rel="noopener noreferrer" className={"min-h-[24px] rounded-sm border border-border px-2.5 py-1 hover:bg-muted"+FOCUS}>{LINK_LABEL[card.type]||'View'}<span className="sr-only"> {card.title} (opens in a new tab)</span></a>}
   </div>
   {state&&state!=='Added'&&state!=='No thanks'&&<p role="alert" className="text-rose-600">{state}</p>}
  </div>
 </li>;
}

export default function ChatCards({cards,disabled=false,onTool}){
 const list=(Array.isArray(cards)?cards:[]).filter(c=>c&&c.title).slice(0,6);
 if(!list.length)return null;
 const row=list.length>1;
 return <ul aria-label={list.length===1?'1 suggestion':list.length+' suggestions, scroll sideways for more'} tabIndex={0} data-chat-cards="" data-layout={row?'row':'single'}
  className="kb-scroll mt-2 flex snap-x snap-mandatory scroll-px-1 gap-2 overflow-x-auto overscroll-x-contain px-1 pb-1.5 pt-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
  {list.map((card,index)=><Card key={card.type+':'+(card.id||index)} card={card} disabled={disabled} onTool={onTool} row={row}/>)}
 </ul>;
}
