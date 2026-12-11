// Kept as an import alias while the migrated UI uses the standalone Engage API.
export const NETWORK_ERROR='We could not connect. Check your internet connection and try again.';
const requestHeaders=(body)=>{
 const headers=new Headers();const admin=sessionStorage.getItem('detent_admin_session'),pilot=sessionStorage.getItem('detent_pilot_session');
 if(admin)headers.set('X-Detent-Admin',admin);else if(pilot)headers.set('X-Detent-Pilot',pilot);
 const isForm=body instanceof FormData;if(body!==undefined&&!isForm)headers.set('Content-Type','application/json');
 return {headers,isForm};
};
async function request(path,body,method='POST'){
 const {headers,isForm}=requestHeaders(body);
 // A request that never reaches the server (offline, server down, blocked) rejects with the browser's own words, such as
 // "Failed to fetch" or "Load failed" on iPhone. People see this one plain line instead (flagged network:true).
 let response;try{response=await fetch('/api'+path,{method,credentials:'include',headers,body:body===undefined?undefined:isForm?body:JSON.stringify(body)});}
 catch(error){if(error?.name==='AbortError')throw error;throw Object.assign(new Error(NETWORK_ERROR),{network:true,cause:error});}
 const data=await response.json().catch(()=>({}));if(!response.ok){throw Object.assign(new Error(data.error||data.message||'Request failed.'),{status:response.status,data,response:{status:response.status,data}});}return data;
}
const invoke=async(name,data={})=>({data:await request('/functions/'+encodeURIComponent(name),data)});
// RC2.1 speed (review F15): a chat turn sent with push:true may come back as two JSON lines (application/x-ndjson): the
// early answer, then {final:true,status,body} the moment the turn finishes (server/shared/early-answer.ts). Resolves as
// invoke does with the first reply, plus rest: a promise of the final line, or null if the response ended without it
// (the widget then collects the turn by resending it, as before). A plain JSON reply has rest null.
const stream=async(name,data={})=>{
 const {headers}=requestHeaders(data);
 let response;try{response=await fetch('/api/functions/'+encodeURIComponent(name),{method:'POST',credentials:'include',headers,body:JSON.stringify(data)});}
 catch(error){if(error?.name==='AbortError')throw error;throw Object.assign(new Error(NETWORK_ERROR),{network:true,cause:error});}
 if(!/ndjson/i.test(response.headers.get('content-type')||'')||!response.body?.getReader){
  const body=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(body.error||body.message||'Request failed.'),{status:response.status,data:body,response:{status:response.status,data:body}});
  return {data:body,rest:null};
 }
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffered='';
 const nextLine=async()=>{for(;;){const at=buffered.indexOf('\n');if(at>=0){const line=buffered.slice(0,at);buffered=buffered.slice(at+1);if(line.trim())return JSON.parse(line);continue;}const {done,value}=await reader.read();if(done){const last=buffered.trim();buffered='';return last?JSON.parse(last):null;}buffered+=decoder.decode(value,{stream:true});}};
 const first=await nextLine().catch(()=>null);
 if(!first)throw Object.assign(new Error(NETWORK_ERROR),{network:true});
 const rest=nextLine().then(line=>line?.final===true&&line.body&&typeof line.body==='object'?{status:Number(line.status)||200,data:line.body}:null,()=>null).finally(()=>reader.cancel().catch(()=>{}));
 return {data:first,rest};
};
const entityNames=['Workspace','KnowledgeSource','Conversation','Message'];
const entityMethods=Object.fromEntries(entityNames.map(entity=>[entity,Object.fromEntries(['count','get','list','filter','create','update'].map(operation=>[operation,async(...args)=>(await invoke('adminConsole',{entity,operation,args})).data.result]))]));
const authRequest=(name,data)=>request('/auth/'+name,data);
export const base44={functions:{invoke,stream},entities:entityMethods,app:{getPublicSettings:()=>request('/settings',undefined,'GET'),getPublishedUrl:async()=>window.location.origin},auth:{
 me:()=>request('/auth/me',undefined,'GET'),isAuthenticated:async()=>{try{await request('/auth/me',undefined,'GET');return true;}catch{return false;}},
 loginViaEmailPassword:(email,password)=>authRequest('login',{email,password}),register:data=>authRequest('register',data),verifyOtp:data=>authRequest('verify-otp',data),resendOtp:email=>authRequest('resend-otp',{email}),resetPasswordRequest:email=>authRequest('reset-password-request',{email}),resetPassword:data=>authRequest('reset-password',data),invitationStatus:token=>authRequest('invitation-status',{token}),inviteUser:(email,role)=>authRequest('invite',{email,role}),setToken:(_token)=>{},
 logout:async(redirect)=>{await authRequest('logout',{});if(redirect)window.location.assign('/login');},redirectToLogin:(_returnTo)=>window.location.assign('/login'),
 loginWithProvider:async(provider,returnTo)=>{try{const data=await request('/oauth/'+encodeURIComponent(provider)+'/start?returnTo='+encodeURIComponent(returnTo||'/portal'),undefined,'GET');window.location.assign(data.url);}catch(error){window.alert(error.message);}}
 },connectors:{connectAppUser:async(_connectorId)=>{const data=await request('/oauth/outlook/start',undefined,'GET');return data.url;}}};
export const consoleEntities=entityMethods;
