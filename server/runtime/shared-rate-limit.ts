// Spec v3.1 SCALE-09: the API rate limits, shared by every serving process.
//
// The limits are the ones Engage already had (300 requests a minute per client address on /api, 40 per 15 minutes on
// /api/auth, 30 per 15 minutes on each login function). Before v3.1 they were counted in each process's memory, so
// running N processes quietly multiplied every limit by N. They are now counted in the shared RateCounter table.
// If the database cannot be reached the limit is still applied, per process, from memory: a database fault never
// switches rate limiting off. Requests between Engage's own processes (runtime/internal.ts) are not counted twice.
//
// v0.7 fix-staff (sign-in limit review, 08/12/2026). Each hit is one conditional UPDATE (count < limit), so parallel
// attempts can never be counted past the limit. Three things could still let more attempts through than the limit:
//  1. the memory fallback started counting from zero when the database failed, so attempts made while the shared
//     counter was failing were each allowed afresh. Every request is now also counted in memory, so a fallback starts
//     from what this process has already seen;
//  2. the windows are fixed (for example 10:00 to 10:15): up to the limit just before a boundary and the limit again
//     just after it. Credential limits now also count the previous window, weighted by how much of it still falls in
//     the last 15 minutes (a sliding window), so no burst across a boundary gets more than the limit;
//  3. a database fault on a credential limit (sign-in, codes, resets, staff and pilot logins) now refuses the attempt
//     instead of falling back: a sign-in cannot succeed without the database anyway, and failing closed means no
//     attempt is ever uncounted. Other limits keep the memory fallback, so a database fault never takes the API down.
import {counterHit,counterValue} from './coordination.ts';
import {isInternalRequest} from './internal.ts';

// The limits that guard credentials. They fail closed and use the sliding window.
export const CREDENTIAL_LIMITS=['auth','adminPasswordLogin','unifiedLogin','pilotLogin'];

export function sharedRateLimit({name,windowMs,limit,hit=counterHit,value=counterValue,failClosed=CREDENTIAL_LIMITS.includes(name),sliding=CREDENTIAL_LIMITS.includes(name)}:
 {name:string,windowMs:number,limit:number,hit?:typeof counterHit,value?:typeof counterValue,failClosed?:boolean,sliding?:boolean}){
 const local=new Map<string,{start:number,count:number}>();
 // Counts every request in this process's memory as well, and says whether this process alone has gone over.
 const mirror=(key:string,now:number)=>{
  const start=Math.floor(now/windowMs)*windowMs,entry=local.get(key);
  if(!entry||entry.start!==start){if(local.size>50_000)local.clear();local.set(key,{start,count:1});return {allowed:true,resetAt:start+windowMs};}
  if(entry.count>=limit)return {allowed:false,resetAt:start+windowMs};
  entry.count++;return {allowed:true,resetAt:start+windowMs};
 };
 const shared=async(key:string,now:number)=>{
  const start=Math.floor(now/windowMs)*windowMs;
  if(!sliding)return hit('rate:'+name,key,{windowMs,limit,now});
  // Sliding window: the previous window's count, weighted by the share of it still inside the last windowMs.
  const previous=await value('rate:'+name,key,{windowMs,now:start-1});
  const carried=Math.ceil(previous*(1-(now-start)/windowMs));
  const allowance=limit-carried;
  if(allowance<=0)return {allowed:false,resetAt:start+windowMs};
  return hit('rate:'+name,key,{windowMs,limit:allowance,now});
 };
 return async(req:any,res:any,next:any)=>{
  if(isInternalRequest(req.get('x-engage-internal'),req.socket?.remoteAddress))return next();
  const key=String(req.ip||'unknown'),now=Date.now();
  const inMemory=mirror(key,now);
  let verdict;
  try{verdict=await shared(key,now);}
  catch{
   if(failClosed){res.setHeader('Retry-After','30');return res.status(503).send('Sign-in is unavailable for a moment. Please try again shortly.');}
   verdict=inMemory;
  }
  const seconds=Math.max(1,Math.ceil((verdict.resetAt-now)/1000));
  res.setHeader('RateLimit-Policy',limit+';w='+Math.round(windowMs/1000));
  if(!verdict.allowed){res.setHeader('Retry-After',String(seconds));return res.status(429).send('Too many requests, please try again later.');}
  next();
 };
}
