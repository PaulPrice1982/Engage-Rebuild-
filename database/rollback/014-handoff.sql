-- Rollback for database/014-handoff.sql. Run only after the live handover, team calendar, pipeline and content
-- features are switched off and the tables are empty. Refuses to drop a table that holds rows.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ContentItem',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ContentItem]) THROW 50002,'engage.ContentItem holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ContentItem];
END;
GO
IF OBJECT_ID(N'engage.ContentSend',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ContentSend]) THROW 50002,'engage.ContentSend holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ContentSend];
END;
GO
IF OBJECT_ID(N'engage.LiveHandover',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[LiveHandover]) THROW 50002,'engage.LiveHandover holds rows; export them before rollback.',1;
 DROP TABLE [engage].[LiveHandover];
END;
GO
IF OBJECT_ID(N'engage.LiveHandoverSettings',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[LiveHandoverSettings]) THROW 50002,'engage.LiveHandoverSettings holds rows; export them before rollback.',1;
 DROP TABLE [engage].[LiveHandoverSettings];
END;
GO
IF OBJECT_ID(N'engage.PipelineEvent',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[PipelineEvent]) THROW 50002,'engage.PipelineEvent holds rows; export them before rollback.',1;
 DROP TABLE [engage].[PipelineEvent];
END;
GO
IF OBJECT_ID(N'engage.PipelineSummary',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[PipelineSummary]) THROW 50002,'engage.PipelineSummary holds rows; export them before rollback.',1;
 DROP TABLE [engage].[PipelineSummary];
END;
GO
IF OBJECT_ID(N'engage.TeamAvailability',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[TeamAvailability]) THROW 50002,'engage.TeamAvailability holds rows; export them before rollback.',1;
 DROP TABLE [engage].[TeamAvailability];
END;
GO
IF OBJECT_ID(N'engage.TeamPerson',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[TeamPerson]) THROW 50002,'engage.TeamPerson holds rows; export them before rollback.',1;
 DROP TABLE [engage].[TeamPerson];
END;
GO
IF OBJECT_ID(N'engage.TeamRouting',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[TeamRouting]) THROW 50002,'engage.TeamRouting holds rows; export them before rollback.',1;
 DROP TABLE [engage].[TeamRouting];
END;
GO
