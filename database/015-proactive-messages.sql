-- Reviewed Engage Dev addition (v0.7 proactive messages, 07/12/2026). Creates only the ProactiveMessage and ProactiveStat
-- tables and their indexes; existing tables and rows are untouched. ProactiveMessage holds the customer's proactive
-- message settings; ProactiveStat holds impression, open, reply and lead counts per message and A/B variant.
-- Rollback: database/rollback/015-proactive-messages.sql (refuses to run while either table holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ProactiveMessage',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ProactiveMessage] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [name] AS JSON_VALUE([data], '$.name'),
 [enabled] AS CASE JSON_VALUE([data], '$.enabled') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [priority] AS TRY_CONVERT(float,JSON_VALUE([data], '$.priority')),
 [text_a] AS JSON_VALUE([data], '$.text_a'),
 [text_b] AS JSON_VALUE([data], '$.text_b'),
 [ab_test] AS CASE JSON_VALUE([data], '$.ab_test') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [quick_replies] AS JSON_QUERY([data], '$.quick_replies'),
 [journey_route] AS JSON_VALUE([data], '$.journey_route'),
 [journey_label] AS JSON_VALUE([data], '$.journey_label'),
 [voice_invite] AS CASE JSON_VALUE([data], '$.voice_invite') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [match] AS JSON_VALUE([data], '$.match'),
 [conditions] AS JSON_QUERY([data], '$.conditions'),
 [once_per_visitor] AS CASE JSON_VALUE([data], '$.once_per_visitor') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [once_per_session] AS CASE JSON_VALUE([data], '$.once_per_session') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [cooldown_days] AS TRY_CONVERT(float,JSON_VALUE([data], '$.cooldown_days')),
 [template_key] AS JSON_VALUE([data], '$.template_key'),
 [revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.revision')),
 [updated_by] AS JSON_VALUE([data], '$.updated_by'),
 [updated_at] AS JSON_VALUE([data], '$.updated_at')
 );
 CREATE INDEX [IX_ProactiveMessage_created] ON [engage].[ProactiveMessage] ([created_date]);
 ALTER TABLE [engage].[ProactiveMessage] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ProactiveMessage_workspace_id] ON [engage].[ProactiveMessage] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.ProactiveStat',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ProactiveStat] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [message_id] AS JSON_VALUE([data], '$.message_id'),
 [variant] AS JSON_VALUE([data], '$.variant'),
 [impressions] AS TRY_CONVERT(float,JSON_VALUE([data], '$.impressions')),
 [opens] AS TRY_CONVERT(float,JSON_VALUE([data], '$.opens')),
 [replies] AS TRY_CONVERT(float,JSON_VALUE([data], '$.replies')),
 [leads] AS TRY_CONVERT(float,JSON_VALUE([data], '$.leads')),
 [updated_at] AS JSON_VALUE([data], '$.updated_at')
 );
 CREATE INDEX [IX_ProactiveStat_created] ON [engage].[ProactiveStat] ([created_date]);
 ALTER TABLE [engage].[ProactiveStat] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_ProactiveStat_workspace_id] ON [engage].[ProactiveStat] ([idx_workspace_id]);
END;
GO
