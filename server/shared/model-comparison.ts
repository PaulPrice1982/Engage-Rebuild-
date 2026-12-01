// P2-02 reasoning-model comparison, independent of the speech model. Each case is a visitor question with the
// approved facts the answer must contain and the claims it must not make. A run returns the answer text, whether it
// was grounded in approved knowledge and how long the reasoning step took (transcript to reply, never including
// speech synthesis or playback). Accuracy failures are listed per model and are never offset by speed.
const percentile=(values:number[],p:number)=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.ceil(p/100*sorted.length)-1)];};
const contains=(text:string,needle:string)=>String(text||'').toLowerCase().replace(/\s+/g,' ').includes(String(needle).toLowerCase().replace(/\s+/g,' '));

export function scoreCase(testCase:any,result:any){
 const missing=(testCase.must_include||[]).filter((item:string)=>!contains(result?.answer,item));
 const forbidden=(testCase.must_not_include||[]).filter((item:string)=>contains(result?.answer,item));
 const groundingOk=testCase.grounded===undefined||result?.grounded===testCase.grounded;
 // A failed request is never correct, even for a case that only forbids claims (an empty answer forbids nothing).
 return {id:testCase.id,correct:!result?.error&&!missing.length&&!forbidden.length&&groundingOk,missing,forbidden,grounding_ok:groundingOk,ms:Number.isFinite(result?.ms)?Math.round(result.ms):null,error:result?.error?String(result.error).slice(0,120):''};
}

export async function compareModels(cases:any[],models:string[],run:(model:string,testCase:any)=>Promise<any>){
 const report:any[]=[];
 for(const model of models){
  const scored=[];
  for(const testCase of cases){
   const started=Date.now();let result;
   try{result=await run(model,testCase);if(!Number.isFinite(result?.ms))result={...result,ms:Date.now()-started};}
   catch(error:any){result={answer:'',grounded:false,ms:Date.now()-started,error:error?.message||'failed'};}
   scored.push(scoreCase(testCase,result));
  }
  report.push(summariseModel(model,scored));
 }
 return rankModels(report);
}

// One model's totals from scored cases. Cases without a time (for example a case that was never run) are left out
// of the percentiles rather than counted as instant.
export function summariseModel(model:string,scored:any[]){
 const times=scored.map(item=>item.ms).filter((v:any)=>Number.isFinite(v));
 return {model,cases:scored.length,correct:scored.filter(item=>item.correct).length,accuracy:scored.length?scored.filter(item=>item.correct).length/scored.length:0,
  unsupported_claims:scored.filter(item=>item.forbidden.length).length,errors:scored.filter(item=>item.error).length,
  p50_ms:percentile(times,50),p95_ms:times.length>=100?percentile(times,95):null,failures:scored.filter(item=>!item.correct).map(item=>item.id)};
}

// Ranked by safety first (unsupported claims), then accuracy, then median latency. Ties keep their input order.
export function rankModels(report:any[]){
 return [...report].sort((a,b)=>a.unsupported_claims-b.unsupported_claims||b.accuracy-a.accuracy||(a.p50_ms??Infinity)-(b.p50_ms??Infinity));
}
