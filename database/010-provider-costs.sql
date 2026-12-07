-- Reviewed Engage Dev addition (v0.7 provider cost, 2026.12.07). Creates only the tables for the staff-maintained
-- provider rate table, the imported daily OpenAI organisation costs and the import run log. Existing tables and rows
-- are untouched. The workspace's openai_project_id lives in the existing Workspace JSON document (no column change).
-- Rollback: database/rollback/010-provider-costs.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ProviderCostDaily',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ProviderCostDaily] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [key] AS JSON_VALUE([data], '$.key'),
 [provider] AS JSON_VALUE([data], '$.provider'),
 [date] AS JSON_VALUE([data], '$.date'),
 [project_id] AS JSON_VALUE([data], '$.project_id'),
 [line_item] AS JSON_VALUE([data], '$.line_item'),
 [amount] AS TRY_CONVERT(float,JSON_VALUE([data], '$.amount')),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [imported_at] AS JSON_VALUE([data], '$.imported_at')
 );
 CREATE INDEX [IX_ProviderCostDaily_created] ON [engage].[ProviderCostDaily] ([created_date]);
 ALTER TABLE [engage].[ProviderCostDaily] ADD [idx_date] AS CONVERT(nvarchar(10), JSON_VALUE([data], '$.date')) PERSISTED;
 CREATE INDEX [IX_ProviderCostDaily_date] ON [engage].[ProviderCostDaily] ([idx_date]);
END;
GO
IF OBJECT_ID(N'engage.ProviderCostImport',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ProviderCostImport] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [provider] AS JSON_VALUE([data], '$.provider'),
 [status] AS JSON_VALUE([data], '$.status'),
 [started_at] AS JSON_VALUE([data], '$.started_at'),
 [finished_at] AS JSON_VALUE([data], '$.finished_at'),
 [from_date] AS JSON_VALUE([data], '$.from_date'),
 [to_date] AS JSON_VALUE([data], '$.to_date'),
 [buckets] AS TRY_CONVERT(float,JSON_VALUE([data], '$.buckets')),
 [rows] AS TRY_CONVERT(float,JSON_VALUE([data], '$.rows')),
 [trigger] AS JSON_VALUE([data], '$.trigger'),
 [error] AS JSON_VALUE([data], '$.error')
 );
 CREATE INDEX [IX_ProviderCostImport_created] ON [engage].[ProviderCostImport] ([created_date]);
END;
GO
IF OBJECT_ID(N'engage.ProviderRate',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[ProviderRate] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [provider] AS JSON_VALUE([data], '$.provider'),
 [model] AS JSON_VALUE([data], '$.model'),
 [unit] AS JSON_VALUE([data], '$.unit'),
 [rate_usd] AS TRY_CONVERT(float,JSON_VALUE([data], '$.rate_usd')),
 [valid_from] AS JSON_VALUE([data], '$.valid_from'),
 [min_input_tokens] AS TRY_CONVERT(float,JSON_VALUE([data], '$.min_input_tokens')),
 [source] AS JSON_VALUE([data], '$.source'),
 [note] AS JSON_VALUE([data], '$.note'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_ProviderRate_created] ON [engage].[ProviderRate] ([created_date]);
END;
GO
