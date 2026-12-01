import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
export const FEATURE_TABLES=['AgentUsage','ArchiveAccessAudit','CommercialRequest','ConversationArchive','CustomerErasure','IntegrationCatalog','IntegrationSuggestion','UsageAlert'];
export const schemaHash=value=>createHash('sha256').update(String(value).replace(/^\uFEFF/,'').replaceAll('\r\n','\n').trim()+'\n').digest('hex');
export function reviewDevPackage({sourceSchema,migration,manifest}){
 if(manifest.version!==1||manifest.migrationFile!=='database/002-dev-knowledge-telemetry.sql')throw Error('Unrecognised Dev schema review manifest.');
 if(schemaHash(sourceSchema)!==manifest.sourceSchemaSha256)throw Error('The staged SQL schema differs from the reviewed release. Review schema differences before installing.');
 if(schemaHash(migration)!==manifest.migrationSha256)throw Error('The additive migration differs from its reviewed checksum.');
 if(JSON.stringify(manifest.tables)!==JSON.stringify(FEATURE_TABLES))throw Error('The migration table list is not approved.');
 const sql=migration.replace(/--[^\n]*/g,'');
 if(/\b(?:DROP|TRUNCATE|DELETE|UPDATE|MERGE|INSERT|GRANT|REVOKE|DENY|EXEC|EXECUTE|USE|BACKUP|RESTORE)\b/i.test(sql))throw Error('Only reviewed additive table creation is allowed.');
 if(/\b(?:CREATE|ALTER)\s+(?:DATABASE|SCHEMA|LOGIN|USER|PROCEDURE|FUNCTION|TRIGGER|VIEW)\b/i.test(sql))throw Error('The migration cannot change database or security configuration.');
 const created=[...sql.matchAll(/CREATE TABLE \[engage\]\.\[([^\]]+)\]/g)].map(match=>match[1]).sort();
 if(JSON.stringify(created)!==JSON.stringify(FEATURE_TABLES)||[...sql.matchAll(/\bCREATE\s+TABLE\b/gi)].length!==FEATURE_TABLES.length)throw Error('The migration must create only the eight reviewed feature tables.');
 for(const match of sql.matchAll(/ALTER TABLE\s+(\S+)/gi))if(!FEATURE_TABLES.some(name=>match[1]==='[engage].['+name+']'))throw Error('The migration cannot alter an unapproved table.');
 for(const match of sql.matchAll(/(?:ALTER TABLE|ON) \[engage\]\.\[([^\]]+)\]/g))if(!FEATURE_TABLES.includes(match[1]))throw Error('The migration cannot alter an existing business table.');
 return {sourceHash:manifest.sourceSchemaSha256,migrationHash:manifest.migrationSha256,tables:FEATURE_TABLES};
}
export function reviewDevSchema(input){
 const result=reviewDevPackage(input),installedHash=schemaHash(input.installedSchema);
 if(!input.manifest.compatibleInstalledSchemas?.some(item=>item.sha256===installedHash))throw Error('The installed SQL schema is not a reviewed baseline. Installed schema SHA256: '+installedHash);
 return {...result,installedHash};
}
export async function readDevSchemaReview(packageRoot,appRoot,{allowDeferredRead=false,read=readFile}={}){
 const [sourceSchema,migration,manifestText]=await Promise.all([
  read(path.join(packageRoot,'database/001-initial.sql'),'utf8'),read(path.join(packageRoot,'database/002-dev-knowledge-telemetry.sql'),'utf8'),read(path.join(packageRoot,'deploy/dev-schema-review.json'),'utf8'),
 ]);
 const manifest=JSON.parse(manifestText),input={sourceSchema,migration,manifest},review=reviewDevPackage(input);
 let installedSchema;try{installedSchema=await read(path.join(appRoot,'database/001-initial.sql'),'utf8');}
 catch(error){if(allowDeferredRead&&['EPERM','EACCES'].includes(error.code))return {...review,migration,deferred:true};throw error;}
 return {...reviewDevSchema({...input,installedSchema}),migration,deferred:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const result=await readDevSchemaReview(process.argv[2],process.argv[3],{allowDeferredRead:process.argv[4]==='--stage'});console.log(result.deferred?'Staged package schema and migration verified. Installed-schema access is restricted; mandatory baseline review is deferred to the Administrator installer.':'Reviewed Dev schema: compatible baseline; additive migration for '+result.tables.length+' tables.');}catch(error){console.error(error.message);process.exitCode=1;}}
