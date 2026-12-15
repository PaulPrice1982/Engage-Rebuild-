// Build six: seeds the six approved next-step messages into The Dressing Rooms Bridal demo workspace on Engage Dev only
// (shared/configure-demo-next-steps.ts). Run: node --import tsx server/runtime/configure-demo-next-steps.ts
import {entity,atomic,closeDatabase} from './store.ts';
import {bridalDemoKey} from '../shared/speech-engine.ts';
import {configureDemoNextSteps} from '../shared/configure-demo-next-steps.ts';
try{
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('Demo next-step messages are restricted to Engage Dev.');
 const rows:any=await entity('Workspace').filter({embed_key:bridalDemoKey},'-created_date',2);
 const found=Array.isArray(rows)?rows:rows?.items||[];
 if(found.length!==1)throw Error('The bridal demo workspace was not found. No settings changed.');
 const service={atomic,entities:new Proxy({},{get:(_,name:string)=>entity(name)})};
 console.log(JSON.stringify({tenant:'The Dressing Rooms Bridal demo',...await configureDemoNextSteps(service,found[0])}));
}catch(error:any){console.error(error.message);process.exitCode=1;}finally{await closeDatabase();}
