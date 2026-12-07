// v0.7 day-one gating: per-customer feature entitlements, controlled only by Detent staff.
//
// Four features are OFF for every customer unless Detent staff switch them on for that customer in the staff console
// (Command Centre, the customer, AI & voice, Staff controls). That screen saves through manageStaffControls, which
// writes the staff audit log (customer.staff_controls_saved, with before and after). Nothing a customer can call writes
// Workspace.capabilities, so a customer can never switch one of these on.
//
// When a feature is off for a customer:
//  - its menu item is hidden in the customer portal and the staff view of the workspace (src/lib/workspaceNavigation.js);
//    opening its address directly shows a plain "not part of your plan" page;
//  - its API refuses with 403 {notEntitled:<key>};
//  - the website widget never receives it (proactive messages, live handover, shop panel);
//  - ChatGPT Live (typed and voice) never receives its tools (Detent Actions);
//  - its help articles are hidden from the customer's Ask Detent;
//  - background work skips the customer.
//
// Commerce keeps its existing double lock: the environment must list commerce_v1 in ENGAGE_CAPABILITIES as well. The
// other three need only the staff switch for the customer, so turning one on in the staff console is enough.
// This module imports only capabilities.ts so every endpoint can call it cheaply.
import {tenantCapability,workspaceHasCapability} from './capabilities.ts';

export const ENTITLED_FEATURES=['commerce_v1','proactive_v1','live_handover_v1','detent_actions_v1'] as const;
export type EntitledFeature=typeof ENTITLED_FEATURES[number];

export const ENTITLEMENT_INFO:Record<EntitledFeature,{label:string,section:string,helpPrefixes:string[]}>={
 commerce_v1:{label:'Shop and payments',section:'shop',helpPrefixes:['shop-']},
 proactive_v1:{label:'Proactive messages',section:'proactive',helpPrefixes:['proactive-']},
 live_handover_v1:{label:'Live conversations',section:'live',helpPrefixes:['live-handover']},
 detent_actions_v1:{label:'Detent Actions',section:'actions',helpPrefixes:['detent-actions']},
};

// True only when Detent staff have switched the feature on for this customer (and, for commerce, the environment
// allows it). Never default-on: an empty or missing capabilities list means every one of these is off.
export function featureEntitled(workspace:any,key:EntitledFeature|string,env:any=process.env){
 if(!(ENTITLED_FEATURES as readonly string[]).includes(key))return false;
 if(key==='commerce_v1')return tenantCapability(workspace,'commerce_v1',env);
 return workspaceHasCapability(workspace,key);
}

// The features this customer has, for the portal menu and pages.
export function workspaceEntitlements(workspace:any,env:any=process.env){
 return ENTITLED_FEATURES.filter(key=>featureEntitled(workspace,key,env));
}

export const NOT_ENTITLED_SUFFIX=' is not part of your plan. Contact your Detent account manager if you would like it added.';
export const notEntitledMessage=(key:EntitledFeature)=>ENTITLEMENT_INFO[key].label+NOT_ENTITLED_SUFFIX;
export const notEntitledBody=(key:EntitledFeature)=>({error:notEntitledMessage(key),notEntitled:key,featureOff:true});
export const notEntitledResponse=(key:EntitledFeature)=>Response.json(notEntitledBody(key),{status:403});

// Help articles about a feature the customer does not have. Detent staff see every article.
export function hiddenHelpKey(workspace:any,key:string,env:any=process.env){
 return ENTITLED_FEATURES.some(feature=>ENTITLEMENT_INFO[feature].helpPrefixes.some(prefix=>key.startsWith(prefix))&&!featureEntitled(workspace,feature,env));
}

// RC2 audit: guides that are not about a gated feature can still name one in passing (navigation, embed, visitor memory,
// conversations, charges). For a customer, every sentence that names a feature they do not have is left out, and the
// Detent staff guides (they describe the switches) are not shown at all. Detent staff see every guide unchanged.
const HELP_TERMS:Record<EntitledFeature,RegExp>={
 proactive_v1:/proactive message/i,
 live_handover_v1:/live conversations|live handover|live chat|takes? over a chat/i,
 detent_actions_v1:/detent actions?\b/i,
 commerce_v1:/shop and payments|basket|secure payment page|buy through the assistant/i,
};
// The Bridal Dev demo comparison is a Detent-only demo guide (it describes a provider choice customers do not have).
export const STAFF_ONLY_GUIDES=['bridal-realtime-voice-comparison'];
export const staffOnlyGuide=(article:{key?:string,category?:string,body?:string})=>STAFF_ONLY_GUIDES.includes(String(article?.key||''))||article?.category==='Detent staff'||/^Detent staff only\b/.test(String(article?.body||''));
export function planHelpBody(workspace:any,body:string,env:any=process.env){
 const off=ENTITLED_FEATURES.filter(key=>!featureEntitled(workspace,key,env)).map(key=>HELP_TERMS[key]);
 if(!off.length)return body;
 return String(body||'').split('\n').map(line=>line.split(/(?<=[.!?])\s+(?=[A-Z"(\d])/).filter(sentence=>!off.some(term=>term.test(sentence))).join(' ')).filter(line=>line.trim()).join('\n');
}
