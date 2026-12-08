// Kept as an import alias while the migrated UI uses the standalone Engage API.
export const NETWORK_ERROR='We could not connect. Check your internet connection and try again.';
async function request(path,body,method='POST'){
 const headers=new Headers();const admin=sessionStorage.getItem('detent_admin_session'),pilot=sessionStorage.getItem('detent_pilot_session');
 if(admin)headers.set('X-Detent-Admin',admin);else if(pilot)headers.set('X-Detent-Pilot',pilot);
 const isForm=body instanceof FormData;if(body!==undefined&&!isForm)headers.set('Content-Type','application/json');
 // A request that never reaches the server (offline, server down, blocked) rejects with the browser's own words, such as
 // "Failed to fetch" or "Load failed" on iPhone. People see this one plain line instead (flagged network:true).
 let response;try{response=await fetch('/api'+path,{method,credentials:'include',headers,body:body===undefined?undefined:isForm?body:JSON.stringify(body)});}
 catch(error){if(error?.name==='AbortError')throw error;throw Object.assign(new Error(NETWORK_ERROR),{network:true,cause:error});}
 const data=await response.json().catch(()=>({}));if(!response.ok){throw Object.assign(new Error(data.error||data.message||'Request failed.'),{status:response.status,data,response:{status:response.status,data}});}return data;
}
const invoke=async(name,data={})=>({data:await request('/functions/'+encodeURIComponent(name),data)});
const entityNames=['Workspace','KnowledgeSource','Conversation','Message'];
const entityMethods=Object.fromEntries(entityNames.map(entity=>[entity,Object.fromEntries(['count','get','list','filter','create','update'].map(operation=>[operation,async(...args)=>(await invoke('adminConsole',{entity,operation,args})).data.result]))]));
const authRequest=(name,data)=>request('/auth/'+name,data);
export const base44={functions:{invoke},entities:entityMethods,app:{getPublicSettings:()=>request('/settings',undefined,'GET'),getPublishedUrl:async()=>window.location.origin},auth:{
 me:()=>request('/auth/me',undefined,'GET'),isAuthenticated:async()=>{try{await request('/auth/me',undefined,'GET');return true;}catch{return false;}},
 loginViaEmailPassword:(email,password)=>authRequest('login',{email,password}),register:data=>authRequest('register',data),verifyOtp:data=>authRequest('verify-otp',data),resendOtp:email=>authRequest('resend-otp',{email}),resetPasswordRequest:email=>authRequest('reset-password-request',{email}),resetPassword:data=>authRequest('reset-password',data),inviteUser:(email,role)=>authRequest('invite',{email,role}),setToken:(_token)=>{},
 logout:async(redirect)=>{await authRequest('logout',{});if(redirect)window.location.assign('/login');},redirectToLogin:(_returnTo)=>window.location.assign('/login'),
 loginWithProvider:async(provider,returnTo)=>{try{const data=await request('/oauth/'+encodeURIComponent(provider)+'/start?returnTo='+encodeURIComponent(returnTo||'/portal'),undefined,'GET');window.location.assign(data.url);}catch(error){window.alert(error.message);}}
 },connectors:{connectAppUser:async(_connectorId)=>{const data=await request('/oauth/outlook/start',undefined,'GET');return data.url;}}};
export const consoleEntities=entityMethods;
