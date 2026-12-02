// Loads a workspace's core knowledge pack for ChatGPT Live (live-brain.ts corePack), cached briefly per workspace so a
// knowledge change reaches new sessions within CORE_TTL_MS. Approved, active sources only; never another workspace's.
import {corePack} from './live-brain.ts';
import {approvedWorkspaceSources,workspaceKnowledgeChunks} from './knowledge-review.ts';

export const CORE_TTL_MS=2*60*1000;
const cache=new Map<string,{pack:string,at:number}>();
export async function liveCorePack(service:any,workspaceId:string,{now=Date.now(),load}:{now?:number,load?:()=>Promise<any[]>}={}){
 const held=cache.get(workspaceId);
 if(held&&now-held.at<CORE_TTL_MS)return held.pack;
 const chunks=load?await load():await workspaceKnowledgeChunks(service,workspaceId,await approvedWorkspaceSources(service,workspaceId));
 const pack=corePack(chunks);
 if(cache.size>500)cache.delete(cache.keys().next().value as string);
 cache.set(workspaceId,{pack,at:now});
 return pack;
}
export const clearLiveCore=()=>cache.clear();
