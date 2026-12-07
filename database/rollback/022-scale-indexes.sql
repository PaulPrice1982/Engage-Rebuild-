-- Rollback for database/022-scale-indexes.sql. Index-only: removes the indexes and lookup columns it added. No row
-- or business column is touched, so it is safe to run with data present; lookups then read whole tables again.
SET XACT_ABORT ON;
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_AgentUsage_workspace_created' AND object_id=OBJECT_ID(N'engage.AgentUsage'))
 DROP INDEX [IX_AgentUsage_workspace_created] ON [engage].[AgentUsage];
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_Conversation_workspace_created' AND object_id=OBJECT_ID(N'engage.Conversation'))
 DROP INDEX [IX_Conversation_workspace_created] ON [engage].[Conversation];
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_Message_workspace_created' AND object_id=OBJECT_ID(N'engage.Message'))
 DROP INDEX [IX_Message_workspace_created] ON [engage].[Message];
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_OperationsSnapshot_scope' AND object_id=OBJECT_ID(N'engage.OperationsSnapshot'))
 DROP INDEX [IX_OperationsSnapshot_scope] ON [engage].[OperationsSnapshot];
GO
IF COL_LENGTH(N'engage.OperationsSnapshot',N'idx_scope') IS NOT NULL
 ALTER TABLE [engage].[OperationsSnapshot] DROP COLUMN [idx_scope];
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_PilotSettings_name' AND object_id=OBJECT_ID(N'engage.PilotSettings'))
 DROP INDEX [IX_PilotSettings_name] ON [engage].[PilotSettings];
GO
IF COL_LENGTH(N'engage.PilotSettings',N'idx_name') IS NOT NULL
 ALTER TABLE [engage].[PilotSettings] DROP COLUMN [idx_name];
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_BackgroundJob_status' AND object_id=OBJECT_ID(N'engage.BackgroundJob'))
 DROP INDEX [IX_BackgroundJob_status] ON [engage].[BackgroundJob];
GO
IF COL_LENGTH(N'engage.BackgroundJob',N'idx_status') IS NOT NULL
 ALTER TABLE [engage].[BackgroundJob] DROP COLUMN [idx_status];
GO
