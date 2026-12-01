// Recommendation 1 (Dev): refresh pre-recorded approved wording for one workspace, or every voice-enabled workspace.
// Usage: tsx --env-file=.env scripts/prewarm-speech.ts [workspaceId]
// Prints counts only; no wording is printed or logged.
import 'dotenv/config';
import {entities,closeDatabase} from '../server/runtime/store.ts';
import {allRows} from '../server/shared/daily-maintenance.ts';
import {prewarmWorkspaceSpeech} from '../server/shared/speech-prewarm.ts';
try{
 const service={entities:entities('speech-prewarm')},only=process.argv[2]||'';
 const workspaces=only?[await service.entities.Workspace.get(only)]:await allRows(service.entities.Workspace,{});
 for(const workspace of workspaces.filter(Boolean)){
  try{console.log(workspace.id,JSON.stringify(await prewarmWorkspaceSpeech(service,workspace)));}
  catch{console.error(workspace.id,'speech prewarm failed');process.exitCode=1;}
 }
}finally{await closeDatabase();}
