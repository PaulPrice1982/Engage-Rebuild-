-- Reviewed Engage Dev addition (v0.7 handoff stream, 2026.12.07). Creates only the tables for live handover to a
-- person, team availability, team calendars and meeting routing, pipeline summaries and approved content emails.
-- Existing tables and rows are untouched. Webhook URLs are stored only as aes-256-gcm ciphertext, never as plain text.
-- Rollback: database/rollback/014-handoff.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ContentItem',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ContentItem] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [title] AS JSON_VALUE([data], '$.title'),
 [description] AS JSON_VALUE([data], '$.description'),
 [url] AS JSON_VALUE([data], '$.url'),
 [file_uri] AS JSON_VALUE([data], '$.file_uri'),
 [file_name] AS JSON_VALUE([data], '$.file_name'),
 [file_size] AS TRY_CONVERT(float,JSON_VALUE([data], '$.file_size')),
 [tags] AS JSON_QUERY([data], '$.tags'),
 [active] AS CASE JSON_VALUE([data], '$.active') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_ContentItem_created] ON [engage].[ContentItem] ([created_date]);
 ALTER TABLE [engage].[ContentItem] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ContentItem_workspace_id] ON [engage].[ContentItem] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.ContentSend',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ContentSend] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [lead_id] AS JSON_VALUE([data], '$.lead_id'),
 [content_id] AS JSON_VALUE([data], '$.content_id'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [title] AS JSON_VALUE([data], '$.title'),
 [recipient] AS JSON_VALUE([data], '$.recipient'),
 [visitor_key] AS JSON_VALUE([data], '$.visitor_key'),
 [status] AS JSON_VALUE([data], '$.status'),
 [consent_text] AS JSON_VALUE([data], '$.consent_text'),
 [sent_at] AS JSON_VALUE([data], '$.sent_at')
 );
 CREATE INDEX [IX_ContentSend_created] ON [engage].[ContentSend] ([created_date]);
 ALTER TABLE [engage].[ContentSend] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ContentSend_workspace_id] ON [engage].[ContentSend] ([idx_workspace_id]);
 ALTER TABLE [engage].[ContentSend] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_ContentSend_conversation_id] ON [engage].[ContentSend] ([idx_conversation_id]);
END;
GO
IF OBJECT_ID(N'engage.LiveHandover',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[LiveHandover] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [status] AS JSON_VALUE([data], '$.status'),
 [channel] AS JSON_VALUE([data], '$.channel'),
 [reason] AS JSON_VALUE([data], '$.reason'),
 [page_url] AS JSON_VALUE([data], '$.page_url'),
 [lead_id] AS JSON_VALUE([data], '$.lead_id'),
 [requested_at] AS JSON_VALUE([data], '$.requested_at'),
 [deadline_at] AS JSON_VALUE([data], '$.deadline_at'),
 [timeout_seconds] AS TRY_CONVERT(float,JSON_VALUE([data], '$.timeout_seconds')),
 [accepted_at] AS JSON_VALUE([data], '$.accepted_at'),
 [accepted_by] AS JSON_VALUE([data], '$.accepted_by'),
 [accepted_by_name] AS JSON_VALUE([data], '$.accepted_by_name'),
 [ended_at] AS JSON_VALUE([data], '$.ended_at'),
 [ended_by] AS JSON_VALUE([data], '$.ended_by'),
 [end_reason] AS JSON_VALUE([data], '$.end_reason'),
 [alerts] AS JSON_QUERY([data], '$.alerts'),
 [last_visitor_at] AS JSON_VALUE([data], '$.last_visitor_at'),
 [last_person_at] AS JSON_VALUE([data], '$.last_person_at'),
 [person_message_count] AS TRY_CONVERT(float,JSON_VALUE([data], '$.person_message_count'))
 );
 CREATE INDEX [IX_LiveHandover_created] ON [engage].[LiveHandover] ([created_date]);
 ALTER TABLE [engage].[LiveHandover] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_LiveHandover_workspace_id] ON [engage].[LiveHandover] ([idx_workspace_id]);
 ALTER TABLE [engage].[LiveHandover] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_LiveHandover_conversation_id] ON [engage].[LiveHandover] ([idx_conversation_id]);
