import {RATING_CLASSES,healthLabel,onboardingLabel} from '@/lib/customerCare';
// v0.7 staff2: the Customers list columns for health, onboarding progress and open support. The figures come from
// the background schedule (health once a day, onboarding as staff change it), never calculated on this page.
export default function CareColumns({care}){
 if(!care)return <div className="flex min-w-44 flex-col gap-1 text-xs text-muted-foreground" data-care-columns="empty"><span>Health not scored yet</span></div>;
 const health=care.health,rating=health?.rating||'unknown',ob=care.onboarding;
 const obLate=ob&&(ob.overdue>0||ob.target_overdue);
 return <div className="flex min-w-44 flex-col items-start gap-1 text-xs" data-care-columns="">
  <span className={'rounded-full border px-2 py-0.5 font-medium '+RATING_CLASSES[rating]} title={(health?.reasons||[]).join('\n')} data-health={rating}>{healthLabel(health)}</span>
  {health?.at_risk_suggested&&<span className="text-red-800">Suggested: mark as At risk</span>}
  {ob&&<span className={obLate?'font-medium text-red-800':'text-muted-foreground'} data-onboarding-overdue={obLate?'true':'false'}>{onboardingLabel(ob)}{ob.target_overdue?' · go-live date passed':''}</span>}
  {care.booking?.reconnect_needed&&<span className="font-medium text-red-800" data-booking-reconnect="true">Diary needs reconnecting</span>}
  {care.support?.open>0&&<span className={care.support.breached?'font-medium text-red-800':'text-muted-foreground'}>{care.support.open} open support{care.support.breached?' · '+care.support.breached+' past SLA':''}</span>}
 </div>;
}
