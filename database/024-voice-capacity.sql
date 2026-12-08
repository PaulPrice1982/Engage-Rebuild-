-- Reviewed Engage Dev addition (v0.7 limits, 2026.12.08). Index-only: adds one indexed lookup column and one index to
-- ProcessLease, so that starting a voice call (which counts every open call on the platform inside one short lock)
-- seeks the voice leases by name instead of reading every lease row's JSON. Creates no table; changes no row and no
-- existing column.
-- The lookup column is the same kind as database/001's and 022's: CONVERT(nvarchar(254), JSON_VALUE(...)) PERSISTED.
-- ProcessLease is small (expired leases are pruned every maintenance run), so building the index is quick.
-- Rollback: database/rollback/024-voice-capacity.sql (drops only this index and lookup column; no data is lost).
SET XACT_ABORT ON;
GO
IF COL_LENGTH(N'engage.ProcessLease',N'idx_name') IS NULL
 ALTER TABLE [engage].[ProcessLease] ADD [idx_name] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.name')) PERSISTED;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name=N'IX_ProcessLease_name' AND object_id=OBJECT_ID(N'engage.ProcessLease'))
 CREATE INDEX [IX_ProcessLease_name] ON [engage].[ProcessLease] ([idx_name]);
GO
