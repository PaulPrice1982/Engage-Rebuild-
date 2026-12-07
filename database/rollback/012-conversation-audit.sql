-- Rollback for database/012-conversation-audit.sql. Run only after the code that writes conversation audit events is
-- removed and the table is empty. Refuses to drop a table that holds rows, so complaint records are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ConversationAuditEvent',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ConversationAuditEvent]) THROW 50002,'engage.ConversationAuditEvent holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ConversationAuditEvent];
END;
GO
