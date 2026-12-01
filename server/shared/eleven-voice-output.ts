export function elevenReviewText(reply:any){
 const form=reply.bd?.voiceForm;if(form?.phase!=='review'||!form.timeLabel)return '';
 const fields=form.fields||[],value=key=>String(fields.find(field=>field.key===key)?.value||'');
 const details=[value('name'),value('email'),value('phone').split('').join(' ')].filter(Boolean);
 const used=new Set(details.map(text=>text.toLowerCase())),extra=[];
 for(const field of fields){const text=String(field.value??'');if(['name','email','phone','preferred'].includes(field.key)||!text||used.has(text.toLowerCase()))continue;used.add(text.toLowerCase());extra.push((field.key==='details'?'About':field.label)+': '+text);}
 return 'Please check these details: '+details.join(', ')+'. '+(extra.length?extra.join('. ')+'. ':'')+'The available '+(form.kind==='appointment'?'appointment':'callback')+' time is '+form.timeLabel+'. Shall I confirm using these details?';
}

// Only application commentary is voiced. Never turn arbitrary provider events
// or caller-supplied browser text into privileged speech-generation requests.
export function createApplicationVoiceOutput({speak,onAudio,onError}){
 let generation=0,seq=0,closed=false,expected=0,parts=[],followUp='',replacement='',queue=Promise.resolve(),abort:any=null,characters=0;
 const enqueue=(text:string)=>{if(!text.trim()||closed)return;const revision=generation;queue=queue.then(async()=>{if(closed||revision!==generation)return;characters+=text.length;if(characters>32000){onError('This voice session reached its speech limit. Start voice again to continue.');return;}abort=new AbortController();try{const audio=await speak(text,abort.signal);if(!closed&&revision===generation)onAudio({...audio,text,generation,seq:++seq});}catch(error){if(!closed&&revision===generation&&error.name!=='AbortError')onError('The assistant could not speak this reply. Your conversation is saved; retry voice or use text.');}finally{abort=null;}});};
 return {
  handle(event){if(closed)return;let data;try{data=JSON.parse(event.content);}catch{return;}
   if(event.type==='session.thinking.append'&&Number.isInteger(data.answerParts)){expected=data.answerParts;parts=[];followUp=typeof data.followUp==='string'?data.followUp.trim():'';}
   if(event.type!=='session.commentary.append')return;
   if(typeof data.opening==='string')enqueue(data.opening);
   else if(typeof data.approvedAnswer==='string'){parts.push(data.approvedAnswer);if(expected&&parts.length===expected){const answer=parts.join('').trim();
     const distinctFollowUp=followUp&&!answer.toLowerCase().endsWith(followUp.toLowerCase())?followUp:'';
     enqueue(replacement||[answer,distinctFollowUp].filter(Boolean).join(' '));
     parts=[];expected=0;followUp='';replacement='';}}
  },
  reply(reply){replacement=elevenReviewText(reply);},
  interrupt(){generation++;abort?.abort();parts=[];expected=0;followUp='';replacement='';},
  close(){closed=true;generation++;abort?.abort();},
  get generation(){return generation;},drain:()=>queue,
 };
}
export const createElevenVoiceOutput=createApplicationVoiceOutput;
