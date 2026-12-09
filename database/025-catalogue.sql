-- Reviewed Engage Dev addition (listings catalogue, 2026.12.09). Creates only the table for each workspace's listings
-- catalogue: the customer's own non-shop items (properties, vehicles, courses, rooms, holidays) that the assistant can
-- show to visitors as cards. Customer data, not visitor data. Existing tables and rows are untouched.
-- The feed settings live in the Workspace record's JSON (catalogue_feed), which needs no column on Dev.
-- Rollback: database/rollback/025-catalogue.sql (refuses to run while the table holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CatalogueItem',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CatalogueItem] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [title] AS JSON_VALUE([data], '$.title'),
 [url] AS JSON_VALUE([data], '$.url'),
 [image_url] AS JSON_VALUE([data], '$.image_url'),
 [price] AS TRY_CONVERT(float,JSON_VALUE([data], '$.price')),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [summary] AS JSON_VALUE([data], '$.summary'),
 [attributes] AS JSON_QUERY([data], '$.attributes'),
 [status] AS JSON_VALUE([data], '$.status'),
 [source] AS JSON_VALUE([data], '$.source'),
 [source_key] AS JSON_VALUE([data], '$.source_key'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_CatalogueItem_created] ON [engage].[CatalogueItem] ([created_date]);
 ALTER TABLE [engage].[CatalogueItem] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CatalogueItem_workspace_id] ON [engage].[CatalogueItem] ([idx_workspace_id]);
END;
GO
