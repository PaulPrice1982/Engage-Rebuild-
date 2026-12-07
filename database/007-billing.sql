-- Reviewed Engage Dev addition (v0.7 billing, 2026.12.07). Creates only the tables for the staff-editable plan catalogue,
-- each customer's subscription (plan, cycle, currency, overrides, discount and dates) and the daily usage summaries that
-- dashboards and charges read instead of raw usage. Existing tables and rows are untouched.
-- Rollback: database/rollback/007-billing.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CustomerSubscription',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CustomerSubscription] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [tier_key] AS JSON_VALUE([data], '$.tier_key'),
 [tier_name] AS JSON_VALUE([data], '$.tier_name'),
 [billing_cycle] AS JSON_VALUE([data], '$.billing_cycle'),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [overrides] AS JSON_QUERY([data], '$.overrides'),
 [discount_pct] AS TRY_CONVERT(float,JSON_VALUE([data], '$.discount_pct')),
 [discount_end_date] AS JSON_VALUE([data], '$.discount_end_date'),
 [start_date] AS JSON_VALUE([data], '$.start_date'),
 [renewal_date] AS JSON_VALUE([data], '$.renewal_date'),
 [end_date] AS JSON_VALUE([data], '$.end_date'),
 [status] AS JSON_VALUE([data], '$.status'),
 [terms] AS JSON_QUERY([data], '$.terms'),
 [terms_from] AS JSON_VALUE([data], '$.terms_from'),
 [history] AS JSON_QUERY([data], '$.history'),
 [pending_change] AS JSON_QUERY([data], '$.pending_change'),
 [notes] AS JSON_VALUE([data], '$.notes'),
 [alerts] AS JSON_QUERY([data], '$.alerts'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_CustomerSubscription_created] ON [engage].[CustomerSubscription] ([created_date]);
 ALTER TABLE [engage].[CustomerSubscription] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CustomerSubscription_workspace_id] ON [engage].[CustomerSubscription] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.PlanTier',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[PlanTier] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [key] AS JSON_VALUE([data], '$.key'),
 [name] AS JSON_VALUE([data], '$.name'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [monthly_fee] AS TRY_CONVERT(float,JSON_VALUE([data], '$.monthly_fee')),
 [annual_upfront_fee] AS TRY_CONVERT(float,JSON_VALUE([data], '$.annual_upfront_fee')),
 [annual_discount_pct] AS TRY_CONVERT(float,JSON_VALUE([data], '$.annual_discount_pct')),
 [included_replies] AS TRY_CONVERT(float,JSON_VALUE([data], '$.included_replies')),
 [included_voice_minutes] AS TRY_CONVERT(float,JSON_VALUE([data], '$.included_voice_minutes')),
 [overage_per_reply] AS TRY_CONVERT(float,JSON_VALUE([data], '$.overage_per_reply')),
 [overage_per_voice_minute] AS TRY_CONVERT(float,JSON_VALUE([data], '$.overage_per_voice_minute')),
 [price_note] AS JSON_VALUE([data], '$.price_note'),
 [cap_amounts] AS JSON_QUERY([data], '$.cap_amounts'),
 [resume_gap_minutes] AS TRY_CONVERT(float,JSON_VALUE([data], '$.resume_gap_minutes')),
 [cap_history] AS JSON_QUERY([data], '$.cap_history'),
 [sort_order] AS TRY_CONVERT(float,JSON_VALUE([data], '$.sort_order')),
 [active] AS CASE JSON_VALUE([data], '$.active') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [source] AS JSON_VALUE([data], '$.source'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_PlanTier_created] ON [engage].[PlanTier] ([created_date]);
END;
GO
IF OBJECT_ID(N'engage.UsageDailySummary',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[UsageDailySummary] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [date] AS JSON_VALUE([data], '$.date'),
 [time_zone] AS JSON_VALUE([data], '$.time_zone'),
 [voice_conversations] AS TRY_CONVERT(float,JSON_VALUE([data], '$.voice_conversations')),
 [text_conversations] AS TRY_CONVERT(float,JSON_VALUE([data], '$.text_conversations')),
 [voice_calls] AS TRY_CONVERT(float,JSON_VALUE([data], '$.voice_calls')),
 [voice_seconds] AS TRY_CONVERT(float,JSON_VALUE([data], '$.voice_seconds')),
 [voice_minutes] AS TRY_CONVERT(float,JSON_VALUE([data], '$.voice_minutes')),
 [replies] AS TRY_CONVERT(float,JSON_VALUE([data], '$.replies')),
 [raw_voice_minutes] AS TRY_CONVERT(float,JSON_VALUE([data], '$.raw_voice_minutes')),
 [raw_replies] AS TRY_CONVERT(float,JSON_VALUE([data], '$.raw_replies')),
 [billing_conversations] AS TRY_CONVERT(float,JSON_VALUE([data], '$.billing_conversations')),
 [capped_conversations] AS TRY_CONVERT(float,JSON_VALUE([data], '$.capped_conversations')),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [cap_amount] AS TRY_CONVERT(float,JSON_VALUE([data], '$.cap_amount')),
 [uncapped_value] AS TRY_CONVERT(float,JSON_VALUE([data], '$.uncapped_value')),
 [capped_value] AS TRY_CONVERT(float,JSON_VALUE([data], '$.capped_value')),
 [absorbed_value] AS TRY_CONVERT(float,JSON_VALUE([data], '$.absorbed_value')),
 [conversation_values] AS JSON_QUERY([data], '$.conversation_values'),
 [pricing_key] AS JSON_VALUE([data], '$.pricing_key'),
 [partial] AS CASE JSON_VALUE([data], '$.partial') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [final] AS CASE JSON_VALUE([data], '$.final') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [computed_at] AS JSON_VALUE([data], '$.computed_at'),
 [version] AS TRY_CONVERT(float,JSON_VALUE([data], '$.version'))
 );
 CREATE INDEX [IX_UsageDailySummary_created] ON [engage].[UsageDailySummary] ([created_date]);
 ALTER TABLE [engage].[UsageDailySummary] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_UsageDailySummary_workspace_id] ON [engage].[UsageDailySummary] ([idx_workspace_id]);
END;