END;
GO
IF OBJECT_ID(N'engage.LiveHandoverSettings',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[LiveHandoverSettings] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [enabled] AS CASE JSON_VALUE([data], '$.enabled') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [timeout_seconds] AS TRY_CONVERT(float,JSON_VALUE([data], '$.timeout_seconds')),
 [email_alerts] AS CASE JSON_VALUE([data], '$.email_alerts') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [sound] AS CASE JSON_VALUE([data], '$.sound') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [teams_webhook_secret] AS JSON_VALUE([data], '$.teams_webhook_secret'),
 [teams_webhook_hint] AS JSON_VALUE([data], '$.teams_webhook_hint'),
 [slack_webhook_secret] AS JSON_VALUE([data], '$.slack_webhook_secret'),
 [slack_webhook_hint] AS JSON_VALUE([data], '$.slack_webhook_hint'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_LiveHandoverSettings_created] ON [engage].[LiveHandoverSettings] ([created_date]);
 ALTER TABLE [engage].[LiveHandoverSettings] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_LiveHandoverSettings_workspace_id] ON [engage].[LiveHandoverSettings] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.PipelineEvent',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[PipelineEvent] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [visitor_key] AS JSON_VALUE([data], '$.visitor_key'),
 [day] AS JSON_VALUE([data], '$.day'),
 [page_url] AS JSON_VALUE([data], '$.page_url'),
 [channel] AS JSON_VALUE([data], '$.channel')
 );
 CREATE INDEX [IX_PipelineEvent_created] ON [engage].[PipelineEvent] ([created_date]);
 ALTER TABLE [engage].[PipelineEvent] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_PipelineEvent_workspace_id] ON [engage].[PipelineEvent] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.PipelineSummary',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[PipelineSummary] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [computed_at] AS JSON_VALUE([data], '$.computed_at'),
 [cube] AS JSON_QUERY([data], '$.cube'),
 [meetings] AS JSON_QUERY([data], '$.meetings'),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [average_deal_value] AS TRY_CONVERT(float,JSON_VALUE([data], '$.average_deal_value')),
 [source_counts] AS JSON_QUERY([data], '$.source_counts')
 );
 CREATE INDEX [IX_PipelineSummary_created] ON [engage].[PipelineSummary] ([created_date]);
 ALTER TABLE [engage].[PipelineSummary] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_PipelineSummary_workspace_id] ON [engage].[PipelineSummary] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.TeamAvailability',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[TeamAvailability] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [email] AS JSON_VALUE([data], '$.email'),
 [name] AS JSON_VALUE([data], '$.name'),
 [status] AS JSON_VALUE([data], '$.status'),
 [last_seen_at] AS JSON_VALUE([data], '$.last_seen_at'),
 [updated_at] AS JSON_VALUE([data], '$.updated_at')
 );
 CREATE INDEX [IX_TeamAvailability_created] ON [engage].[TeamAvailability] ([created_date]);
 ALTER TABLE [engage].[TeamAvailability] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_TeamAvailability_workspace_id] ON [engage].[TeamAvailability] ([idx_workspace_id]);
 ALTER TABLE [engage].[TeamAvailability] ADD [idx_email] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.email')) PERSISTED;
 CREATE INDEX [IX_TeamAvailability_email] ON [engage].[TeamAvailability] ([idx_email]);
END;
GO
IF OBJECT_ID(N'engage.TeamPerson',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[TeamPerson] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [name] AS JSON_VALUE([data], '$.name'),
 [email] AS JSON_VALUE([data], '$.email'),
 [user_email] AS JSON_VALUE([data], '$.user_email'),
 [active] AS CASE JSON_VALUE([data], '$.active') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [timezone] AS JSON_VALUE([data], '$.timezone'),
 [hours] AS JSON_QUERY([data], '$.hours'),
 [services] AS JSON_QUERY([data], '$.services'),
 [calendar] AS JSON_VALUE([data], '$.calendar'),
 [calendar_provider] AS JSON_VALUE([data], '$.calendar_provider'),
 [calendar_account_id] AS JSON_VALUE([data], '$.calendar_account_id'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_TeamPerson_created] ON [engage].[TeamPerson] ([created_date]);
 ALTER TABLE [engage].[TeamPerson] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_TeamPerson_workspace_id] ON [engage].[TeamPerson] ([idx_workspace_id]);
 ALTER TABLE [engage].[TeamPerson] ADD [idx_email] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.email')) PERSISTED;
 CREATE INDEX [IX_TeamPerson_email] ON [engage].[TeamPerson] ([idx_email]);
END;
GO
IF OBJECT_ID(N'engage.TeamRouting',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[TeamRouting] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [enabled] AS CASE JSON_VALUE([data], '$.enabled') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [rules] AS JSON_QUERY([data], '$.rules'),
 [fallback] AS JSON_VALUE([data], '$.fallback'),
 [cursors] AS JSON_QUERY([data], '$.cursors'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_TeamRouting_created] ON [engage].[TeamRouting] ([created_date]);
 ALTER TABLE [engage].[TeamRouting] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_TeamRouting_workspace_id] ON [engage].[TeamRouting] ([idx_workspace_id]);
END;
GO
