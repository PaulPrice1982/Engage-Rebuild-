-- Rollback for database/011-commerce.sql. Run only after commerce_v1 is off for every customer and the tables are empty.
-- Refuses to drop a table that holds rows, so orders and their audit trail are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CommerceBasket',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceBasket]) THROW 50002,'engage.CommerceBasket holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceBasket];
END;
GO
IF OBJECT_ID(N'engage.CommerceException',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceException]) THROW 50002,'engage.CommerceException holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceException];
END;
GO
IF OBJECT_ID(N'engage.CommerceOrder',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceOrder]) THROW 50002,'engage.CommerceOrder holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceOrder];
END;
GO
IF OBJECT_ID(N'engage.CommerceOrderEvent',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceOrderEvent]) THROW 50002,'engage.CommerceOrderEvent holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceOrderEvent];
END;
GO
IF OBJECT_ID(N'engage.CommerceSettings',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceSettings]) THROW 50002,'engage.CommerceSettings holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceSettings];
END;
GO
IF OBJECT_ID(N'engage.CommerceTestRecord',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceTestRecord]) THROW 50002,'engage.CommerceTestRecord holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceTestRecord];
END;
GO
IF OBJECT_ID(N'engage.CommerceWebhookEvent',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CommerceWebhookEvent]) THROW 50002,'engage.CommerceWebhookEvent holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CommerceWebhookEvent];
END;
GO
