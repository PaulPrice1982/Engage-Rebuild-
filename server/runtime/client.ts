import {entities,entity,knowledgeSourceRevision,atomic} from './store.ts';
import {nativePrincipal,invite,publicAccount} from './auth.ts';
import {integrations} from './integrations.ts';
import {calendarToken} from './oauth.ts';
import {workspaceByEmbedKey} from './config-cache.ts';// v0.7 scale
// Internal workflow context. No service-role endpoint is exposed to browsers.
export function createClientFromRequest(req:Request){const original=entities();const data=new Proxy(original,{get:(target,name)=>name==='User'?{filter:async(...args:any[])=>(await (entity('AuthAccount').filter as any)(...args)).map(publicAccount)}:target[name]});const service={entities:data,integrations,knowledgeSourceRevision,atomic,workspaceByKey:workspaceByEmbedKey,connectors:{getCurrentAppUserConnection:()=>calendarToken(req)}};return {...service,auth:{me:()=>nativePrincipal(req)},users:{inviteUser:(email:string)=>invite(email)},asServiceRole:service};}
