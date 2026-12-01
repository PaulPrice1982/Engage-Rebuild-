import {entity,atomic,closeDatabase} from './store.ts';
import {refreshSuppliedHelp} from '../shared/refresh-help.ts';
try{
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('Help refresh is restricted to Engage Dev.');
 console.log(JSON.stringify(await refreshSuppliedHelp({entities:{KnowledgeSource:entity('KnowledgeSource')}},'dev-release-help-refresh',atomic)));
}catch(error){console.error(error.message);process.exitCode=1;}finally{await closeDatabase();}
