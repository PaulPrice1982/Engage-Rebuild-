-- Rollback for database/018-seller-profile.sql. Run only after the table is empty.
-- Refuses to drop the table while it holds rows, so a customer's seller profile is never lost by accident.
-- Published styles are also cached on Workspace.seller_style; clear them with Unpublish before rolling back.
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.SellerProfile',N'U') IS NOT NULL
BEGIN
 IF EXISTS (SELECT 1 FROM [engage].[SellerProfile]) THROW 50002,'engage.SellerProfile holds rows; export them before rollback.',1;
 DROP TABLE [engage].[SellerProfile];
END;
GO
