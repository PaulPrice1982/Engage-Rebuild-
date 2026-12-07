// v0.7 day-one gating: shown instead of a section the customer does not have (server/shared/entitlements.ts). Customers
// reach it only by opening the address directly, because the menu hides the section. Detent staff see where to switch
// the feature on.
const LABELS={commerce_v1:'Shop and payments',proactive_v1:'Proactive messages',live_handover_v1:'Live conversations',detent_actions_v1:'Detent Actions'};
export default function NotInPlan({feature,adminMode=false}){
 const label=LABELS[feature]||'This feature';
 return <section role="status" aria-label="Not part of your plan" className="ep-card max-w-2xl">
  <h2 className="text-xl font-semibold">{adminMode?label+' is not switched on for this customer':label+' is not part of your plan'}</h2>
  <p className="mt-3 text-sm text-muted-foreground">{adminMode
   ?'Customers do not see this page or its menu item. To switch it on, open AI & voice in the Staff group and tick it under Staff controls. The change is recorded in the staff audit log.'
   :'Contact your Detent account manager if you would like it added.'}</p>
 </section>;
}
