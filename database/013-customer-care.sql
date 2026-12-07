-- Reviewed Engage Dev addition (v0.7 staff console, 2026.12.07). Creates only the tables for the support queue,
-- the communications log, customer health scores, onboarding checklists and platform operations snapshots.
-- Existing tables and rows are untouched.
-- Rollback: database/rollback/013-customer-care.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CommunicationLog',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommunicationLog] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [recipient] AS JSON_VALUE([data], '$.recipient'),
 [template] AS JSON_VALUE([data], '$.template'),
 [category] AS JSON_VALUE([data], '$.category'),
 [subject] AS JSON_VALUE([data], '$.subject'),
 [status] AS JSON_VALUE([data], '$.status'),
 [error] AS JSON_VALUE([data], '$.error'),
 [sent_at] AS JSON_VALUE([data], '$.sent_at'),
 [related_id] AS JSON_VALUE([data], '$.related_id')
 );
 CREATE INDEX [IX_CommunicationLog_created] ON [engage].[CommunicationLog] ([created_date]);
 ALTER TABLE [engage].[CommunicationLog] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommunicationLog_workspace_id] ON [engage].[CommunicationLog] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.CustomerHealth',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CustomerHealth] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [score] AS TRY_CONVERT(float,JSON_VALUE([data], '$.score')),
 [rating] AS JSON_VALUE([data], '$.rating'),
 [reasons] AS JSON_QUERY([data], '$.reasons'),
 [signals] AS JSON_QUERY([data], '$.signals'),
 [computed_at] AS JSON_VALUE([data], '$.computed_at'),
 [computed_day] AS JSON_VALUE([data], '$.computed_day'),
 [history] AS JSON_QUERY([data], '$.history'),
 [at_risk_suggested] AS CASE JSON_VALUE([data], '$.at_risk_suggested') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [suggestion_dismissed_at] AS JSON_VALUE([data], '$.suggestion_dismissed_at'),
 [suggestion_dismissed_by] AS JSON_VALUE([data], '$.suggestion_dismissed_by')
 );
 CREATE INDEX [IX_CustomerHealth_created] ON [engage].[CustomerHealth] ([created_date]);
 ALTER TABLE [engage].[CustomerHealth] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CustomerHealth_workspace_id] ON [engage].[CustomerHealth] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.OnboardingChecklist',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[OnboardingChecklist] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [owner] AS JSON_VALUE([data], '$.owner'),
 [items] AS JSON_QUERY([data], '$.items'),
 [started_at] AS JSON_VALUE([data], '$.started_at'),
 [target_go_live] AS JSON_VALUE([data], '$.target_go_live'),
 [went_live_at] AS JSON_VALUE([data], '$.went_live_at')
 );
 CREATE INDEX [IX_OnboardingChecklist_created] ON [engage].[OnboardingChecklist] ([created_date]);
 ALTER TABLE [engage].[OnboardingChecklist] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_OnboardingChecklist_workspace_id] ON [engage].[OnboardingChecklist] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.OperationsSnapshot',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[OperationsSnapshot] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [scope] AS JSON_VALUE([data], '$.scope'),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [window_hours] AS TRY_CONVERT(float,JSON_VALUE([data], '$.window_hours')),
 [computed_at] AS JSON_VALUE([data], '$.computed_at'),
 [metrics] AS JSON_QUERY([data], '$.metrics'),
 [providers] AS JSON_QUERY([data], '$.providers'),
 [alerts] AS JSON_QUERY([data], '$.alerts'),
 [active_alerts] AS JSON_QUERY([data], '$.active_alerts'),
 [history] AS JSON_QUERY([data], '$.history')
 );
 CREATE INDEX [IX_OperationsSnapshot_created] ON [engage].[OperationsSnapshot] ([created_date]);
 ALTER TABLE [engage].[OperationsSnapshot] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_OperationsSnapshot_workspace_id] ON [engage].[OperationsSnapshot] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.SupportRequest',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[SupportRequest] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [reference] AS JSON_VALUE([data], '$.reference'),
 [subject] AS JSON_VALUE([data], '$.subject'),
 [description] AS JSON_VALUE([data], '$.description'),
 [category] AS JSON_VALUE([data], '$.category'),
 [severity] AS JSON_VALUE([data], '$.severity'),
 [status] AS JSON_VALUE([data], '$.status'),
 [raised_by] AS JSON_VALUE([data], '$.raised_by'),
 [assigned_to] AS JSON_VALUE([data], '$.assigned_to'),
 [screenshot_key] AS JSON_VALUE([data], '$.screenshot_key'),
 [messages] AS JSON_QUERY([data], '$.messages'),
 [first_response_due_at] AS JSON_VALUE([data], '$.first_response_due_at'),
 [resolution_due_at] AS JSON_VALUE([data], '$.resolution_due_at'),
 [first_response_at] AS JSON_VALUE([data], '$.first_response_at'),
 [resolved_at] AS JSON_VALUE([data], '$.resolved_at'),
 [closed_at] AS JSON_VALUE([data], '$.closed_at'),
 [reopened_at] AS JSON_VALUE([data], '$.reopened_at'),
 [reopen_count] AS TRY_CONVERT(float,JSON_VALUE([data], '$.reopen_count')),
 [last_activity_at] AS JSON_VALUE([data], '$.last_activity_at'),
 [awaiting] AS JSON_VALUE([data], '$.awaiting'),
 [first_response_warned_at] AS JSON_VALUE([data], '$.first_response_warned_at'),
 [first_response_breached_at] AS JSON_VALUE([data], '$.first_response_breached_at'),
 [resolution_breached_at] AS JSON_VALUE([data], '$.resolution_breached_at')
 );
 CREATE INDEX [IX_SupportRequest_created] ON [engage].[SupportRequest] ([created_date]);
 ALTER TABLE [engage].[SupportRequest] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_SupportRequest_workspace_id] ON [engage].[SupportRequest] ([idx_workspace_id]);
END;
