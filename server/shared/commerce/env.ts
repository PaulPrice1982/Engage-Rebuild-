// Commerce v0.7: builds the per-request commerce environment for one workspace: its settings, its connectors and the
// shared lock. Every commerce action goes through this, so each is bound to exactly one workspace (OPS-01).
import {atomic} from '../../runtime/store.ts';
import {readSettings,connectorsFor} from './settings.ts';
import {CommerceEnv} from './orders.ts';
export async function commerceEnv(service:any,workspaceId:string,{baseUrl=process.env.PUBLIC_ORIGIN||'',lock=atomic,fetch,now,settings}:{baseUrl?:string;lock?:any;fetch?:typeof globalThis.fetch;now?:()=>number;settings?:any}={}):Promise<CommerceEnv>{
 const resolved=settings||await readSettings(service,workspaceId);
 return {service,lock,now,settings:resolved,baseUrl,connectors:connectorsFor(service,resolved,{baseUrl,fetch,now})};
}
