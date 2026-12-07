// Spec v3.1: hourly housekeeping for the shared coordination tables and finished jobs, run by one process at a time.
import {onlyOne,pruneCounters,pruneLeases} from './coordination.ts';
import {pruneJobs} from '../shared/jobs.ts';
export function startHousekeeping(){
 const run=()=>onlyOne('housekeeping',30*60*1000,async()=>({counters:await pruneCounters(),leases:await pruneLeases()/* v0.7 scale */,jobs:await pruneJobs()})).then(({ran,result})=>{if(ran)console.log(JSON.stringify({event:'housekeeping',...result}));}).catch(()=>console.error(JSON.stringify({event:'housekeeping_failed'})));
 const first=setTimeout(run,90_000),timer=setInterval(run,60*60*1000);first.unref?.();timer.unref?.();
 return ()=>{clearTimeout(first);clearInterval(timer);};
}
