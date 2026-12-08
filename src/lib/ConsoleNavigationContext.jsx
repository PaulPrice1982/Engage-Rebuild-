import {createContext,useContext,useEffect} from 'react';
import {workspaceEntitlements} from './workspaceNavigation';
export const ConsoleNavigationContext=createContext(null);
export function useWorkspaceSidebar(workspace,adminMode){
 const navigation=useContext(ConsoleNavigationContext);
 const register=navigation?.register;
 // v0.7 day-one gating: the sidebar hides sections that are not part of this customer's plan.
 const entitlements=workspaceEntitlements(workspace).join(',');
 useEffect(()=>{
  if(!register)return;
  return register({id:workspace.id,name:workspace.business_name,adminMode,status:workspace.status,customerState:workspace.customer_state,assistantOn:workspace.assistant_on_website!==false,entitlements:entitlements?entitlements.split(','):[]});
 },[register,workspace.id,workspace.business_name,adminMode,workspace.status,workspace.customer_state,workspace.assistant_on_website,entitlements]);
}
