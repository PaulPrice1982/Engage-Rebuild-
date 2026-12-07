// v0.7 scale: the staff Customers list, searched, filtered, sorted and paged on the server (shared/customer-list.ts).
// Read only, so it takes no lock (runtime/lock-policy.ts).
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {requireStaffRole} from '../../shared/staff-governance.ts';
import {staffDirectory} from '../../shared/customer-record.ts';
import {listCustomers} from '../../shared/customer-list.ts';
export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  if(user.role!=='admin')return Response.json({error:'Detent staff access required.'},{status:403});
  const denied=requireStaffRole(user);if(denied)return denied;
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole;
  const [result,staff]=await Promise.all([listCustomers(service,body),staffDirectory(service)]);
  return Response.json({...result,staff});
 }catch{return Response.json({error:'Customers could not be loaded. Please retry.'},{status:500});}
}
