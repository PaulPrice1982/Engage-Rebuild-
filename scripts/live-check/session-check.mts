// Live check (run on Dev with OPENAI_API_KEY set): node --import tsx scripts/live-check/session-check.mts
// Test-only: asks OpenAI to validate the exact Live session configurations (no conversation, no audio).
import {buildInstructions,exampleExchanges,corePack,TOOLS,liveModel} from '../../server/shared/live-brain.ts';
import {liveVoiceSession} from '../../server/runtime/live-brain-voice.ts';
const graph={nodes:[{id:'w',purpose:'Congratulate and ask the date',phrases:['I am getting married next year and need a dress'],examples:[{text:'Congratulations! When is the big day?'}]}]};
const core=corePack([{source_id:'f',source_title:'FAQs',position:0,content:'Appointments are private, last about two hours and are free. We are at 24 Manor Lane, Halesowen.'}]);
const instructions=buildInstructions({workspace:{business_name:'Synthetic Bridal'},guidance:['Always offer a private appointment.'],examples:exampleExchanges(graph),approved:[],channel:'voice',core});
const sessions={voice_ipad:liveVoiceSession({instructions,voice:'marin',deviceClassName:'speakerphone'}),voice_headset:liveVoiceSession({instructions,voice:'marin',deviceClassName:'wired_headset'}),
 text:{type:'realtime',model:liveModel(),instructions:buildInstructions({workspace:{business_name:'Synthetic Bridal'},channel:'text',core}),tools:TOOLS,tool_choice:'auto',output_modalities:['text']}};
for(const [name,session] of Object.entries(sessions)){
 const t=Date.now();
 const res=await fetch('https://api.openai.com/v1/realtime/client_secrets',{method:'POST',headers:{Authorization:'Bearer '+(process.env.OPENAI_API_KEY||'proxy-injected'),'Content-Type':'application/json'},body:JSON.stringify({session})});
 const body:any=await res.json().catch(()=>({}));
 console.log(name,res.status,Date.now()-t,'ms',res.ok?'accepted: model '+body.session?.model+', tools '+(body.session?.tools||[]).length+', voice '+(body.session?.audio?.output?.voice||'-')+', turn '+(body.session?.audio?.input?.turn_detection?.type||'-'):JSON.stringify(body.error||body).slice(0,400));
}
