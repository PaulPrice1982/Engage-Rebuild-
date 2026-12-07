// Spec v3.1 MIG-02/MIG-03: command-line control for retiring Suggested behaviour updates (same rules as the
// Command Centre panel). Uses the configured database (SQL_* or DB_ENGINE=sqlite).
//
//   node --import tsx scripts/guidance-retirement.ts status
//   node --import tsx scripts/guidance-retirement.ts archive              archive every workspace now (in this process)
//   node --import tsx scripts/guidance-retirement.ts sign-off --by "Name, role" --note "What was reviewed" --confirm RETIRE
//   node --import tsx scripts/guidance-retirement.ts rollback --to archived|off
//
// Rollback without the database: set ENGAGE_GUIDANCE_RETIREMENT=archived (or off) and restart; it caps the stage.
import 'dotenv/config';
import {entities,closeDatabase} from '../server/runtime/store.ts';
import {createKnowledgeDraft} from '../server/shared/knowledge.ts';
import {retirementStatus,archiveWorkspaceGuidance,signOffRetirement,rollbackRetirement} from '../server/shared/guidance-retirement.ts';

const [command='status',...rest]=process.argv.slice(2);
const arg=(name:string)=>{const i=rest.indexOf('--'+name);return i<0?'':String(rest[i+1]||'');};
const service={entities:entities('guidance-retirement-cli')};
try{
 if(command==='status')console.log(JSON.stringify(await retirementStatus(service),null,2));
 else if(command==='archive'){
  const status=await retirementStatus(service);
  for(const id of status.pendingWorkspaces){
   const workspace=await service.entities.Workspace.get(id).catch(()=>null);if(!workspace)continue;
   const report=await archiveWorkspaceGuidance(service,workspace,{actor:'guidance-retirement-cli',createKnowledgeDraft});
   console.log(JSON.stringify({workspace:id,...report}));
  }
  console.log(JSON.stringify(await retirementStatus(service),null,2));
 }
 else if(command==='sign-off'){const result:any=await signOffRetirement(service,{by:arg('by'),note:arg('note'),confirm:arg('confirm')});if(result.error){console.error(result.error);process.exitCode=1;}else console.log(JSON.stringify(result.status,null,2));}
 else if(command==='rollback'){const result:any=await rollbackRetirement(service,{to:arg('to'),by:'guidance-retirement-cli'});if(result.error){console.error(result.error);process.exitCode=1;}else console.log(JSON.stringify(result.status,null,2));}
 else{console.error('Commands: status, archive, sign-off, rollback');process.exitCode=1;}
}finally{await closeDatabase();}
