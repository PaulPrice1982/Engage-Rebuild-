// v0.7 staff console (staff2 stream): shared display rules for customer health, onboarding progress, support SLAs and
// the operations view. Pure functions, so the Customers list, the customer pages and the tests agree.
import {formatDate,formatDateTime} from './format.js';
export const RATING_LABELS={red:'At risk',amber:'Watch',green:'Healthy',unknown:'Not scored'};
export const RATING_CLASSES={red:'bg-red-50 text-red-800 border-red-200',amber:'bg-amber-50 text-amber-900 border-amber-200',green:'bg-emerald-50 text-emerald-800 border-emerald-200',unknown:'bg-muted text-muted-foreground border-border'};
export const STAFF_TIME={time_format:'24'};
export const when=value=>formatDateTime(value,STAFF_TIME);
export const day=value=>formatDate(value);
export function healthLabel(health){
 if(!health||health.score===null||health.score===undefined)return 'Not scored';
 return RATING_LABELS[health.rating]+' · '+health.score;
}
// Rank for sorting: worst first. Unscored customers go last.
const RANK={red:0,amber:1,green:2,unknown:3};
export function sortCustomers(workspaces,care,key){
 const byId=new Map((care||[]).map(row=>[row.workspace_id,row]));
 const list=[...workspaces];
 if(key==='health')return list.sort((a,b)=>{const x=byId.get(a.id)?.health,y=byId.get(b.id)?.health;return (RANK[x?.rating||'unknown']-RANK[y?.rating||'unknown'])||((x?.score??101)-(y?.score??101));});
 if(key==='onboarding')return list.sort((a,b)=>(byId.get(a.id)?.onboarding?.percent??101)-(byId.get(b.id)?.onboarding?.percent??101));
 return list;
}
// "At risk": red health, or an open "At risk" suggestion.
export const atRisk=row=>row?.health?.rating==='red'||row?.health?.at_risk_suggested===true;
export function onboardingLabel(onboarding){
 if(!onboarding)return '';
 if(onboarding.live&&onboarding.done===onboarding.total)return 'Live'+(onboarding.days_to_go_live!==null&&onboarding.days_to_go_live!==undefined?' in '+onboarding.days_to_go_live+' days':'');
 return 'Onboarding '+onboarding.done+'/'+onboarding.total+(onboarding.overdue?' · '+onboarding.overdue+' overdue':'')+(onboarding.blocked?' · '+onboarding.blocked+' blocked':'');
}
export const hours=value=>{if(value===null||value===undefined)return 'No data';const n=Number(value);return n<1?Math.round(n*60)+' min':(Math.round(n*10)/10)+' h';};
// One line for a deadline: when it is due, or that it was met or missed.
export function slaLine(leg,label){
 if(!leg)return '';
 if(leg.done_at)return label+(leg.met?' on time':' late')+': '+hours(leg.hours_used)+' of '+hours(leg.target_hours);
 if(leg.breached)return label+' overdue since '+when(leg.due_at);
 return label+' due by '+when(leg.due_at)+' ('+hours(leg.remaining_hours)+' left)';
}
export const breached=request=>!!request?.sla&&request.status!=='closed'&&((!request.first_response_at&&request.sla.first_response.breached)||request.sla.resolution.breached);
export const STATUS_LABELS={open:'Waiting for Detent',answered:'Answered',closed:'Closed'};
export const percent=value=>value===null||value===undefined?'No data':value+'%';
