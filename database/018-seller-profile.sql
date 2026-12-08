-- Reviewed Engage Dev addition (v0.7 "Your best seller", 2026.12.07). Creates only the table for the per-workspace
-- seller profile: style traits learned from the business's best salesperson (never facts), its draft and published
-- revisions and its latest evaluation scores. Existing tables and rows are untouched.
-- Rollback: database/rollback/018-seller-profile.sql (refuses to run while the table holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.SellerProfile',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[SellerProfile] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [status] AS JSON_VALUE([data], '$.status'),
 [revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.revision')),
 [traits] AS JSON_QUERY([data], '$.traits'),
 [source_counts] AS JSON_QUERY([data], '$.source_counts'),
 [eval_cases] AS JSON_QUERY([data], '$.eval_cases'),
 [evaluation] AS JSON_QUERY([data], '$.evaluation'),
 [seller_name] AS JSON_VALUE([data], '$.seller_name'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by'),
 [job_id] AS JSON_VALUE([data], '$.job_id'),
 [published_revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.published_revision')),
 [published_at] AS JSON_VALUE([data], '$.published_at'),
 [published_by] AS JSON_VALUE([data], '$.published_by'),
 [published_block] AS JSON_VALUE([data], '$.published_block'),
 [published_traits] AS JSON_QUERY([data], '$.published_traits'),
 [compiled_hash] AS JSON_VALUE([data], '$.compiled_hash')
 );
 CREATE INDEX [IX_SellerProfile_created] ON [engage].[SellerProfile] ([created_date]);
 ALTER TABLE [engage].[SellerProfile] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_SellerProfile_workspace_id] ON [engage].[SellerProfile] ([idx_workspace_id]);
END;
GO
