// Listings catalogue feeds: every 10 minutes one process (shared lease) reads the feeds that are due and imports them
// (shared/catalogue.ts refreshDueFeeds, at most 20 feeds a run, oldest due first). Each feed is fetched through the
// checked network layer (https only, public addresses only, 1 MB and 15 seconds at most) before its short
// 'catalogue:<workspace>' lock is taken. Nothing about a feed's address or content is logged, only counts.
// ENGAGE_CATALOGUE_FEEDS=off switches the schedule off; Refresh now on the Catalogue page still works.
import {entities,atomic} from './store.ts';
import {onlyOne} from './coordination.ts';
import {refreshDueFeeds} from '../shared/catalogue.ts';
export function startCatalogueFeeds(){
 if(String(process.env.ENGAGE_CATALOGUE_FEEDS||'on').toLowerCase()==='off')return ()=>{};
 let running=false;
 const run=async()=>{if(running)return;running=true;try{const {ran,result}=await onlyOne('catalogue-feeds',30*60_000,()=>refreshDueFeeds({service:{entities:entities('catalogue-feeds')},lock:atomic}));
  if(ran&&result?.due)console.log(JSON.stringify({event:'catalogue_feeds',...result}));}
  catch{console.error(JSON.stringify({event:'catalogue_feeds_failed'}));}finally{running=false;}};
 const first=setTimeout(run,90_000),timer=setInterval(run,10*60_000);first.unref?.();timer.unref?.();
 return ()=>{clearTimeout(first);clearInterval(timer);};
}
