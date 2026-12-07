-- Rollback for database/007-billing.sql. Run only after the billing pages are withdrawn and the tables are empty.
-- Refuses to drop a table that holds rows, so plans, subscriptions and usage summaries are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CustomerSubscription',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CustomerSubscription]) THROW 50002,'engage.CustomerSubscription holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CustomerSubscription];
END;
GO
IF OBJECT_ID(N'engage.PlanTier',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[PlanTier]) THROW 50002,'engage.PlanTier holds rows; export them before rollback.',1;
 DROP TABLE [engage].[PlanTier];
END;
GO
IF OBJECT_ID(N'engage.UsageDailySummary',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[UsageDailySummary]) THROW 50002,'engage.UsageDailySummary holds rows; export them before rollback.',1;
 DROP TABLE [engage].[UsageDailySummary];
END;
GO
