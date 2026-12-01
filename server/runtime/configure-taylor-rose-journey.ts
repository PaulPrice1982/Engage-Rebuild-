import {callbackSnapshot} from '../shared/callback-config.ts';
import {entity,atomic,closeDatabase} from './store.ts';
import {configureTaylorRoseJourney} from '../shared/configure-demo-journey.ts';
try{
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('Demo journey setup is restricted to Engage Dev.');
 const workspace=await entity('Workspace').get('e9de96330d85f02c2ef30f76');
 const calendar=await callbackSnapshot(workspace.id);if(calendar.provider!=='internal'||calendar.host_workspace_id!==workspace.id)throw Error('Publish the demo internal calendar before applying the approved journey.');
 const service={entities:new Proxy({},{get:(_,name:string)=>entity(name)})};
 console.log(JSON.stringify({tenant:'Taylor Rose Dev demo',...await configureTaylorRoseJourney(service,workspace,atomic)}));
}catch(error){console.error(error.message);process.exitCode=1;}finally{await closeDatabase();}
