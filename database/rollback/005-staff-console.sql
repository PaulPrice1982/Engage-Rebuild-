-- Rollback for database/005-staff-console.sql. Run only after the staff console release is rolled back.
-- Refuses to drop a table that holds rows, so company records, staff notes and the audit trail are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CustomerProfile',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CustomerProfile]) THROW 50002,'engage.CustomerProfile holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CustomerProfile];
END;
GO
IF OBJECT_ID(N'engage.StaffAuditEvent',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[StaffAuditEvent]) THROW 50002,'engage.StaffAuditEvent holds rows; export them before rollback.',1;
 DROP TABLE [engage].[StaffAuditEvent];
END;
GO
IF OBJECT_ID(N'engage.StaffNote',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[StaffNote]) THROW 50002,'engage.StaffNote holds rows; export them before rollback.',1;
 DROP TABLE [engage].[StaffNote];
END;
GO
