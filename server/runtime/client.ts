import {entities,entity,knowledgeSourceRevision,atomic,exclusive} from './store.ts';
import {nativePrincipal,invite,publicAccount} from './auth.ts';
import {integrations} from './integrations.ts';
import {calendarToken} from './oauth.ts';
import {workspaceByEmbedKey} from './config-cache.ts';// v0.7 scale
import {STORE_BACKED} from '../shared/turn-config-cache.ts';// v0.7 RC2.1 speed: marks the store-backed service the turn cache may wrap
// Internal workflow context. No service-role endpoint is exposed to browsers.
export function createClientFromRequest(req:Request){const original=entities();const data=new Proxy(original,{get:(target,name)=>name==='User'?{filter:async(...args:any[])=>(await (entity('AuthAccount').filter as any)(...args)).map(publicAccount)}:target[name]});const service={entities:data,integrations,knowledgeSourceRevision,workspaceByKey:workspaceByEmbedKey,atomic,exclusive,connectors:{getCurrentAppUserConnection:()=>calendarToken(req)},[STORE_BACKED]:true};return {...service,auth:{me:()=>nativePrincipal(req)},users:{inviteUser:(email:string,_role?:string,options?:any)=>invite(email,options)},asServiceRole:service};}
