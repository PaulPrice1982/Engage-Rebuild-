import {entity,atomic} from './store.ts';
import {featureSchemaState} from './apply-dev-schema.ts';
import {ALL_FEATURE_TABLES} from './dev-schema-review.mjs';
// Startup validates the privileged installer migration; the application needs only CRUD permissions.
export async function ensureFeatureSchema(){
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)return;
 const state=await featureSchemaState(ALL_FEATURE_TABLES);
 if(state.missing.length)throw Error('Install the reviewed Dev database migration before starting this feature release.');
 await atomic('marketplace-seed',async()=>{for(const [key,name,description] of [['internal-calendar','Internal calendar','Book callbacks directly in Engage.'],['microsoft-calendar','Microsoft 365 / Outlook','Connect the authorised host’s Outlook calendar for callbacks.'],['google-calendar','Google Calendar','Connect the authorised host’s Google calendar for callbacks.']]){const existing=await entity('IntegrationCatalog').filter({key},'id',1);if(!existing.length)await entity('IntegrationCatalog').create({key,name,description,category:'Calendar',published:true,availability:'available',connection_type:'calendar',updated_by:'supplied-catalogue'});}});
 await atomic('marketplace-seed',async()=>{const catalog=entity('IntegrationCatalog'),items=await catalog.filter({key:'elevenlabs-voice'},'id',1),description='Choose ElevenLabs for speech recognition and spoken replies while Engage manages approved knowledge, enquiries and bookings. Detent must connect the provider first.';if(!items.length)await catalog.create({key:'elevenlabs-voice',name:'ElevenLabs voice',description,category:'Voice',published:false,availability:'available',connection_type:'voice',updated_by:'supplied-catalogue'});else if(items[0].description!==description)await catalog.update(items[0].id,{description,updated_by:'supplied-catalogue'});});
}
