// The ChatGPT speed reference shown on the responsiveness dashboard. Entered by Detent staff from measured tests
// (a stopwatch run against ChatGPT, or scripts/measure-openai-baseline.mjs), with the date and method. Stored as one
// platform settings row (PilotSettings name 'speed_reference'), so no schema change is needed.
import {cleanReference} from './responsiveness.ts';

export const SPEED_REFERENCE='speed_reference';
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];

export async function readSpeedReference(service:any){
 const row=list(await service.entities.PilotSettings.filter({name:SPEED_REFERENCE},'-updated_date',1))[0];
 return row?.reference?cleanReference(row.reference):null;
}

// Replaces the reference. An empty or invalid input clears it. Returns the stored value.
export async function saveSpeedReference(service:any,input:any,email=''){
 const reference=cleanReference(input);
 const existing=list(await service.entities.PilotSettings.filter({name:SPEED_REFERENCE},'-updated_date',1))[0];
 const value={reference,updated_by:String(email||'').slice(0,200)};
 if(existing)await service.entities.PilotSettings.update(existing.id,value);
 else await service.entities.PilotSettings.create({name:SPEED_REFERENCE,enabled:true,...value});
 return reference;
}
