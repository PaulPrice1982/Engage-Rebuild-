-- Rollback for database/015-proactive-messages.sql. Run only after proactive messages are no longer used and the tables
-- are empty. Refuses to drop a table that holds rows, so customer settings and counts are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ProactiveMessage',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ProactiveMessage]) THROW 50002,'engage.ProactiveMessage holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ProactiveMessage];
END;
GO
IF OBJECT_ID(N'engage.ProactiveStat',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ProactiveStat]) THROW 50002,'engage.ProactiveStat holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ProactiveStat];
END;
GO
