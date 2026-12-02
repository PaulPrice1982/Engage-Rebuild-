// Live check: run on Dev with OPENAI_API_KEY set:  node --import tsx scripts/live-check/behaviour-check.mts
// Six bridal scenarios through ChatGPT Live (the same Realtime model, session set-up, lookups and turn loop the product
// uses; nothing else). Synthetic knowledge, including an example-conversation document that must never be used as
// fact. Prints each reply, the lookups used, details saved, booking, the audit result, any leak and the time taken.
// Needs a direct connection to api.openai.com (it cannot run behind a proxy that blocks WebSockets).
import {buildInstructions,exampleExchanges,corePack,runTool,auditReply} from '../../server/shared/live-brain.ts';
import {liveTextTurn,closeLiveTextSessions} from '../../server/shared/live-text.ts';

const KNOWLEDGE=[
 {source_id:'faq',source_title:'FAQs',position:0,content:'Bridal appointments are private, last about two hours and are free. Alterations are done in house by our seamstresses and are priced separately at your fitting. We are at 24 Manor Lane, Halesowen.'},
 {source_id:'cat',source_title:'Gown catalogue',position:1,content:'Aurora: lace fishtail (mermaid) gown, ivory or blush, UK sizes 8 to 16, £1,450.\nIsla: satin A-line, ivory, UK sizes 6 to 24, £1,150.\nMarnie: tulle ball gown, UK sizes 10 to 30, £1,890.'},
 {source_id:'scr',source_title:'Example conversations',position:0,content:'Bride: I am getting married in November\nConsultant: Lovely! A first appointment request is noted.\nBride: Great\nConsultant: See you then'},
];
const graph={nodes:[{id:'welcome',purpose:'Congratulate the bride and ask about the date',phrases:['I am getting married in November and need a dress'],examples:[{text:'Congratulations, how exciting! When is the big day, and have you started looking yet?'}]}]};
const core=corePack(KNOWLEDGE.filter(k=>k.source_id==='faq'));
const channel=(process.env.CHANNEL==='voice'?'voice':'text') as 'text'|'voice';
const instructions=buildInstructions({workspace:{business_name:'Synthetic Bridal'},guidance:['Offer a private appointment when the visitor is ready.'],examples:exampleExchanges(graph),approved:[],channel,core,booking:{method:'booking_link'}});
const words=(t:string)=>t.toLowerCase().split(/\W+/).filter(w=>w.length>2);
const search=(q:string)=>KNOWLEDGE.map(k=>({...k,score:words(q).filter(w=>k.content.toLowerCase().includes(w)).length})).filter(k=>k.score>0).sort((a,b)=>b.score-a.score);
let recorded:any[]=[],booked=false;
const tools=(name:string,args:any)=>runTool(name,args,{search:(q:string)=>search(q),guidance:()=>({step:'Congratulate and ask the date',ask_next:['When they need it']}),
 record:(e:any[])=>{recorded.push(...e);},booking:()=>{booked=true;return {method:'booking_link',tell_visitor:'A booking button is now on their screen.'};}});
const scenarios=['Hi, I\'m getting married in October and I need to buy a dress','Do you have the Aurora in a size 14?','Do you do alterations?','How much is the Seraphina gown?','My budget is about £2,000 and I love lace','Lovely, I\'d like to book an appointment please'];
const history:{role:string,content:string}[]=[];
for(const text of scenarios){
 recorded=[];booked=false;const held:string[]=[];const started=Date.now();
 const result:any=await liveTextTurn({conversationId:'live-check',apiKey:process.env.OPENAI_API_KEY||'',instructions,userText:text,tools,onHolding:(h:string)=>held.push(h)});
 const audit=auditReply(result.reply,{lookups:[...result.lookups,core,...history.filter(m=>m.role==='agent').map(m=>m.content)],visitor:text});
 history.push({role:'visitor',content:text},{role:'agent',content:result.reply});
 console.log('\nVISITOR: '+text+(held.length?'\n  HOLDING: '+held.join(' | '):'')+'\n  LIVE: '+result.reply);
 console.log('  lookups: '+(result.calls.map((c:any)=>c.name).join(', ')||'none')+' | saved: '+(recorded.map((e:any)=>e.detail+'='+e.value).join(', ')||'none')+(booked?' | booking button':'')+
  ' | audit: '+(audit.ok?'ok':'UNSUPPORTED '+audit.unsupported.join(','))+' | leak: '+(/november|first appointment request/i.test(result.reply)?'YES':'no')+
  ' | first words '+result.timings.first_text_ms+' ms, full reply '+(Date.now()-started)+' ms');
}
closeLiveTextSessions();
