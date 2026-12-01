-- Reviewed Engage Dev additions. Creates only the eight feature tables; existing tables and rows are untouched.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.AgentUsage',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[AgentUsage] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [provider] AS JSON_VALUE([data], '$.provider'),
 [model] AS JSON_VALUE([data], '$.model'),
 [operation] AS JSON_VALUE([data], '$.operation'),
 [input_tokens] AS TRY_CONVERT(float,JSON_VALUE([data], '$.input_tokens')),
 [output_tokens] AS TRY_CONVERT(float,JSON_VALUE([data], '$.output_tokens')),
 [cached_tokens] AS TRY_CONVERT(float,JSON_VALUE([data], '$.cached_tokens')),
 [total_tokens] AS TRY_CONVERT(float,JSON_VALUE([data], '$.total_tokens')),
 [tokens_reported] AS CASE JSON_VALUE([data], '$.tokens_reported') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [duration_seconds] AS TRY_CONVERT(float,JSON_VALUE([data], '$.duration_seconds')),
 [ended_at] AS JSON_VALUE([data], '$.ended_at'),
 [status] AS JSON_VALUE([data], '$.status'),
 [duration_reported] AS CASE JSON_VALUE([data], '$.duration_reported') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [connected_seconds] AS TRY_CONVERT(float,JSON_VALUE([data], '$.connected_seconds'))
 );
 CREATE INDEX [IX_AgentUsage_created] ON [engage].[AgentUsage] ([created_date]);
 ALTER TABLE [engage].[AgentUsage] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_AgentUsage_workspace_id] ON [engage].[AgentUsage] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.ArchiveAccessAudit',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ArchiveAccessAudit] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [archive_id] AS JSON_VALUE([data], '$.archive_id'),
 [actor] AS JSON_VALUE([data], '$.actor'),
 [purpose] AS JSON_VALUE([data], '$.purpose')
 );
 CREATE INDEX [IX_ArchiveAccessAudit_created] ON [engage].[ArchiveAccessAudit] ([created_date]);
 ALTER TABLE [engage].[ArchiveAccessAudit] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ArchiveAccessAudit_workspace_id] ON [engage].[ArchiveAccessAudit] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.CommercialRequest',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommercialRequest] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [details] AS JSON_VALUE([data], '$.details'),
 [status] AS JSON_VALUE([data], '$.status'),
 [submitted_by] AS JSON_VALUE([data], '$.submitted_by')
 );
 CREATE INDEX [IX_CommercialRequest_created] ON [engage].[CommercialRequest] ([created_date]);
 ALTER TABLE [engage].[CommercialRequest] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommercialRequest_workspace_id] ON [engage].[CommercialRequest] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.ConversationArchive',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ConversationArchive] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [expires_at] AS JSON_VALUE([data], '$.expires_at'),
 [archived_at] AS JSON_VALUE([data], '$.archived_at'),
 [ciphertext] AS JSON_VALUE([data], '$.ciphertext'),
 [encryption_version] AS JSON_VALUE([data], '$.encryption_version')
 );
 CREATE INDEX [IX_ConversationArchive_created] ON [engage].[ConversationArchive] ([created_date]);
 ALTER TABLE [engage].[ConversationArchive] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ConversationArchive_workspace_id] ON [engage].[ConversationArchive] ([idx_workspace_id]);
 ALTER TABLE [engage].[ConversationArchive] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_ConversationArchive_conversation_id] ON [engage].[ConversationArchive] ([idx_conversation_id]);
END;
GO
IF OBJECT_ID(N'engage.CustomerErasure',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CustomerErasure] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [tenant_key] AS JSON_VALUE([data], '$.tenant_key'),
 [status] AS JSON_VALUE([data], '$.status'),
 [scheduled_at] AS JSON_VALUE([data], '$.scheduled_at'),
 [completed_at] AS JSON_VALUE([data], '$.completed_at'),
 [file_keys] AS JSON_QUERY([data], '$.file_keys'),
 [error] AS JSON_VALUE([data], '$.error')
 );
 CREATE INDEX [IX_CustomerErasure_created] ON [engage].[CustomerErasure] ([created_date]);
END;
GO
IF OBJECT_ID(N'engage.IntegrationCatalog',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[IntegrationCatalog] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [key] AS JSON_VALUE([data], '$.key'),
 [name] AS JSON_VALUE([data], '$.name'),
 [category] AS JSON_VALUE([data], '$.category'),
 [description] AS JSON_VALUE([data], '$.description'),
 [published] AS CASE JSON_VALUE([data], '$.published') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [availability] AS JSON_VALUE([data], '$.availability'),
 [connection_type] AS JSON_VALUE([data], '$.connection_type'),
 [website_url] AS JSON_VALUE([data], '$.website_url'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_IntegrationCatalog_created] ON [engage].[IntegrationCatalog] ([created_date]);
END;
GO
IF OBJECT_ID(N'engage.IntegrationSuggestion',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[IntegrationSuggestion] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [name] AS JSON_VALUE([data], '$.name'),
 [website_url] AS JSON_VALUE([data], '$.website_url'),
 [reason] AS JSON_VALUE([data], '$.reason'),
 [status] AS JSON_VALUE([data], '$.status'),
 [submitted_by] AS JSON_VALUE([data], '$.submitted_by')
 );
 CREATE INDEX [IX_IntegrationSuggestion_created] ON [engage].[IntegrationSuggestion] ([created_date]);
 ALTER TABLE [engage].[IntegrationSuggestion] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_IntegrationSuggestion_workspace_id] ON [engage].[IntegrationSuggestion] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.UsageAlert',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[UsageAlert] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [cycle] AS JSON_VALUE([data], '$.cycle'),
 [threshold] AS TRY_CONVERT(float,JSON_VALUE([data], '$.threshold')),
 [status] AS JSON_VALUE([data], '$.status'),
 [sent_at] AS JSON_VALUE([data], '$.sent_at'),
 [error] AS JSON_VALUE([data], '$.error')
 );
 CREATE INDEX [IX_UsageAlert_created] ON [engage].[UsageAlert] ([created_date]);
 ALTER TABLE [engage].[UsageAlert] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_UsageAlert_workspace_id] ON [engage].[UsageAlert] ([idx_workspace_id]);
END;
GO
