-- Reviewed Engage Dev addition (v0.7 commerce, 2026.12.07). Creates only the tables for Shop and payments: per-workspace
-- settings (credentials held only as AES-256-GCM ciphertext), the conversation basket, orders and their hash-chained audit
-- trail, received webhooks, reconciliation exceptions and the built-in test store. Existing tables and rows are untouched.
-- Rollback: database/rollback/011-commerce.sql (refuses to run while any of these tables holds rows).
SET XACT_ABORT ON;
GO
IF OBJECT_ID(N'engage.CommerceBasket',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceBasket] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [status] AS JSON_VALUE([data], '$.status'),
 [version] AS TRY_CONVERT(float,JSON_VALUE([data], '$.version')),
 [lines] AS JSON_QUERY([data], '$.lines'),
 [products_shown] AS JSON_QUERY([data], '$.products_shown'),
 [offers] AS JSON_QUERY([data], '$.offers'),
 [quote] AS JSON_QUERY([data], '$.quote'),
 [consent] AS JSON_QUERY([data], '$.consent'),
 [customer] AS JSON_QUERY([data], '$.customer'),
 [current_order_id] AS JSON_VALUE([data], '$.current_order_id'),
 [price_changes] AS JSON_QUERY([data], '$.price_changes'),
 [unavailable] AS JSON_QUERY([data], '$.unavailable'),
 [delivery_problem] AS JSON_VALUE([data], '$.delivery_problem'),
 [store_problem] AS JSON_VALUE([data], '$.store_problem'),
 [status_checks] AS TRY_CONVERT(float,JSON_VALUE([data], '$.status_checks'))
 );
 CREATE INDEX [IX_CommerceBasket_created] ON [engage].[CommerceBasket] ([created_date]);
 ALTER TABLE [engage].[CommerceBasket] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceBasket_workspace_id] ON [engage].[CommerceBasket] ([idx_workspace_id]);
 ALTER TABLE [engage].[CommerceBasket] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_CommerceBasket_conversation_id] ON [engage].[CommerceBasket] ([idx_conversation_id]);
