// Plain-English names for the details a business asks about (shared by the ChatGPT Live engine; the console has the
// same list in src/lib/conversationFlow.js).
export const CONCEPT_LABELS:Record<string,string>={
 'service.need':'What they are looking for','service.product':'Product or service','service.intended_use':'What it is for',
 'purchase.stage':'How ready they are to buy','purchase.timeframe':'When they need it','purchase.budget':'Budget',
 'contact.name':'Name','contact.email':'Email address','contact.phone':'Phone number','contact.company':'Business name',
 'booking.preferred_time':'Preferred appointment time','booking.meeting_format':'Type of appointment','handoff.notes':'Anything else for the team',
};
export function conceptLabel(concept:any){
 const key=String(concept||'');
 if(CONCEPT_LABELS[key])return CONCEPT_LABELS[key];
 const tail=key.split('.').slice(1).join(' ').replace(/_/g,' ').trim();
 return tail?tail[0].toUpperCase()+tail.slice(1):key;
}
