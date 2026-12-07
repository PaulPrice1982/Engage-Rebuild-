// Spec v3.1 SCALE-09: the API rate limits, shared by every serving process.
//
// The limits are the ones Engage already had (300 requests a minute per client address on /api, 40 per 15 minutes on
// /api/auth, 30 per 15 minutes on each login function). Before v3.1 they were counted in each process's memory, so
// running N processes quietly multiplied every limit by N. They are now counted in the shared RateCounter table.
// If the database cannot be reached the limit is still applied, per process, from memory: a database fault never
// switches rate limiting off. Requests between Engage's own processes (runtime/internal.ts) are not counted twice.
import {counterHit} from './coordination.ts';
import {isInternalRequest} from './internal.ts';

export function sharedRateLimit({name,windowMs,limit,hit=counterHit}:{name:string,windowMs:number,limit:number,hit?:typeof counterHit}){
 const local=new Map<string,{start:number,count:number}>();
 const fallback=(key:string,now:number)=>{
  const start=Math.floor(now/windowMs)*windowMs,entry=local.get(key);
  if(!entry||entry.start!==start){if(local.size>50_000)local.clear();local.set(key,{start,count:1});return {allowed:true,resetAt:start+windowMs};}
  if(entry.count>=limit)return {allowed:false,resetAt:start+windowMs};
  entry.count++;return {allowed:true,resetAt:start+windowMs};
 };
 return async(req:any,res:any,next:any)=>{
  if(isInternalRequest(req.get('x-engage-internal'),req.socket?.remoteAddress))return next();
  const key=String(req.ip||'unknown'),now=Date.now();
  let verdict;
  try{verdict=await hit('rate:'+name,key,{windowMs,limit,now});}catch{verdict=fallback(key,now);}
  const seconds=Math.max(1,Math.ceil((verdict.resetAt-now)/1000));
  res.setHeader('RateLimit-Policy',limit+';w='+Math.round(windowMs/1000));
  if(!verdict.allowed){res.setHeader('Retry-After',String(seconds));return res.status(429).send('Too many requests, please try again later.');}
  next();
 };
}
