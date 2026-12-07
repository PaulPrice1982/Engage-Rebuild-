import {useEffect,useState} from 'react';
import {consoleEntities} from '@/api/base44Client';
import StaffAuditLog from '@/components/admin/StaffAuditLog';
// v0.7 staff console: Command Centre, Governance, Audit log.
export default function AdminAuditLog(){
 const [customers,setCustomers]=useState([]);
 useEffect(()=>{consoleEntities.Workspace.list({sort:'business_name',limit:1000}).then(result=>setCustomers(Array.isArray(result)?result:result?.items||[])).catch(()=>setCustomers([]));},[]);
 return <div className="mx-auto w-full max-w-6xl space-y-6"><header><h1 className="font-display text-3xl">Audit log</h1><p className="mt-3 max-w-3xl text-sm text-muted-foreground">Every change Detent staff make to customers, staff access and platform settings: who, when, what changed and why. Passwords, keys and card details are never recorded.</p></header><StaffAuditLog customers={customers}/></div>;
}
