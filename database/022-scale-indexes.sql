-- Reviewed Engage Dev addition (v0.7 scale, 2026.12.07). Index-only: adds three indexed lookup columns and three
-- composite indexes so that the lookups made on every visitor turn, every worker poll and every scheduled run seek an
-- index instead of reading every customer's rows. Creates no table; changes no row and no existing column.
--  - BackgroundJob.status (every worker lane polls about once a second for queued jobs)
--  - PilotSettings.name (platform settings and the platform kill switch)
--  - OperationsSnapshot.scope (one snapshot per customer, written every operations run)
--  - Message, Conversation and AgentUsage by customer and creation time (a customer's latest rows, and usage windows)
-- The lookup columns are the same kind as database/001's: CONVERT(nvarchar(254), JSON_VALUE(...)) PERSISTED. The three
-- tables they are added to are small (jobs are pruned, one settings row per name, one snapshot per customer). The
-- composite indexes use existing columns, so the large tables are not rewritten; building them reads each table once.
-- Rollback: database/rollback/022-scale-indexes.sql (drops only these indexes and lookup columns; no data is lost).
SET XACT_ABORT ON;
GO
IF COL_LENGTH(N'engage.BackgroundJob',N'idx_status') IS NULL
 ALTER TABLE [engage].[BackgroundJob] ADD [idx_status] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.status')) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_BackgroundJob_status' AND object_id=OBJECT_ID(N'engage.BackgroundJob'))
 CREATE INDEX [IX_BackgroundJob_status] ON [engage].[BackgroundJob] ([idx_status],[created_date]);
GO
IF COL_LENGTH(N'engage.PilotSettings',N'idx_name') IS NULL
 ALTER TABLE [engage].[PilotSettings] ADD [idx_name] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.name')) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_PilotSettings_name' AND object_id=OBJECT_ID(N'engage.PilotSettings'))
 CREATE INDEX [IX_PilotSettings_name] ON [engage].[PilotSettings] ([idx_name]);
GO
IF COL_LENGTH(N'engage.OperationsSnapshot',N'idx_scope') IS NULL
 ALTER TABLE [engage].[OperationsSnapshot] ADD [idx_scope] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.scope')) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_OperationsSnapshot_scope' AND object_id=OBJECT_ID(N'engage.OperationsSnapshot'))
 CREATE INDEX [IX_OperationsSnapshot_scope] ON [engage].[OperationsSnapshot] ([idx_scope]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_Message_workspace_created' AND object_id=OBJECT_ID(N'engage.Message'))
 CREATE INDEX [IX_Message_workspace_created] ON [engage].[Message] ([idx_workspace_id],[created_date]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_Conversation_workspace_created' AND object_id=OBJECT_ID(N'engage.Conversation'))
 CREATE INDEX [IX_Conversation_workspace_created] ON [engage].[Conversation] ([idx_workspace_id],[created_date]);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_AgentUsage_workspace_created' AND object_id=OBJECT_ID(N'engage.AgentUsage'))
 CREATE INDEX [IX_AgentUsage_workspace_created] ON [engage].[AgentUsage] ([idx_workspace_id],[created_date]);
GO
