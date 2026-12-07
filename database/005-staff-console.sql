-- Reviewed Engage Dev addition (v0.7 staff console, 2026.12.07). Creates only the tables for the customer company
-- record (CustomerProfile), staff-only customer notes (StaffNote) and the hash-chained staff audit log (StaffAuditEvent).
-- Existing tables and rows are untouched.
-- Rollback: database/rollback/005-staff-console.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CustomerProfile',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CustomerProfile] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [legal_name] AS JSON_VALUE([data], '$.legal_name'),
 [trading_name] AS JSON_VALUE([data], '$.trading_name'),
 [company_number] AS JSON_VALUE([data], '$.company_number'),
 [vat_number] AS JSON_VALUE([data], '$.vat_number'),
 [registered_address] AS JSON_QUERY([data], '$.registered_address'),
 [billing_address] AS JSON_QUERY([data], '$.billing_address'),
 [billing_contact] AS JSON_QUERY([data], '$.billing_contact'),
 [website] AS JSON_VALUE([data], '$.website'),
 [sector] AS JSON_VALUE([data], '$.sector'),
 [company_size] AS JSON_VALUE([data], '$.company_size'),
 [account_manager] AS JSON_VALUE([data], '$.account_manager'),
 [tags] AS JSON_QUERY([data], '$.tags'),
 [lifecycle_stage] AS JSON_VALUE([data], '$.lifecycle_stage'),
 [lifecycle_history] AS JSON_QUERY([data], '$.lifecycle_history'),
 [region] AS JSON_VALUE([data], '$.region'),
 [revision] AS TRY_CONVERT(float,JSON_VALUE([data], '$.revision')),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_CustomerProfile_created] ON [engage].[CustomerProfile] ([created_date]);
 ALTER TABLE [engage].[CustomerProfile] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CustomerProfile_workspace_id] ON [engage].[CustomerProfile] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.StaffAuditEvent',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[StaffAuditEvent] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [actor] AS JSON_VALUE([data], '$.actor'),
 [action] AS JSON_VALUE([data], '$.action'),
 [detail] AS JSON_VALUE([data], '$.detail'),
 [reason] AS JSON_VALUE([data], '$.reason'),
 [at] AS JSON_VALUE([data], '$.at'),
 [prev_hash] AS JSON_VALUE([data], '$.prev_hash'),
 [hash] AS JSON_VALUE([data], '$.hash')
 );
 CREATE INDEX [IX_StaffAuditEvent_created] ON [engage].[StaffAuditEvent] ([created_date]);
 ALTER TABLE [engage].[StaffAuditEvent] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_StaffAuditEvent_workspace_id] ON [engage].[StaffAuditEvent] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.StaffNote',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[StaffNote] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [author] AS JSON_VALUE([data], '$.author'),
 [body] AS JSON_VALUE([data], '$.body'),
 [pinned] AS CASE JSON_VALUE([data], '$.pinned') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [pinned_by] AS JSON_VALUE([data], '$.pinned_by'),
 [edited_at] AS JSON_VALUE([data], '$.edited_at')
 );
 CREATE INDEX [IX_StaffNote_created] ON [engage].[StaffNote] ([created_date]);
 ALTER TABLE [engage].[StaffNote] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_StaffNote_workspace_id] ON [engage].[StaffNote] ([idx_workspace_id]);
END;
GO
