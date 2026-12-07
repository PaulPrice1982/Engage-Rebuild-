-- Reviewed Engage Dev addition (v0.7 Detent Actions, 2026.12.07). Creates only the tables for customer-configured
-- Detent Actions, their connected MCP servers, their run history and the per-workspace plan limit. Existing tables
-- and rows are untouched. Secrets are stored only as AES-256-GCM ciphertext in secret_ciphertext.
-- Rollback: database/rollback/016-detent-actions.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.DetentAction',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[DetentAction] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [name] AS JSON_VALUE([data], '$.name'),
 [tool_name] AS JSON_VALUE([data], '$.tool_name'),
 [when_to_use] AS JSON_VALUE([data], '$.when_to_use'),
 [what_it_does] AS JSON_VALUE([data], '$.what_it_does'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [inputs] AS JSON_QUERY([data], '$.inputs'),
 [config] AS JSON_QUERY([data], '$.config'),
 [secret_ciphertext] AS JSON_VALUE([data], '$.secret_ciphertext'),
 [has_secret] AS CASE JSON_VALUE([data], '$.has_secret') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [say_success] AS JSON_VALUE([data], '$.say_success'),
 [say_failure] AS JSON_VALUE([data], '$.say_failure'),
 [say_waiting] AS JSON_VALUE([data], '$.say_waiting'),
 [confirm_required] AS CASE JSON_VALUE([data], '$.confirm_required') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [enabled] AS CASE JSON_VALUE([data], '$.enabled') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.revision')),
 [updated_by] AS JSON_VALUE([data], '$.updated_by'),
 [last_run_at] AS JSON_VALUE([data], '$.last_run_at'),
 [last_status] AS JSON_VALUE([data], '$.last_status')
 );
 CREATE INDEX [IX_DetentAction_created] ON [engage].[DetentAction] ([created_date]);
 ALTER TABLE [engage].[DetentAction] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_DetentAction_workspace_id] ON [engage].[DetentAction] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.DetentActionPolicy',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[DetentActionPolicy] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [max_actions] AS TRY_CONVERT(float,JSON_VALUE([data], '$.max_actions')),
 [per_visitor_per_hour] AS TRY_CONVERT(float,JSON_VALUE([data], '$.per_visitor_per_hour')),
 [per_workspace_per_hour] AS TRY_CONVERT(float,JSON_VALUE([data], '$.per_workspace_per_hour')),
 [updated_by] AS JSON_VALUE([data], '$.updated_by'),
 [updated_at] AS JSON_VALUE([data], '$.updated_at')
 );
 CREATE INDEX [IX_DetentActionPolicy_created] ON [engage].[DetentActionPolicy] ([created_date]);
 ALTER TABLE [engage].[DetentActionPolicy] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_DetentActionPolicy_workspace_id] ON [engage].[DetentActionPolicy] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.DetentActionRun',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[DetentActionRun] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [action_id] AS JSON_VALUE([data], '$.action_id'),
 [action_name] AS JSON_VALUE([data], '$.action_name'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [visitor_key] AS JSON_VALUE([data], '$.visitor_key'),
 [channel] AS JSON_VALUE([data], '$.channel'),
 [status] AS JSON_VALUE([data], '$.status'),
 [test] AS CASE JSON_VALUE([data], '$.test') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [idempotency_key] AS JSON_VALUE([data], '$.idempotency_key'),
 [args_hash] AS JSON_VALUE([data], '$.args_hash'),
 [args_redacted] AS JSON_QUERY([data], '$.args_redacted'),
 [request_summary] AS JSON_QUERY([data], '$.request_summary'),
 [response_summary] AS JSON_QUERY([data], '$.response_summary'),
 [say] AS JSON_VALUE([data], '$.say'),
 [error_code] AS JSON_VALUE([data], '$.error_code'),
 [http_status] AS TRY_CONVERT(float,JSON_VALUE([data], '$.http_status')),
 [duration_ms] AS TRY_CONVERT(float,JSON_VALUE([data], '$.duration_ms')),
 [proposed_message_id] AS JSON_VALUE([data], '$.proposed_message_id'),
 [confirmed_message_id] AS JSON_VALUE([data], '$.confirmed_message_id'),
 [started_at] AS JSON_VALUE([data], '$.started_at'),
 [finished_at] AS JSON_VALUE([data], '$.finished_at'),
 [actor] AS JSON_VALUE([data], '$.actor')
 );
 CREATE INDEX [IX_DetentActionRun_created] ON [engage].[DetentActionRun] ([created_date]);
 ALTER TABLE [engage].[DetentActionRun] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_DetentActionRun_workspace_id] ON [engage].[DetentActionRun] ([idx_workspace_id]);
 ALTER TABLE [engage].[DetentActionRun] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_DetentActionRun_conversation_id] ON [engage].[DetentActionRun] ([idx_conversation_id]);
END;
GO
IF OBJECT_ID(N'engage.DetentActionServer',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[DetentActionServer] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [name] AS JSON_VALUE([data], '$.name'),
 [url] AS JSON_VALUE([data], '$.url'),
 [host] AS JSON_VALUE([data], '$.host'),
 [auth_header_name] AS JSON_VALUE([data], '$.auth_header_name'),
 [secret_ciphertext] AS JSON_VALUE([data], '$.secret_ciphertext'),
 [has_secret] AS CASE JSON_VALUE([data], '$.has_secret') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [tools] AS JSON_QUERY([data], '$.tools'),
 [listed_at] AS JSON_VALUE([data], '$.listed_at'),
 [status] AS JSON_VALUE([data], '$.status'),
 [last_error] AS JSON_VALUE([data], '$.last_error'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_DetentActionServer_created] ON [engage].[DetentActionServer] ([created_date]);
 ALTER TABLE [engage].[DetentActionServer] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_DetentActionServer_workspace_id] ON [engage].[DetentActionServer] ([idx_workspace_id]);
END;
GO
