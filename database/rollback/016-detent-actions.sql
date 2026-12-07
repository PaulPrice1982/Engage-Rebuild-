-- Rollback for database/016-detent-actions.sql. Run only after Detent Actions are switched off and the tables are empty.
-- Refuses to drop a table that holds rows, so configured actions and run history are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.DetentAction',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[DetentAction]) THROW 50002,'engage.DetentAction holds rows; export them before rollback.',1;
 DROP TABLE [engage].[DetentAction];
END;
GO
IF OBJECT_ID(N'engage.DetentActionPolicy',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[DetentActionPolicy]) THROW 50002,'engage.DetentActionPolicy holds rows; export them before rollback.',1;
 DROP TABLE [engage].[DetentActionPolicy];
END;
GO
IF OBJECT_ID(N'engage.DetentActionRun',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[DetentActionRun]) THROW 50002,'engage.DetentActionRun holds rows; export them before rollback.',1;
 DROP TABLE [engage].[DetentActionRun];
END;
GO
IF OBJECT_ID(N'engage.DetentActionServer',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[DetentActionServer]) THROW 50002,'engage.DetentActionServer holds rows; export them before rollback.',1;
 DROP TABLE [engage].[DetentActionServer];
END;
GO
