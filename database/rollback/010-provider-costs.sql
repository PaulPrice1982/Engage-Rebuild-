-- Rollback for database/010-provider-costs.sql. Run only after the Provider rates and Provider costs pages are
-- withdrawn. Refuses to drop a table that holds rows, so staff-entered rates and imported costs are never lost by accident.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.ProviderCostDaily',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ProviderCostDaily]) THROW 50002,'engage.ProviderCostDaily holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ProviderCostDaily];
END;
GO
IF OBJECT_ID(N'engage.ProviderCostImport',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ProviderCostImport]) THROW 50002,'engage.ProviderCostImport holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ProviderCostImport];
END;
GO
IF OBJECT_ID(N'engage.ProviderRate',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[ProviderRate]) THROW 50002,'engage.ProviderRate holds rows; export them before rollback.',1;
 DROP TABLE [engage].[ProviderRate];
END;
GO
