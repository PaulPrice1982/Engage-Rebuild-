import {useEffect,useState} from 'react';
import {base44,consoleEntities} from '@/api/base44Client';
import {CommunicationsTable} from '@/components/care/CustomerCarePanel';
// v0.7 staff2 (item 20): every platform email sent to customers, with delivery status, across the platform.
export default function AdminCommunications(){
 const [rows,setRows]=useState(null),[failures,setFailures]=useState(false),[error,setError]=useState(''),[names,setNames]=useState({});
 useEffect(()=>{setRows(null);setError('');base44.functions.invoke('manageCustomerCare',{action:'communications',failures,limit:300}).then(({data})=>setRows(data.communications||[])).catch(err=>{setError(err?.response?.data?.error||'The communications log could not be loaded.');setRows([]);});},[failures]);
 useEffect(()=>{consoleEntities.Workspace.list({sort:'-created_date',limit:500}).then(result=>{const list=Array.isArray(result)?result:result?.items||[];setNames(Object.fromEntries(list.map(ws=>[ws.id,ws.business_name])));}).catch(()=>{});},[]);
 return <div>
  <div className="border-b pb-6"><h1 className="mt-2 font-display text-4xl">Communications</h1><p className="mt-2 text-sm text-muted-foreground">Emails the platform sent: usage alerts, invitations, sign-in emails, support replies and staff alerts, with what the mail server reported.</p></div>
  <div className="mt-6"><CommunicationsTable rows={rows} failures={failures} onFailures={setFailures} error={error} showCustomer names={names}/></div>
 </div>;
}
