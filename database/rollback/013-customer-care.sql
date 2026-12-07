-- Rollback for database/013-customer-care.sql. Run only after the tables are empty.
-- Refuses to drop a table that holds rows, so support history and the communications log are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CommunicationLog',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommunicationLog]) THROW 50002,'engage.CommunicationLog holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommunicationLog];
END;
GO
IF OBJECT_ID(N'engage.CustomerHealth',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CustomerHealth]) THROW 50002,'engage.CustomerHealth holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CustomerHealth];
END;
GO
IF OBJECT_ID(N'engage.OnboardingChecklist',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[OnboardingChecklist]) THROW 50002,'engage.OnboardingChecklist holds rows; export them before rollback.',1;
 DROP TABLE [engage].[OnboardingChecklist];
END;
GO
IF OBJECT_ID(N'engage.OperationsSnapshot',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[OperationsSnapshot]) THROW 50002,'engage.OperationsSnapshot holds rows; export them before rollback.',1;
 DROP TABLE [engage].[OperationsSnapshot];
END;
GO
IF OBJECT_ID(N'engage.SupportRequest',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[SupportRequest]) THROW 50002,'engage.SupportRequest holds rows; export them before rollback.',1;
 DROP TABLE [engage].[SupportRequest];
END;
GO
