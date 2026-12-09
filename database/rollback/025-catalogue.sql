-- Rollback for database/025-catalogue.sql. Run only after the table is empty.
-- Refuses to drop the table while it holds rows, so a customer's catalogue is never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CatalogueItem',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[CatalogueItem]) THROW 50002,'engage.CatalogueItem holds rows; export them before rollback.',1;
 DROP TABLE [engage].[CatalogueItem];
END;
GO
