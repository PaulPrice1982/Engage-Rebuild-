// Release gate for retailer go-live: the "Live checks passed" record. Detent staff run scripts/commerce-live-check.mjs
// against a Shopify development store and a Stripe test-mode account and, after a passing run and the manual steps,
// record the date and the store or account in deploy/commerce-live-checks.json (no keys, no secrets). The staff
// console's Shop and payments switch shows this record for each connector, warns when a connector has not passed,
// and records what it showed in the staff audit whenever Shop and payments is switched on. It does not block the
// switch: the switch has always been a staff decision, and the warning and audit entry make that decision visible.
import {readFileSync} from 'node:fs';
import {validShopDomain,SHOPIFY_API_VERSION} from './connectors/shopify.ts';
import {STRIPE_API_VERSION} from './connectors/stripe.ts';

export const LIVE_CHECKS_FILE=new URL('../../../deploy/commerce-live-checks.json',import.meta.url);
export const LIVE_CHECK_CONNECTORS=[{key:'shopify',label:'Shopify'},{key:'stripe',label:'Stripe'}] as const;
type ConnectorKey=typeof LIVE_CHECK_CONNECTORS[number]['key'];
// A record must never hold a key or secret. One that looks as if it does is treated as not passed.
const SECRET_SHAPED=/\b(?:sk|rk|pk)_(?:test|live)_|\bwhsec_|\bshp(?:at|ss|ca|pa)_/;

export function readLiveChecks(path:string|URL=process.env.COMMERCE_LIVE_CHECKS_FILE||LIVE_CHECKS_FILE){
 try{return JSON.parse(readFileSync(path,'utf8'));}catch{return null;}
}

export type LiveCheckStatus={connector:ConnectorKey;label:string;passed:boolean;date:string;store:string;account:string;run_id:string;recorded_by:string;problem:string;in_use:boolean};

// A real calendar date (2026-02-30 is not one) that is not after today (UTC).
function recordDate(value:unknown,now:number):string{
 const text=String(value||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return '';
 const ms=Date.parse(text+'T00:00:00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==text)return '';
 return text<=new Date(now).toISOString().slice(0,10)?text:'';
}

export function liveCheckStatus(file:any,connector:ConnectorKey,now:number=Date.now()):Omit<LiveCheckStatus,'in_use'>{
 const label=LIVE_CHECK_CONNECTORS.find(c=>c.key===connector)!.label;
 const r=file?.connectors?.[connector];
 const out={connector,label,passed:false,date:'',store:'',account:'',run_id:'',recorded_by:'',problem:''};
 if(!r||typeof r!=='object')return {...out,problem:file?'No live check has been recorded.':'The live checks record could not be read.'};
 if(SECRET_SHAPED.test(JSON.stringify(r)))return {...out,problem:'The record holds something shaped like a key. Remove it; the record is ignored until then.'};
 const date=recordDate(r.date,now);
 const filled={...out,date,store:String(r.store||''),account:String(r.account||''),run_id:String(r.run_id||'').trim(),recorded_by:String(r.recorded_by||'').trim()};
 if(r.passed!==true)return {...filled,problem:'The live checks have not passed.'};
 if(!date)return {...filled,problem:'The record has no valid date (a real calendar date, YYYY-MM-DD, not after today).'};
 if(!filled.run_id)return {...filled,problem:'The record does not give the run id of the passing run.'};
 if(connector==='shopify'&&!validShopDomain(filled.store))return {...filled,problem:'The record does not name the .myshopify.com store the checks ran on.'};
 if(connector==='shopify'&&r.development_store!==true)return {...filled,problem:'The record does not show the checks ran on a Shopify development store (development_store: true).'};
 if(connector==='stripe'&&!filled.account)return {...filled,problem:'The record does not name the Stripe account the checks ran on.'};
 if(connector==='stripe'&&r.mode!=='test')return {...filled,problem:'The record does not show the checks ran in Stripe test mode (mode: "test").'};
 const version=connector==='shopify'?SHOPIFY_API_VERSION:STRIPE_API_VERSION;
 if(r.api_version!==version)return {...filled,problem:'The record was made against API version '+(String(r.api_version||'')||'(none)')+', but Engage now uses '+version+'. Run the live checks again.'};
 if(!filled.recorded_by)return {...filled,problem:'The record does not say who recorded it.'};
 return {...filled,passed:true};
}

// Which live connectors this workspace has chosen in Shop and payments.
export function connectorsInUse(settings:any):ConnectorKey[]{
 const out:ConnectorKey[]=[];
 if(settings?.store_provider==='shopify')out.push('shopify');
 if(String(settings?.payment_mode||'').startsWith('stripe_'))out.push('stripe');
 return out;
}

const summary=(s:Omit<LiveCheckStatus,'in_use'>)=>s.passed?s.label+' live checks passed on '+s.date+' ('+(s.connector==='shopify'?s.store:s.account)+')':s.label+' live checks not passed';
export function liveCheckView(settings:any,file:any=readLiveChecks()){
 const inUse=connectorsInUse(settings);
 const connectors:LiveCheckStatus[]=LIVE_CHECK_CONNECTORS.map(c=>({...liveCheckStatus(file,c.key),in_use:inUse.includes(c.key)}));
 const notPassed=connectors.filter(c=>!c.passed&&(inUse.length?c.in_use:true));
 let warning='';
 if(notPassed.length&&inUse.length)warning='Live checks have not passed for '+notPassed.map(c=>c.label).join(' and ')+', which this customer has chosen. Switching Shop and payments on is allowed, but do not let them switch purchases on for real orders until the checks pass (docs/COMMERCE.md, Running the live checks).';
 else if(notPassed.length)warning='Live checks have not passed for '+notPassed.map(c=>c.label).join(' and ')+'. This customer has not chosen Shopify or Stripe yet; check here again before they switch purchases on.';
 return {connectors,in_use:inUse,warning,summary:connectors.map(summary).join('; ')+'.'};
}
