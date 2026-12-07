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
