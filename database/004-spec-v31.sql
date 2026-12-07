-- Reviewed Engage Dev addition (spec v3.1, 2026.12.07). Creates only the tables for durable background jobs,
-- shared rate counters, process leases, idempotent requests, conversation proposals and the archive of retired
-- behaviour guidance. Existing tables and rows are untouched.
-- Rollback: database/rollback/004-spec-v31.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.BackgroundJob',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[BackgroundJob] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [type] AS JSON_VALUE([data], '$.type'),
 [status] AS JSON_VALUE([data], '$.status'),
 [stage] AS JSON_VALUE([data], '$.stage'),
 [files] AS JSON_QUERY([data], '$.files'),
 [counts] AS JSON_QUERY([data], '$.counts'),
 [progress] AS JSON_QUERY([data], '$.progress'),
 [attempts] AS TRY_CONVERT(float,JSON_VALUE([data], '$.attempts')),
 [max_attempts] AS TRY_CONVERT(float,JSON_VALUE([data], '$.max_attempts')),
 [lease_owner] AS JSON_VALUE([data], '$.lease_owner'),
 [lease_expires_at] AS JSON_VALUE([data], '$.lease_expires_at'),
 [heartbeat_at] AS JSON_VALUE([data], '$.heartbeat_at'),
 [request_id] AS JSON_VALUE([data], '$.request_id'),
 [idempotency_key] AS JSON_VALUE([data], '$.idempotency_key'),
 [requested_by] AS JSON_VALUE([data], '$.requested_by'),
 [started_at] AS JSON_VALUE([data], '$.started_at'),
 [finished_at] AS JSON_VALUE([data], '$.finished_at'),
 [queued_at] AS JSON_VALUE([data], '$.queued_at'),
 [error] AS JSON_VALUE([data], '$.error'),
 [result] AS JSON_QUERY([data], '$.result'),
 [payload] AS JSON_QUERY([data], '$.payload'),
 [checkpoint] AS JSON_QUERY([data], '$.checkpoint'),
 [priority] AS TRY_CONVERT(float,JSON_VALUE([data], '$.priority')),
 [events] AS JSON_QUERY([data], '$.events')
 );
 CREATE INDEX [IX_BackgroundJob_created] ON [engage].[BackgroundJob] ([created_date]);
 ALTER TABLE [engage].[BackgroundJob] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_BackgroundJob_workspace_id] ON [engage].[BackgroundJob] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.ConversationProposal',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ConversationProposal] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [agent_id] AS JSON_VALUE([data], '$.agent_id'),
 [type] AS JSON_VALUE([data], '$.type'),
 [canonical_intent] AS JSON_VALUE([data], '$.canonical_intent'),
 [intent_key] AS JSON_VALUE([data], '$.intent_key'),
 [title] AS JSON_VALUE([data], '$.title'),
 [aliases] AS JSON_QUERY([data], '$.aliases'),
 [category] AS JSON_VALUE([data], '$.category'),
 [evidence_refs] AS JSON_QUERY([data], '$.evidence_refs'),
 [excerpts] AS JSON_QUERY([data], '$.excerpts'),
 [distinct_count] AS TRY_CONVERT(float,JSON_VALUE([data], '$.distinct_count')),
 [sample_count] AS TRY_CONVERT(float,JSON_VALUE([data], '$.sample_count')),
 [unanswered_count] AS TRY_CONVERT(float,JSON_VALUE([data], '$.unanswered_count')),
 [date_range] AS JSON_QUERY([data], '$.date_range'),
 [transitions] AS JSON_QUERY([data], '$.transitions'),
 [proposed_answer] AS JSON_VALUE([data], '$.proposed_answer'),
 [answer_origin] AS JSON_VALUE([data], '$.answer_origin'),
 [graph_patch] AS JSON_QUERY([data], '$.graph_patch'),
 [knowledge_refs] AS JSON_QUERY([data], '$.knowledge_refs'),
 [evidence_fingerprint] AS JSON_VALUE([data], '$.evidence_fingerprint'),
 [missing_facts] AS JSON_QUERY([data], '$.missing_facts'),
 [supplied_facts] AS JSON_QUERY([data], '$.supplied_facts'),
 [ambiguities] AS JSON_QUERY([data], '$.ambiguities'),
 [status] AS JSON_VALUE([data], '$.status'),
 [base_revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.base_revision')),
 [revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.revision')),
 [reviewer] AS JSON_VALUE([data], '$.reviewer'),
 [reviewed_at] AS JSON_VALUE([data], '$.reviewed_at'),
 [accepted_reply] AS JSON_QUERY([data], '$.accepted_reply'),
 [draft_revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.draft_revision')),
 [idempotency_key] AS JSON_VALUE([data], '$.idempotency_key'),
 [analysis_run] AS JSON_VALUE([data], '$.analysis_run'),
 [evidence_hash] AS JSON_VALUE([data], '$.evidence_hash'),
 [rank] AS TRY_CONVERT(float,JSON_VALUE([data], '$.rank')),
 [last_seen_at] AS JSON_VALUE([data], '$.last_seen_at'),
 [first_seen_at] AS JSON_VALUE([data], '$.first_seen_at'),
 [audit] AS JSON_QUERY([data], '$.audit'),
 [renewal_reason] AS JSON_VALUE([data], '$.renewal_reason'),
 [source] AS JSON_VALUE([data], '$.source')
 );
 CREATE INDEX [IX_ConversationProposal_created] ON [engage].[ConversationProposal] ([created_date]);
 ALTER TABLE [engage].[ConversationProposal] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ConversationProposal_workspace_id] ON [engage].[ConversationProposal] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.GuidanceArchive',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[GuidanceArchive] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [record_type] AS JSON_VALUE([data], '$.record_type'),
 [record_id] AS JSON_VALUE([data], '$.record_id'),
 [record] AS JSON_QUERY([data], '$.record'),
 [classification] AS JSON_VALUE([data], '$.classification'),
 [classification_reason] AS JSON_VALUE([data], '$.classification_reason'),
 [replacement] AS JSON_QUERY([data], '$.replacement'),
 [migration_run] AS JSON_VALUE([data], '$.migration_run'),
 [archived_at] AS JSON_VALUE([data], '$.archived_at'),
 [archived_by] AS JSON_VALUE([data], '$.archived_by'),
 [restored_at] AS JSON_VALUE([data], '$.restored_at')
 );
 CREATE INDEX [IX_GuidanceArchive_created] ON [engage].[GuidanceArchive] ([created_date]);
 ALTER TABLE [engage].[GuidanceArchive] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_GuidanceArchive_workspace_id] ON [engage].[GuidanceArchive] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.IdempotencyRecord',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[IdempotencyRecord] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [operation] AS JSON_VALUE([data], '$.operation'),
 [key] AS JSON_VALUE([data], '$.key'),
 [status] AS JSON_VALUE([data], '$.status'),
 [response] AS JSON_VALUE([data], '$.response'),
 [http_status] AS TRY_CONVERT(float,JSON_VALUE([data], '$.http_status')),
 [expires_at] AS JSON_VALUE([data], '$.expires_at')
 );
 CREATE INDEX [IX_IdempotencyRecord_created] ON [engage].[IdempotencyRecord] ([created_date]);
 ALTER TABLE [engage].[IdempotencyRecord] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_IdempotencyRecord_workspace_id] ON [engage].[IdempotencyRecord] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.ProcessLease',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ProcessLease] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [name] AS JSON_VALUE([data], '$.name'),
 [owner] AS JSON_VALUE([data], '$.owner'),
 [expires_at] AS JSON_VALUE([data], '$.expires_at'),
 [meta] AS JSON_QUERY([data], '$.meta')
 );
 CREATE INDEX [IX_ProcessLease_created] ON [engage].[ProcessLease] ([created_date]);
END;
GO
IF OBJECT_ID(N'engage.RateCounter',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[RateCounter] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [scope] AS JSON_VALUE([data], '$.scope'),
 [key_digest] AS JSON_VALUE([data], '$.key_digest'),
 [window] AS JSON_VALUE([data], '$.window'),
 [count] AS TRY_CONVERT(float,JSON_VALUE([data], '$.count')),
 [expires_at] AS JSON_VALUE([data], '$.expires_at')
 );
 CREATE INDEX [IX_RateCounter_created] ON [engage].[RateCounter] ([created_date]);
END;