END;
GO
IF OBJECT_ID(N'engage.CommerceException',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceException] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [ref] AS JSON_VALUE([data], '$.ref'),
 [order_id] AS JSON_VALUE([data], '$.order_id'),
 [provider_ref] AS JSON_VALUE([data], '$.provider_ref'),
 [store_ref] AS JSON_VALUE([data], '$.store_ref'),
 [detail] AS JSON_VALUE([data], '$.detail'),
 [amount_minor] AS TRY_CONVERT(float,JSON_VALUE([data], '$.amount_minor')),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [status] AS JSON_VALUE([data], '$.status'),
 [detected_at] AS JSON_VALUE([data], '$.detected_at'),
 [resolved_by] AS JSON_VALUE([data], '$.resolved_by'),
 [resolved_at] AS JSON_VALUE([data], '$.resolved_at'),
 [resolution_note] AS JSON_VALUE([data], '$.resolution_note')
 );
 CREATE INDEX [IX_CommerceException_created] ON [engage].[CommerceException] ([created_date]);
 ALTER TABLE [engage].[CommerceException] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceException_workspace_id] ON [engage].[CommerceException] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.CommerceOrder',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceOrder] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [conversation_id] AS JSON_VALUE([data], '$.conversation_id'),
 [basket_id] AS JSON_VALUE([data], '$.basket_id'),
 [state] AS JSON_VALUE([data], '$.state'),
 [state_version] AS TRY_CONVERT(float,JSON_VALUE([data], '$.state_version')),
 [state_changed_at] AS JSON_VALUE([data], '$.state_changed_at'),
 [idempotency_key] AS JSON_VALUE([data], '$.idempotency_key'),
 [quote_hash] AS JSON_VALUE([data], '$.quote_hash'),
 [lines] AS JSON_QUERY([data], '$.lines'),
 [amount_minor] AS TRY_CONVERT(float,JSON_VALUE([data], '$.amount_minor')),
 [currency] AS JSON_VALUE([data], '$.currency'),
 [totals] AS JSON_QUERY([data], '$.totals'),
 [customer] AS JSON_QUERY([data], '$.customer'),
 [customer_email_digest] AS JSON_VALUE([data], '$.customer_email_digest'),
 [store_provider] AS JSON_VALUE([data], '$.store_provider'),
 [payment_mode] AS JSON_VALUE([data], '$.payment_mode'),
 [consent] AS JSON_QUERY([data], '$.consent'),
 [channel] AS JSON_VALUE([data], '$.channel'),
 [payment_status] AS JSON_VALUE([data], '$.payment_status'),
 [payment_attempts] AS TRY_CONVERT(float,JSON_VALUE([data], '$.payment_attempts')),
 [payment_sessions] AS JSON_QUERY([data], '$.payment_sessions'),
 [payment_session_id] AS JSON_VALUE([data], '$.payment_session_id'),
 [payment_url] AS JSON_VALUE([data], '$.payment_url'),
 [payment_expires_at] AS JSON_VALUE([data], '$.payment_expires_at'),
 [paid_session_id] AS JSON_VALUE([data], '$.paid_session_id'),
 [transaction_id] AS JSON_VALUE([data], '$.transaction_id'),
 [paid_at] AS JSON_VALUE([data], '$.paid_at'),
 [store_order_id] AS JSON_VALUE([data], '$.store_order_id'),
 [store_order_number] AS JSON_VALUE([data], '$.store_order_number'),
 [checkout_url] AS JSON_VALUE([data], '$.checkout_url'),
 [reservation_id] AS JSON_VALUE([data], '$.reservation_id'),
 [reservation_expires_at] AS JSON_VALUE([data], '$.reservation_expires_at'),
 [requested_reserve_until] AS JSON_VALUE([data], '$.requested_reserve_until'),
 [store_status] AS JSON_VALUE([data], '$.store_status'),
 [store_error] AS JSON_VALUE([data], '$.store_error'),
 [confirmed_order_number] AS JSON_VALUE([data], '$.confirmed_order_number'),
 [cancel_reason] AS JSON_VALUE([data], '$.cancel_reason'),
 [payment_failure] AS JSON_VALUE([data], '$.payment_failure'),
 [applied_keys] AS JSON_QUERY([data], '$.applied_keys'),
 [working_until] AS JSON_VALUE([data], '$.working_until'),
 [return_token_digest] AS JSON_VALUE([data], '$.return_token_digest'),
 [last_status_check_at] AS JSON_VALUE([data], '$.last_status_check_at')
 );
 CREATE INDEX [IX_CommerceOrder_created] ON [engage].[CommerceOrder] ([created_date]);
 ALTER TABLE [engage].[CommerceOrder] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceOrder_workspace_id] ON [engage].[CommerceOrder] ([idx_workspace_id]);
 ALTER TABLE [engage].[CommerceOrder] ADD [idx_conversation_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.conversation_id')) PERSISTED;
 CREATE INDEX [IX_CommerceOrder_conversation_id] ON [engage].[CommerceOrder] ([idx_conversation_id]);
END;
GO
IF OBJECT_ID(N'engage.CommerceOrderEvent',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceOrderEvent] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [seq] AS TRY_CONVERT(float,JSON_VALUE([data], '$.seq')),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [order_id] AS JSON_VALUE([data], '$.order_id'),
 [from_state] AS JSON_VALUE([data], '$.from_state'),
 [to_state] AS JSON_VALUE([data], '$.to_state'),
 [event] AS JSON_VALUE([data], '$.event'),
 [source] AS JSON_VALUE([data], '$.source'),
 [idempotency_key] AS JSON_VALUE([data], '$.idempotency_key'),
 [detail] AS JSON_VALUE([data], '$.detail'),
 [at] AS JSON_VALUE([data], '$.at'),
 [prev_hash] AS JSON_VALUE([data], '$.prev_hash'),
 [hash] AS JSON_VALUE([data], '$.hash')
 );
 CREATE INDEX [IX_CommerceOrderEvent_created] ON [engage].[CommerceOrderEvent] ([created_date]);
 ALTER TABLE [engage].[CommerceOrderEvent] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceOrderEvent_workspace_id] ON [engage].[CommerceOrderEvent] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.CommerceSettings',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceSettings] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [purchases_enabled] AS CASE JSON_VALUE([data], '$.purchases_enabled') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [store_provider] AS JSON_VALUE([data], '$.store_provider'),
 [payment_mode] AS JSON_VALUE([data], '$.payment_mode'),
 [reservation_minutes] AS TRY_CONVERT(float,JSON_VALUE([data], '$.reservation_minutes')),
 [payment_timeout_minutes] AS TRY_CONVERT(float,JSON_VALUE([data], '$.payment_timeout_minutes')),
 [upsell_enabled] AS CASE JSON_VALUE([data], '$.upsell_enabled') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [terms_url] AS JSON_VALUE([data], '$.terms_url'),
 [returns_url] AS JSON_VALUE([data], '$.returns_url'),
 [shopify_shop_domain] AS JSON_VALUE([data], '$.shopify_shop_domain'),
 [shopify_token_cipher] AS JSON_VALUE([data], '$.shopify_token_cipher'),
 [shopify_token_hint] AS JSON_VALUE([data], '$.shopify_token_hint'),
 [shopify_webhook_secret_cipher] AS JSON_VALUE([data], '$.shopify_webhook_secret_cipher'),
 [shopify_webhook_secret_hint] AS JSON_VALUE([data], '$.shopify_webhook_secret_hint'),
 [stripe_secret_cipher] AS JSON_VALUE([data], '$.stripe_secret_cipher'),
 [stripe_secret_hint] AS JSON_VALUE([data], '$.stripe_secret_hint'),
 [stripe_webhook_secret_cipher] AS JSON_VALUE([data], '$.stripe_webhook_secret_cipher'),
 [stripe_webhook_secret_hint] AS JSON_VALUE([data], '$.stripe_webhook_secret_hint'),
 [stripe_publishable_key] AS JSON_VALUE([data], '$.stripe_publishable_key'),
 [stripe_live_mode] AS CASE JSON_VALUE([data], '$.stripe_live_mode') WHEN 'true' THEN CONVERT(bit,1) WHEN 'false' THEN CONVERT(bit,0) END,
 [test_webhook_secret_cipher] AS JSON_VALUE([data], '$.test_webhook_secret_cipher'),
 [last_reconciled_at] AS JSON_VALUE([data], '$.last_reconciled_at'),
 [last_reconciliation] AS JSON_QUERY([data], '$.last_reconciliation'),
 [updated_at] AS JSON_VALUE([data], '$.updated_at'),
 [updated_by] AS JSON_VALUE([data], '$.updated_by')
 );
 CREATE INDEX [IX_CommerceSettings_created] ON [engage].[CommerceSettings] ([created_date]);
 ALTER TABLE [engage].[CommerceSettings] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceSettings_workspace_id] ON [engage].[CommerceSettings] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.CommerceTestRecord',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceTestRecord] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [kind] AS JSON_VALUE([data], '$.kind'),
 [ref] AS JSON_VALUE([data], '$.ref'),
 [payload] AS JSON_QUERY([data], '$.payload')
 );
 CREATE INDEX [IX_CommerceTestRecord_created] ON [engage].[CommerceTestRecord] ([created_date]);
 ALTER TABLE [engage].[CommerceTestRecord] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceTestRecord_workspace_id] ON [engage].[CommerceTestRecord] ([idx_workspace_id]);
