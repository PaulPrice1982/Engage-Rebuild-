export const startsWithText=(full:string,prefix:string)=>{const a=String(full||'').replace(/\s+/g,' ').trim(),b=String(prefix||'').replace(/\s+/g,' ').trim();return !!b&&a.startsWith(b);};
export const reviewVersion=(reply:any)=>{const form=reply?.bd?.voiceForm;return form&&['review','confirm'].includes(form.phase)&&Number.isInteger(form.version)?form.version:undefined;};
export function elevenReviewText(reply:any){
 const form=reply.bd?.voiceForm;if(form?.phase!=='review'||!form.timeLabel)return '';
 const fields=form.fields||[],value=key=>String(fields.find(field=>field.key===key)?.value||'');
 const details=[value('name'),value('email'),value('phone').split('').join(' ')].filter(Boolean);
 const used=new Set(details.map(text=>text.toLowerCase())),extra=[];
 for(const field of fields){const text=String(field.value??'');if(['name','email','phone','preferred'].includes(field.key)||!text||used.has(text.toLowerCase()))continue;used.add(text.toLowerCase());extra.push((field.key==='details'?'About':field.label)+': '+text);}
 return 'Please check these details: '+details.join(', ')+'. '+(extra.length?extra.join('. ')+'. ':'')+'The available '+(form.kind==='appointment'?'appointment':'callback')+' time is '+form.timeLabel+'. Shall I confirm using these details?';
}

import {speechSegments} from './speech-segments.ts';

// Only application commentary is voiced. Never turn arbitrary provider events
// or caller-supplied browser text into privileged speech-generation requests.
// CH05: an approved answer is spoken in complete segments. Each segment is synthesised in turn and released
// as soon as it is ready, so playback starts after the first segment instead of the whole answer. Every
// clip carries its response, segment number and whether it contains the follow-up question, so the
// browser can report what was actually heard. An interruption invalidates all queued and in-flight work.
export function createApplicationVoiceOutput({speak,onAudio,onError}){
 let lastAnswer=0,confirmation:any=undefined,released='',spokenProgress=new Set<string>(),generation=0,seq=0,responses=0,closed=false,expected=0,parts=[],followUp='',questionKey='',replacement='',queue=Promise.resolve(),abort:any=null,characters=0;
 const enqueue=(text:string,meta:any={})=>{
  if(!text.trim()||closed)return;
  const revision=generation,response=++responses,segments=speechSegments(text);
  if(!meta.progress)lastAnswer=response;
  segments.forEach((segment,index)=>{queue=queue.then(async()=>{
   // CH07: a progress update whose answer is already queued is no longer true, so it is not spoken.
   if(closed||revision!==generation||(meta.progress&&lastAnswer>response))return;
   characters+=segment.length;if(characters>32000){if(index===0||characters-segment.length<=32000)onError('This voice session reached its speech limit. Start voice again to continue.');return;}
   abort=new AbortController();
   try{
    const audio=await speak(segment,abort.signal);
    if(!closed&&revision===generation){
     const asks=!!meta.followUp&&index===segments.length-1&&segment.replace(/\s+/g,' ').trim().endsWith(meta.followUp.replace(/\s+/g,' ').trim());
     onAudio({...audio,text:segment,generation,seq:++seq,response,segment:index,segments:segments.length,...(Number.isInteger(meta.confirmation)?{confirmation:meta.confirmation}:{}),...(asks?{question:meta.questionKey||'follow_up'}:{}),...(meta.progress?{progress:meta.progress}:{})});
    }
   }catch(error){if(!closed&&revision===generation&&error.name!=='AbortError')onError('The assistant could not speak this reply. Your conversation is saved; retry voice or use text.');}
   finally{abort=null;}
  });});
 };
 return {
  handle(event){if(closed)return;let data;try{data=JSON.parse(event.content);}catch{return;}
   if(event.type==='session.thinking.append'&&Number.isInteger(data.answerParts)){expected=data.answerParts;parts=[];followUp=typeof data.followUp==='string'?data.followUp.trim():'';}
   if(event.type!=='session.commentary.append')return;
   if(typeof data.opening==='string')enqueue(data.opening);
   else if(data.progress&&typeof data.progress==='object'&&typeof data.progress.text==='string'&&data.progress.operation_id){const id=String(data.progress.operation_id);if(!spokenProgress.has(id)){spokenProgress.add(id);if(spokenProgress.size>200)spokenProgress.delete(spokenProgress.values().next().value);enqueue(data.progress.text,{progress:id});}}
   else if(typeof data.approvedAnswer==='string'){parts.push(data.approvedAnswer);if(expected&&parts.length===expected){const answer=parts.join('').trim();
     const distinctFollowUp=followUp&&!answer.toLowerCase().endsWith(followUp.toLowerCase())?followUp:'';
     const spokenFollowUp=distinctFollowUp||(followUp&&answer.toLowerCase().endsWith(followUp.toLowerCase())?followUp:'');
     let full=replacement||[answer,distinctFollowUp].filter(Boolean).join(' ');const meta=replacement?{confirmation}:{followUp:spokenFollowUp,questionKey,confirmation};
     // Recommendation 2: an answer already released early is not spoken twice; only what follows it is. If the final
     // reply is different, the early audio is stopped and the final reply is spoken instead.
     if(released){const prior=released;released='';if(startsWithText(full,prior))full=full.replace(/\s+/g,' ').trim().slice(prior.replace(/\s+/g,' ').trim().length).trim();else{generation++;abort?.abort();}}
     if(full)enqueue(full,meta);
     parts=[];expected=0;followUp='';replacement='';questionKey='';}}
  },
  // P2-04: a booking read-back is tagged with the form version it describes, so the form can tell whether it was heard.
 reply(reply){replacement=elevenReviewText(reply);questionKey=String(reply?.bd?.question?.key||'');confirmation=reviewVersion(reply);},
 // P2-01: the native voice coordinator hands a whole reply to this adapter when the reply must be exact.
 // Recommendation 2: speak a checked answer as soon as it is final, before the rest of the turn completes.
 // Speed step 2: append queues a further checked sentence after those already released, and the final reply's
 // remainder is worked out from all of them, so nothing is spoken twice.
 release(text,{append=false}:{append?:boolean}={}){const value=String(text||'').trim();if(!value||closed)return;released=append&&released?released+' '+value:value;lastAnswer=0;enqueue(value,{});},
 speakText(text,{followUp='',questionKey:key='',confirmation:version=undefined}={}){enqueue(String(text||''),{followUp,questionKey:key,confirmation:version});},
  interrupt(){generation++;abort?.abort();parts=[];expected=0;followUp='';replacement='';questionKey='';confirmation=undefined;released='';},
  close(){closed=true;generation++;abort?.abort();},
  get generation(){return generation;},drain:()=>queue,
  // Recommendation 1: whether a whole reply is already recorded in this voice, and the session's cache counts.
  cached:(text:string)=>typeof speak?.has==='function'&&!!speak.has(String(text||'')),
  get cacheStats(){return speak?.stats?{hits:speak.stats.hits,misses:speak.stats.misses}:undefined;},
 };
}
export const createElevenVoiceOutput=createApplicationVoiceOutput;
