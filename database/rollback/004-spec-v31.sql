-- Rollback for database/004-spec-v31.sql. Run only after the feature flags are off and the tables are empty.
-- Refuses to drop a table that holds rows, so archived guidance and job history are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.BackgroundJob',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[BackgroundJob]) THROW 50002,'engage.BackgroundJob holds rows; export them before rollback.',1;
 DROP TABLE [engage].[BackgroundJob];
END;
GO
IF OBJECT_ID(N'engage.ConversationProposal',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ConversationProposal]) THROW 50002,'engage.ConversationProposal holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ConversationProposal];
END;
GO
IF OBJECT_ID(N'engage.GuidanceArchive',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[GuidanceArchive]) THROW 50002,'engage.GuidanceArchive holds rows; export them before rollback.',1;
 DROP TABLE [engage].[GuidanceArchive];
END;
GO
IF OBJECT_ID(N'engage.IdempotencyRecord',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[IdempotencyRecord]) THROW 50002,'engage.IdempotencyRecord holds rows; export them before rollback.',1;
 DROP TABLE [engage].[IdempotencyRecord];
END;
GO
IF OBJECT_ID(N'engage.ProcessLease',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ProcessLease]) THROW 50002,'engage.ProcessLease holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ProcessLease];
END;
GO
IF OBJECT_ID(N'engage.RateCounter',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[RateCounter]) THROW 50002,'engage.RateCounter holds rows; export them before rollback.',1;
 DROP TABLE [engage].[RateCounter];
END;
GO
