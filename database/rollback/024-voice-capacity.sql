-- Rollback for database/024-voice-capacity.sql. Index-only: removes the index and lookup column it added. No row or
-- business column is touched, so it is safe to run with data present; voice admission then reads every lease again.
SET XACT_ABORT ON;
GO
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_ProcessLease_name' AND object_id=OBJECT_ID(N'engage.ProcessLease'))
 DROP INDEX [IX_ProcessLease_name] ON [engage].[ProcessLease];
GO
IF COL_LENGTH(N'engage.ProcessLease',N'idx_name') IS NOT NULL
 ALTER TABLE [engage].[ProcessLease] DROP COLUMN [idx_name];
GO
