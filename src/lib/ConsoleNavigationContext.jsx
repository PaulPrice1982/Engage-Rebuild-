import {createContext,useContext,useEffect} from 'react';
export const ConsoleNavigationContext=createContext(null);
export function useWorkspaceSidebar(workspace,adminMode){
 const navigation=useContext(ConsoleNavigationContext);
 const register=navigation?.register;
 useEffect(()=>{
  if(!register)return;
  return register({id:workspace.id,name:workspace.business_name,adminMode});
 },[register,workspace.id,workspace.business_name,adminMode]);
}
