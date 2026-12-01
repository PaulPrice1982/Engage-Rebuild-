-- Reviewed Engage Dev addition (CH14, 2026.12.01v0.15). Creates only the TranscriptImport table and its indexes;
-- existing tables and rows are untouched. Transcript imports were previously held on the draft BDConfigVersion record.
-- Rollback: database/rollback/003-transcript-import.sql (refuses to run while the table holds imports).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.TranscriptImport',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[TranscriptImport] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [import_id] AS JSON_VALUE([data], '$.import_id'),
 [revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.revision')),
 [status] AS JSON_VALUE([data], '$.status'),
 [file_name] AS JSON_VALUE([data], '$.file_name'),
 [format] AS JSON_VALUE([data], '$.format'),
 [purpose] AS JSON_VALUE([data], '$.purpose'),
 [checksum] AS JSON_VALUE([data], '$.checksum'),
 [created_at] AS JSON_VALUE([data], '$.created_at'),
 [expires_at] AS JSON_VALUE([data], '$.expires_at'),
 [flags] AS JSON_QUERY([data], '$.flags'),
 [redaction] AS JSON_QUERY([data], '$.redaction'),
 [turns] AS JSON_QUERY([data], '$.turns'),
 [proposal] AS JSON_QUERY([data], '$.proposal'),
 [merged_items] AS JSON_QUERY([data], '$.merged_items'),
 [resolved_items] AS JSON_QUERY([data], '$.resolved_items'),
 [resolved_by] AS JSON_VALUE([data], '$.resolved_by')
 );
 CREATE INDEX [IX_TranscriptImport_created] ON [engage].[TranscriptImport] ([created_date]);
 ALTER TABLE [engage].[TranscriptImport] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_TranscriptImport_workspace_id] ON [engage].[TranscriptImport] ([idx_workspace_id]);
END;
GO
