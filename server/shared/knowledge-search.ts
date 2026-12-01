import {keywords, rankChunks, rankOverviewChunks, readableChunks} from './knowledge.ts';

type Chunk = ReturnType<typeof readableChunks>[number];
type Snapshot = {hasSources: boolean; chunks: Chunk[]};
type Search = (query: string, broad: boolean, limit?: number) => Chunk[];

const MAX_INDEX_CHARS = 2_000_000;
const MAX_POSTINGS = 400_000;
const CACHE_SIZE = 8;
const CACHE_LIFETIME_MS = 5 * 60_000;

export function directKnowledgeSearch(chunks:Chunk[]):Search {
 return (query,broad,limit=6)=>broad?rankOverviewChunks(chunks,limit):rankChunks(chunks,query,limit);
}

export function buildKnowledgeSearch(chunks:Chunk[]):Search|null {
 let chars=0, postingCount=0;
 const postings=new Map<string,number[]>();
 for(const [index,chunk] of chunks.entries()){
  const text=String(chunk.search_text||chunk.content||'').toLowerCase();
  const title=String(chunk.source_title||'').toLowerCase();
  chars+=text.length+title.length;
  if(chars>MAX_INDEX_CHARS)return null;
  for(const word of (text+' '+title).match(/[a-z0-9]{3,}/g)||[]){
   for(let start=0;start+3<=word.length;start++){
    const gram=word.slice(start,start+3);
    const matches=postings.get(gram);
    if(matches?.at(-1)===index)continue;
    if(++postingCount>MAX_POSTINGS)return null;
    if(!matches)postings.set(gram,[index]);
    else matches.push(index);
   }
  }
 }
 let overview:Chunk[]|undefined;
 return (query,broad,limit=6)=>{
  if(broad)return (overview??=rankOverviewChunks(chunks,chunks.length)).slice(0,limit);
  const candidates=new Set<number>();
  for(const term of keywords(query,10)){
   let smallest:number[]|undefined;
   for(let start=0;start+3<=term.length;start++){
    const matches=postings.get(term.slice(start,start+3));
    if(!matches){smallest=undefined;break;}
    if(!smallest||matches.length<smallest.length)smallest=matches;
   }
   for(const index of smallest||[])candidates.add(index);
  }
  // Every substring match shares each of its trigrams. Preserve the original rank and tie order.
  const matching=[...candidates].sort((a,b)=>a-b).map(index=>chunks[index]);
  return rankChunks(matching,query,limit);
 };
}

export function createWorkspaceSearchCache(){
 const cached=new Map<string,{revision:string;hasSources:boolean;search:Search|null;expiry:NodeJS.Timeout}>();
 function remove(workspaceId:string){
  const current=cached.get(workspaceId);
  if(current)clearTimeout(current.expiry);
  cached.delete(workspaceId);
 }
 return async function get(workspaceId:string,load:()=>Promise<Snapshot>,readRevision?:(id:string)=>Promise<string>){
  const revision=readRevision?await readRevision(workspaceId).catch(()=>undefined):undefined;
  const existing=cached.get(workspaceId);
  if(existing&&existing.revision===revision){
   cached.delete(workspaceId);
   cached.set(workspaceId,existing);
   if(existing.search)return {hasSources:existing.hasSources,search:existing.search,indexStatus:'reused'};
   const snapshot=await load();
   return {hasSources:snapshot.hasSources,search:directKnowledgeSearch(readableChunks(snapshot.chunks)),indexStatus:'direct'};
  }
  remove(workspaceId);
  if(revision==='')return {hasSources:false,search:directKnowledgeSearch([]),indexStatus:'empty'};
  let snapshot=await load();
  if(readRevision&&revision!==undefined){
   const actual=await readRevision(workspaceId).catch(()=>undefined);
   if(actual===revision){
    const readable=readableChunks(snapshot.chunks);
    const search=buildKnowledgeSearch(readable);
    remove(workspaceId);
    if(cached.size>=CACHE_SIZE)remove(cached.keys().next().value!);
    const expiry=setTimeout(()=>remove(workspaceId),CACHE_LIFETIME_MS);
    expiry.unref();
    cached.set(workspaceId,{revision,hasSources:snapshot.hasSources,search,expiry});
    return {hasSources:snapshot.hasSources,search:search||directKnowledgeSearch(readable),indexStatus:search?'built':'direct'};
   }else if(actual!==undefined){
    // An approval change committed during the load. Discard that snapshot and read again.
    snapshot=await load();
   }
  }
  return {hasSources:snapshot.hasSources,search:directKnowledgeSearch(readableChunks(snapshot.chunks)),indexStatus:'direct'};
 };
}
