-- Reviewed Engage Dev addition (v0.7 masterreq, 07/12/2026). Creates only the ConversationAuditEvent table: one row per
-- decision the server made on a visitor's behalf (policy pack and version, source IDs, action, reason, consent, time and
-- outcome), for complaint reconstruction (Master Requirements REG-06). Existing tables and rows are untouched.
-- Rollback: database/rollback/012-conversation-audit.sql (refuses to run while the table holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ConversationAuditEvent',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ConversationAuditEvent] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [at] AS JSON_VALUE([data], '$.at'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [action] AS JSON_VALUE([data], '$.action'),
 [reason] AS JSON_VALUE([data], '$.reason'),
 [outcome] AS JSON_VALUE([data], '$.outcome'),
 [policy_id] AS JSON_VALUE([data], '$.policy_id'),
 [policy_version] AS JSON_VALUE([data], '$.policy_version'),
 [source_ids] AS JSON_QUERY([data], '$.source_ids'),
 [consent] AS JSON_QUERY([data], '$.consent'),
 [actor] AS JSON_VALUE([data], '$.actor'),
 [detail] AS JSON_VALUE([data], '$.detail')
 );
 CREATE INDEX [IX_ConversationAuditEvent_created] ON [engage].[ConversationAuditEvent] ([created_date]);
 ALTER TABLE [engage].[ConversationAuditEvent] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ConversationAuditEvent_workspace_id] ON [engage].[ConversationAuditEvent] ([idx_workspace_id]);
 ALTER TABLE [engage].[ConversationAuditEvent] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_ConversationAuditEvent_conversation_id] ON [engage].[ConversationAuditEvent] ([idx_conversation_id]);
END;
GO
