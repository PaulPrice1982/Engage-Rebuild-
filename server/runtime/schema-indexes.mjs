// Lookup indexes that production must have, beyond the per-table indexes scripts/generate-schema.mjs writes inside each
// CREATE TABLE. Production runs only database/001-initial.sql, so the generator appends these to 001 as guarded
// batches after every table: a fresh database and an existing one both end up with them, and running 001 again is a
// no-op. Dev receives the same statements through the reviewed numbered migration named in `migration`
// (tests/sql/dev-upgrade.test.ts checks every batch below appears in that file, word for word, and in 001).
// Each entry is one index; `column` (optional) is the indexed JSON lookup column it needs, of the database/001 form.
// Adding an index: add it here, add the same batches to a new numbered migration, list both in
// server/runtime/dev-schema-review.mjs, then follow docs/SQLSERVER-SCHEMA.md.
export const SCHEMA_INDEXES=[
 {migration:'database/022-scale-indexes.sql',table:'BackgroundJob',name:'IX_BackgroundJob_status',column:'status',keys:['idx_status','created_date']},
 {migration:'database/022-scale-indexes.sql',table:'PilotSettings',name:'IX_PilotSettings_name',column:'name',keys:['idx_name']},
 {migration:'database/022-scale-indexes.sql',table:'OperationsSnapshot',name:'IX_OperationsSnapshot_scope',column:'scope',keys:['idx_scope']},
 {migration:'database/022-scale-indexes.sql',table:'Message',name:'IX_Message_workspace_created',keys:['idx_workspace_id','created_date']},
 {migration:'database/022-scale-indexes.sql',table:'Conversation',name:'IX_Conversation_workspace_created',keys:['idx_workspace_id','created_date']},
 {migration:'database/022-scale-indexes.sql',table:'AgentUsage',name:'IX_AgentUsage_workspace_created',keys:['idx_workspace_id','created_date']},
 {migration:'database/024-voice-capacity.sql',table:'ProcessLease',name:'IX_ProcessLease_name',column:'name',keys:['idx_name']},
];
// The marker line after which database/001-initial.sql holds only these index batches. Installers run the batches
// before it in one transaction and each batch after it in its own short transaction, so building an index on a busy
// table never holds the table-creation transaction (or another index's locks) open.
export const INDEX_SECTION_MARKER='-- engage:index-batches';
// The guarded batches (without GO) for one index: the lookup column first when it needs one, then the index.
export function indexBatches({table,name,column,keys}){
 const out=[];
 if(column)out.push("IF COL_LENGTH(N'engage."+table+"',N'idx_"+column+"') IS NULL\n ALTER TABLE [engage].["+table+"] ADD [idx_"+column+"] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$."+column+"')) PERSISTED;");
 out.push("IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'"+name+"' AND object_id=OBJECT_ID(N'engage."+table+"'))\n CREATE INDEX ["+name+"] ON [engage].["+table+"] ("+keys.map(key=>'['+key+']').join(',')+");");
 return out;
}
// Splits a schema script at GO lines and at the index-section marker: {tables:[...batches], indexes:[...batches]}.
export function splitSchemaScript(script){
 const text=String(script).replaceAll('\r\n','\n'),at=text.indexOf('\n'+INDEX_SECTION_MARKER);
 const batches=part=>part.split(/^GO\s*$/mi).filter(batch=>batch.replace(/--[^\n]*/g,'').trim());
 return at<0?{tables:batches(text),indexes:[]}:{tables:batches(text.slice(0,at)),indexes:batches(text.slice(at))};
}
