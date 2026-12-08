// v0.7 QA: the line saved in the conversation when a visitor sends a booking, callback or request form. It is kept as
// the evidence for the details the form recorded, and the team reads it in the handover email and in Conversations, so
// it is plain English: never an internal phrase or raw data. Older conversations hold the earlier wording
// ("Reviewed callback details ..." or "Reviewed callback request: {...}"), which isFormEvidence also recognises.
// callback-service.ts writes the same wording inline (its tests replace every module it imports).
export type FormKind='appointment'|'callback'|'appointment request'|'callback request';
export function formSentLine(kind:FormKind,{preferredTime=''}:{preferredTime?:string}={}){
 const when=String(preferredTime||'').trim().slice(0,150);
 return 'Sent the '+kind+' form with their name, email address and phone number'+(when?', preferred time: '+when:'')+', and agreed to share them and this conversation with the team.';
}
const FORM_LINE=/^(?:Reviewed callback (?:details|request)\b|Sent the (?:appointment|callback)(?: request)? form with their)/;
export const isFormEvidence=(message:any)=>message?.role==='visitor'&&(!!message.callback_request_id||FORM_LINE.test(String(message.content||'')));
// What the team sees for a form line saved before this wording: the raw data is never shown.
export function formEvidenceText(message:any){
 const text=String(message?.content||'');
 if(/^Sent the /.test(text))return text;
 return /^Reviewed callback request:/.test(text)?'Sent the request form with their contact details.':'Sent the form with their contact details and agreed to share them with the team.';
}