END;
GO
IF OBJECT_ID(N'engage.CommerceWebhookEvent',N'U') IS NULL
BEGIN
 CREATE TABLE [engage].[CommerceWebhookEvent] ([id] nvarchar(64) NOT NULL PRIMARY KEY,[created_date] nvarchar(30) NOT NULL,[updated_date] nvarchar(30) NOT NULL,[created_by] nvarchar(254) NULL,[created_by_id] nvarchar(254) NULL,[data] nvarchar(max) NOT NULL CHECK (ISJSON([data])=1),
 [workspace_id] AS JSON_VALUE([data], '$.workspace_id'),
 [provider] AS JSON_VALUE([data], '$.provider'),
 [event_id] AS JSON_VALUE([data], '$.event_id'),
 [type] AS JSON_VALUE([data], '$.type'),
 [order_id] AS JSON_VALUE([data], '$.order_id'),
 [status] AS JSON_VALUE([data], '$.status'),
 [outcome] AS JSON_VALUE([data], '$.outcome'),
 [received_at] AS JSON_VALUE([data], '$.received_at'),
 [payload_digest] AS JSON_VALUE([data], '$.payload_digest')
 );
 CREATE INDEX [IX_CommerceWebhookEvent_created] ON [engage].[CommerceWebhookEvent] ([created_date]);
 ALTER TABLE [engage].[CommerceWebhookEvent] ADD [idx_workspace_id] AS CONVERT(nvarchar(254), JSON_VALUE([data], '$.workspace_id')) PERSISTED;
 CREATE INDEX [IX_CommerceWebhookEvent_workspace_id] ON [engage].[CommerceWebhookEvent] ([idx_workspace_id]);
END;
