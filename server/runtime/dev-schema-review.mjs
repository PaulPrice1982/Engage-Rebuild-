import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
// Each reviewed additive migration, in install order, with the only tables it may create. A new migration
// needs a code change here as well as a manifest entry, so the manifest alone cannot widen what is installed.
export const REVIEWED_MIGRATIONS=[
 {file:'database/002-dev-knowledge-telemetry.sql',lock:'dev-knowledge-telemetry-schema-v1',tables:['AgentUsage','ArchiveAccessAudit','CommercialRequest','ConversationArchive','CustomerErasure','IntegrationCatalog','IntegrationSuggestion','UsageAlert']},
 {file:'database/003-transcript-import.sql',lock:'transcript-import-schema-v1',tables:['TranscriptImport']},
 {file:'database/004-spec-v31.sql',lock:'spec-v31-schema-v1',tables:['BackgroundJob','ConversationProposal','GuidanceArchive','IdempotencyRecord','ProcessLease','RateCounter']},
 {file:'database/005-staff-console.sql',lock:'staff-console-schema-v1',tables:['CustomerProfile','StaffAuditEvent','StaffNote']},
 // v0.7 billing: plan catalogue, customer subscriptions and daily usage summaries.
 {file:'database/007-billing.sql',lock:'billing-schema-v1',tables:['CustomerSubscription','PlanTier','UsageDailySummary']},
 {file:'database/010-provider-costs.sql',lock:'provider-costs-schema-v1',tables:['ProviderCostDaily','ProviderCostImport','ProviderRate']},
 // v0.7 commerce (commerce_v1): assisted purchases, baskets, orders, webhooks and reconciliation exceptions.
 {file:'database/011-commerce.sql',lock:'commerce-schema-v1',tables:['CommerceBasket','CommerceException','CommerceOrder','CommerceOrderEvent','CommerceSettings','CommerceTestRecord','CommerceWebhookEvent']},
 {file:'database/012-conversation-audit.sql',lock:'conversation-audit-schema-v1',tables:['ConversationAuditEvent']},
 // v0.7 staff console (staff2 stream): support queue, communications log, customer health, onboarding checklists, operations.
 {file:'database/013-customer-care.sql',lock:'customer-care-schema-v1',tables:['CommunicationLog','CustomerHealth','OnboardingChecklist','OperationsSnapshot','SupportRequest']},
 // v0.7 handoff stream: live handover to a person, team calendars and routing, pipeline summaries, approved content emails.
 {file:'database/014-handoff.sql',lock:'handoff-schema-v1',tables:['ContentItem','ContentSend','LiveHandover','LiveHandoverSettings','PipelineEvent','PipelineSummary','TeamAvailability','TeamPerson','TeamRouting']},
 {file:'database/015-proactive-messages.sql',lock:'proactive-messages-schema-v1',tables:['ProactiveMessage','ProactiveStat']},
 // v0.7 Detent Actions: customer-configured actions, their MCP servers, run history and the plan limit.
 {file:'database/016-detent-actions.sql',lock:'detent-actions-schema-v1',tables:['DetentAction','DetentActionPolicy','DetentActionRun','DetentActionServer']},
 // v0.7 seller: the draft and published "Your best seller" style profile per workspace (style only, no facts).
 {file:'database/018-seller-profile.sql',lock:'seller-profile-schema-v1',tables:['SellerProfile']},
 // v0.7 scale: index-only. Creates no table; may only add indexed idx_ lookup columns and indexes to the tables named.
 {file:'database/022-scale-indexes.sql',lock:'scale-indexes-v1',tables:[],indexOn:['AgentUsage','BackgroundJob','Conversation','Message','OperationsSnapshot','PilotSettings'],
  indexes:['IX_BackgroundJob_status','IX_PilotSettings_name','IX_OperationsSnapshot_scope','IX_Message_workspace_created','IX_Conversation_workspace_created','IX_AgentUsage_workspace_created']},
 // v0.7 limits: index-only. The voice leases by name, so voice admission seeks them instead of reading every lease.
 {file:'database/024-voice-capacity.sql',lock:'voice-capacity-v1',tables:[],indexOn:['ProcessLease'],indexes:['IX_ProcessLease_name']},
 // Listings catalogue: the customer's own non-shop items the assistant can show as cards (shared/catalogue.ts).
 {file:'database/025-catalogue.sql',lock:'catalogue-schema-v1',tables:['CatalogueItem']},
];
export const REVIEWED_INDEXES=REVIEWED_MIGRATIONS.flatMap(item=>item.indexes||[]);
export const FEATURE_TABLES=REVIEWED_MIGRATIONS[0].tables;
export const ALL_FEATURE_TABLES=REVIEWED_MIGRATIONS.flatMap(item=>item.tables);
export const schemaHash=value=>createHash('sha256').update(String(value).replace(/^﻿/,'').replaceAll('\r\n','\n').trim()+'\n').digest('hex');
function reviewMigration(reviewed,entry,text){
 if(typeof text!=='string')throw Error('The reviewed migration '+reviewed.file+' is missing from the package.');
 if(!entry||entry.file!==reviewed.file)throw Error('Unrecognised Dev schema review manifest.');
 if(schemaHash(text)!==entry.sha256)throw Error('The additive migration differs from its reviewed checksum.');
 if(JSON.stringify(entry.tables)!==JSON.stringify(reviewed.tables))throw Error('The migration table list is not approved.');
 const sql=text.replace(/--[^\n]*/g,'');
 if(/\b(?:DROP|TRUNCATE|DELETE|UPDATE|MERGE|INSERT|GRANT|REVOKE|DENY|EXEC|EXECUTE|USE|BACKUP|RESTORE)\b/i.test(sql))throw Error('Only reviewed additive table creation is allowed.');
 if(/\b(?:CREATE|ALTER)\s+(?:DATABASE|SCHEMA|LOGIN|USER|PROCEDURE|FUNCTION|TRIGGER|VIEW)\b/i.test(sql))throw Error('The migration cannot change database or security configuration.');
 const created=[...sql.matchAll(/CREATE TABLE \[engage\]\.\[([^\]]+)\]/g)].map(match=>match[1]).sort();
 if(JSON.stringify(created)!==JSON.stringify([...reviewed.tables].sort())||[...sql.matchAll(/\bCREATE\s+TABLE\b/gi)].length!==reviewed.tables.length)throw Error('The migration must create only its reviewed feature tables.');
 // v0.7 scale: an index-only migration may add, to the tables it names, only an indexed lookup column of the
 // database/001 form and indexes; nothing else may alter those tables.
 const indexOn=reviewed.indexOn||[];
 if(JSON.stringify(entry.indexOn||[])!==JSON.stringify(indexOn))throw Error('The migration table list is not approved.');
 for(const match of sql.matchAll(/ALTER TABLE\s+\[engage\]\.\[([^\]]+)\]([^\n;]*)/gi))if(indexOn.includes(match[1])&&!/^ ADD \[idx_([a-z_]+)\] AS CONVERT\(nvarchar\(254\), JSON_VALUE\(\[data\], '\$\.\1'\)\) PERSISTED$/.test(match[2]))throw Error('The migration cannot alter an existing business table.');
 for(const match of sql.matchAll(/ALTER TABLE\s+(\S+)/gi))if(![...reviewed.tables,...indexOn].some(name=>match[1]==='[engage].['+name+']'))throw Error('The migration cannot alter an unapproved table.');
 for(const match of sql.matchAll(/(?:ALTER TABLE|ON) \[engage\]\.\[([^\]]+)\]/g))if(!reviewed.tables.includes(match[1])&&!indexOn.includes(match[1]))throw Error('The migration cannot alter an existing business table.');
 for(const match of sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?(?:CLUSTERED\s+|NONCLUSTERED\s+)?INDEX\s+\[([^\]]+)\]/gi))if(indexOn.length&&!(reviewed.indexes||[]).includes(match[1]))throw Error('The migration cannot create an unreviewed index.');
 return {file:reviewed.file,lock:reviewed.lock,tables:reviewed.tables,indexes:reviewed.indexes||[],sha256:entry.sha256,sql:text};
}
// migrations maps each reviewed file to its text. A lone `migration` is the 002 text, for callers that predate 003.
export function reviewDevPackage({sourceSchema,migration,migrations={},manifest}){
 if(manifest.version!==2||!Array.isArray(manifest.migrations)||manifest.migrations.length!==REVIEWED_MIGRATIONS.length)throw Error('Unrecognised Dev schema review manifest.');
 if(schemaHash(sourceSchema)!==manifest.sourceSchemaSha256)throw Error('The staged SQL schema differs from the reviewed release. Review schema differences before installing.');
 const texts={...(migration===undefined?{}:{[REVIEWED_MIGRATIONS[0].file]:migration}),...migrations};
 const reviewed=REVIEWED_MIGRATIONS.map((item,index)=>reviewMigration(item,manifest.migrations[index],texts[item.file]));
 return {sourceHash:manifest.sourceSchemaSha256,migrationHash:reviewed[0].sha256,migrations:reviewed,tables:ALL_FEATURE_TABLES};
}
export function reviewDevSchema(input){
 const result=reviewDevPackage(input),installedHash=schemaHash(input.installedSchema);
 if(!input.manifest.compatibleInstalledSchemas?.some(item=>item.sha256===installedHash))throw Error('The installed SQL schema is not a reviewed baseline. Installed schema SHA256: '+installedHash);
 return {...result,installedHash};
}
export async function readDevSchemaReview(packageRoot,appRoot,{allowDeferredRead=false,read=readFile}={}){
 const [sourceSchema,manifestText,...texts]=await Promise.all([
  read(path.join(packageRoot,'database/001-initial.sql'),'utf8'),read(path.join(packageRoot,'deploy/dev-schema-review.json'),'utf8'),
  ...REVIEWED_MIGRATIONS.map(item=>read(path.join(packageRoot,item.file),'utf8')),
 ]);
 const migrations=Object.fromEntries(REVIEWED_MIGRATIONS.map((item,index)=>[item.file,texts[index]]));
 const manifest=JSON.parse(manifestText),input={sourceSchema,migrations,manifest},review=reviewDevPackage(input);
 let installedSchema;try{installedSchema=await read(path.join(appRoot,'database/001-initial.sql'),'utf8');}
 catch(error){if(allowDeferredRead&&['EPERM','EACCES'].includes(error.code))return {...review,migration:texts[0],deferred:true};throw error;}
 return {...reviewDevSchema({...input,installedSchema}),migration:texts[0],deferred:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const result=await readDevSchemaReview(process.argv[2],process.argv[3],{allowDeferredRead:process.argv[4]==='--stage'});console.log(result.deferred?'Staged package schema and migrations verified. Installed-schema access is restricted; mandatory baseline review is deferred to the Administrator installer.':'Reviewed Dev schema: compatible baseline; '+result.migrations.length+' additive migrations for '+result.tables.length+' tables.');}catch(error){console.error(error.message);process.exitCode=1;}}
