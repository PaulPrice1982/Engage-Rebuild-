-- Rollback for database/003-transcript-import.sql. NOT part of the reviewed installer: run only by hand, by a
-- database administrator, after the application has been rolled back to a release earlier than 2026.12.01v0.15.
-- It removes the table only while it is empty, so a rollback can never delete a customer's transcript imports.
-- Earlier releases never read this table, so leaving it in place is also a safe rollback.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.TranscriptImport',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[TranscriptImport])
  THROW 51003, 'TranscriptImport still holds imports. Export or let them expire before removing the table.', 1;
 DROP TABLE [engage].[TranscriptImport];
END;
GO
