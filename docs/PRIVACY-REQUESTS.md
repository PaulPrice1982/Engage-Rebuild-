# One person's subject access or erasure request

Engage can export or erase a whole customer (Usage & data, Data export; archive and the 30-day purge). From RC2.1 it
can also find, export and erase **one person inside a customer** from the staff console: see "The in-product action"
below. The manual procedure (steps 1 to 7) stays as the fallback, for when the console cannot be used (for example
while the API is down, or for a person the action cannot find by email or phone alone) and for the steps the action
leaves to a person (step 4 and the customer-user records in section 3).

- **Who:** a Detent platform owner only (the same people who can export customer data and archive customers). A second
  platform owner or the engineering contact checks the identifiers before anything is erased.
- **Deadline:** reply within **one calendar month** of receiving the request (UK GDPR Article 12(3)). Log the request
  date the day it arrives. If identity is not yet confirmed, the month starts when it is.
- **Whose request:** Engage holds personal data for its customer (the business, the controller); Detent is the
  processor. A request from a visitor normally comes to us through the customer. If it comes to Detent directly, tell
  the customer the same day and act on their instruction, unless the request concerns Detent's own records (staff,
  customer users).
- **Detent's ICO registration:** Detent Gtm Os Ltd, 2 Whittle Court, Knowlhill, Milton Keynes MK5 8FT, is registered
  with the Information Commissioner's Office as a data controller, reference **ZC321666** (Tier 1), registered
  04/12/2026, expires 03/12/2027. Other names on the entry: Detent Engage, Detent Recover, Revenue Office. Public
  entry: https://ico.org.uk/ESDWebPages/Entry/ZC321666. Quote this reference in any reply to a regulator or in a
  customer's due-diligence questionnaire. The fee must be renewed before 03/12/2027 or the entry lapses.
- **Never** paste the person's details, the export or SQL output into a chat, ticket or email body. Keep the export
  in the private data folder, send it to the customer by an encrypted route, and delete our copy after 30 days.

## The in-product action (RC2.1)

Command Centre, open the customer, Usage & data, **One person's data** (below Data export). Platform owners only: the
server uses the same owner check as the whole-customer export and archive (`requireStaffRole(user,'owner')` in
`server/shared/staff-governance.ts`), so a staff account with no role is refused and every email in
`ENGAGE_PLATFORM_OWNERS` is an owner. The handler is `server/functions/manageSubjectRequest/entry.ts`; what it finds,
exports and erases is `server/shared/subject-request.ts`.

1. **Find.** Enter the person's email address, phone number or both. Only that customer's records are searched (every
   lookup filters on its workspace id and every row read is checked against it again). Emails match in any case and
   phone numbers in any format (digits only, with +44 and 0044 read as 0). The action finds what step 2 finds: leads,
   contacts, bookings and callback requests by email or phone, callback requests by contact, and their conversations. It also lists
   conversations from the same browser (visitor id) as a linked conversation, and conversations whose messages mention
   the email or phone; a mention-only conversation is left out unless the owner ticks it, and any conversation can be
   unticked (a shared device). Browser-keyed rows (pipeline events, content sends, Detent Action runs) are found from
   the chosen conversations' visitor ids.
2. **Preview.** The counts for every row of the section 3 table, and the conversations with the date each started and
   how it was found. The preview shows no email, phone or message text, and nothing is changed or audited.
3. **Export** (Download export (JSON)). Every record found, as one JSON file, with credentials removed by the same
   redaction as the whole-customer export. The encrypted archive is counted, not exported: read it through the archive
   review. Audited as `customer.subject_exported`.
4. **Erase.** Needs a reason, the date the request arrived (DD/MM/YYYY, not in the future), the second Detent person
   who checked the identifiers and counts (not the person erasing), and a confirmation. The request is refused if the
   counts changed since the preview. The subject line (step 7.1) is written to `privacy-subject-erasures.jsonl`, then
   every row is erased or anonymised in the section 3 order (children first, rows 1 to 20) inside **one transaction**,
   with the audit event `customer.subject_erased` in the same transaction: if any statement fails, nothing is erased and
   no audit event is written (the ledger line then only repeats a request). Production refuses to erase when
   `PRIVACY_ERASURE_LEDGER` is not set; the subject ledger always sits beside that file, never in it.

The reason, the audit event and the ledger never hold the person's email or phone: a reason that contains either is
refused, the audit event records counts and record ids (conversation, lead and contact ids) only, the ledger holds a
SHA-256 digest, and a failed request logs only that it failed. Steps 4 (free-text search, Detent Memory) and the
customer-user records in section 3 are still done by hand; the screen lists them before the erase button. After an
erasure, still do step 6 and steps 7.2 and 7.3.

The drift test `docs/PRIVACY-REQUESTS.md names every table with an email, phone or visitor column` in
`tests/server/staff-billing-audit.test.ts` checks that every such table is either handled by the action or listed with a
reason in `SUBJECT_NOT_ERASED`, and that the action's order and delete or anonymise choice match rows 1 to 20 below.

## The manual procedure (fallback)

## 1. Collect the identifiers

You need the customer's workspace id (Command Centre, Customers, open the customer: the id is in the address) and at
least one of the person's identifiers, exactly as given:

| Identifier | Where it appears |
|---|---|
| Email address | leads, contacts, bookings, content sends, communication log, orders (as a digest), team and user records |
| Phone number | leads, contacts, bookings |
| Visitor id (browser id) | conversations, pipeline events, content sends, Detent Action runs. Found from a known conversation or lead. |

Every query below is **tenant-scoped** (`@ws`) and **parameterised**: set the variables once at the top of the
session in SQL Server Management Studio (or `sqlcmd`) and never paste a value into the middle of a statement.

```sql
DECLARE @ws nvarchar(64) = N'<workspace id>';
DECLARE @email nvarchar(254) = LOWER(LTRIM(RTRIM(N'<email or empty>')));
DECLARE @phone nvarchar(64) = N'<phone exactly as stored, or empty>';
DECLARE @visitor nvarchar(128) = N'<visitor id, or empty>';
-- Phone numbers are stored as typed. Also try the national and +44 forms if the first finds nothing.
```

## 2. Find everything linked to the person (read only)

Records are stored as JSON in each table's `[data]` column, so every match uses `JSON_VALUE`. Run this block first; it
builds the list of linked record ids that later steps use.

```sql
IF OBJECT_ID('tempdb..#conv') IS NOT NULL DROP TABLE #conv;
IF OBJECT_ID('tempdb..#lead') IS NOT NULL DROP TABLE #lead;
IF OBJECT_ID('tempdb..#contact') IS NOT NULL DROP TABLE #contact;
IF OBJECT_ID('tempdb..#callback') IS NOT NULL DROP TABLE #callback;
CREATE TABLE #conv (id nvarchar(64) PRIMARY KEY);
CREATE TABLE #lead (id nvarchar(64) PRIMARY KEY);
CREATE TABLE #contact (id nvarchar(64) PRIMARY KEY);
CREATE TABLE #callback (id nvarchar(64) PRIMARY KEY);

-- Leads by email or phone.
INSERT INTO #lead SELECT id FROM [engage].[LeadRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws
 AND ((@email<>'' AND (LOWER(JSON_VALUE([data],'$.email'))=@email OR JSON_VALUE([data],'$.email_normalized')=@email))
   OR (@phone<>'' AND JSON_VALUE([data],'$.phone')=@phone));
-- Contacts by email or phone.
INSERT INTO #contact SELECT id FROM [engage].[Contact] WHERE JSON_VALUE([data],'$.workspace_id')=@ws
 AND ((@email<>'' AND LOWER(JSON_VALUE([data],'$.email'))=@email) OR (@phone<>'' AND JSON_VALUE([data],'$.phone')=@phone));
-- Conversations: by visitor id, by the leads' conversations, and by bookings made with the email or phone.
INSERT INTO #conv SELECT DISTINCT id FROM [engage].[Conversation] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND @visitor<>'' AND JSON_VALUE([data],'$.visitor_id')=@visitor;
INSERT INTO #conv SELECT DISTINCT c FROM (
  SELECT JSON_VALUE(l.[data],'$.conversation_id') c FROM [engage].[LeadRequest] l JOIN #lead x ON x.id=l.id
  UNION SELECT j.[value] FROM [engage].[LeadRequest] l JOIN #lead x ON x.id=l.id CROSS APPLY OPENJSON(l.[data],'$.conversation_ids') j
  UNION SELECT JSON_VALUE([data],'$.conversation_id') FROM [engage].[Booking] WHERE JSON_VALUE([data],'$.workspace_id')=@ws
   AND ((@email<>'' AND LOWER(JSON_VALUE([data],'$.visitor_email'))=@email) OR (@phone<>'' AND JSON_VALUE([data],'$.visitor_phone')=@phone))
) s WHERE c IS NOT NULL AND c NOT IN (SELECT id FROM #conv);
-- Callback requests: by contact or conversation, or by the email or phone saved on the request.
INSERT INTO #callback SELECT id FROM [engage].[CallbackRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws
 AND (JSON_VALUE([data],'$.contact_id') IN (SELECT id FROM #contact) OR JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv)
   OR (@email<>'' AND (JSON_VALUE([data],'$.email_normalized')=@email OR LOWER(JSON_VALUE([data],'$.email'))=@email))
   OR (@phone<>'' AND JSON_VALUE([data],'$.phone')=@phone));
-- If you now know the visitor id from a conversation, set @visitor and run the conversation line again.
SELECT (SELECT COUNT(*) FROM #lead) leads,(SELECT COUNT(*) FROM #contact) contacts,(SELECT COUNT(*) FROM #conv) conversations,(SELECT COUNT(*) FROM #callback) callbacks;
```

Show the counts to the second owner. If a conversation could belong to someone else (a shared device), open it in the
Command Centre and remove it from `#conv` (`DELETE FROM #conv WHERE id=N'...'`) before going on.

## 3. Every table that holds personal data, and what to do with it

Erase in this order (children first). Each row says how the person's rows are found and whether they are deleted
(**D**) or anonymised (**A**, the record is kept for a legal or accounting reason with the personal fields removed).

| # | Table | Found by | Action |
|---|---|---|---|
| 1 | `[engage].[Message]` | conversation_id in #conv | D |
| 2 | `[engage].[ConversationArchive]` | conversation_id in #conv (encrypted copy) | D |
| 3 | `[engage].[ConversationAuditEvent]` | conversation_id in #conv | D |
| 4 | `[engage].[LiveHandover]` | conversation_id in #conv, or lead_id in #lead | D |
| 5 | `[engage].[DetentActionRun]` | conversation_id in #conv, or visitor_key = @visitor | D |
| 6 | `[engage].[ContentSend]` | conversation_id in #conv, lead_id in #lead, recipient = @email, or visitor_key = @visitor | D |
| 7 | `[engage].[PipelineEvent]` | visitor_key = @visitor | D |
| 8 | `[engage].[CommerceBasket]` | conversation_id in #conv | D |
| 9 | `[engage].[CommerceOrder]` | conversation_id in #conv, or customer_email_digest of @email (see below) | A (order kept for accounts) |
| 10 | `[engage].[CommerceOrderEvent]` | order_id of those orders | A (detail cleared) |
| 11 | `[engage].[LeadAnswer]` | lead_id in #lead, or conversation_id in #conv | D |
| 12 | `[engage].[LeadActivity]` | lead_id in #lead | D |
| 13 | `[engage].[CallbackActivity]` | request_id in #callback | D |
| 14 | `[engage].[Booking]` | lead_id in #lead, conversation_id in #conv, visitor_email = @email, or visitor_phone = @phone | D (cancel the diary event first, step 5) |
| 15 | `[engage].[CallbackRequest]` | id in #callback (by contact, conversation, email_normalized, email or phone) | D |
| 16 | `[engage].[LeadRequest]` | id in #lead | D |
| 17 | `[engage].[Contact]` | id in #contact | D |
| 18 | `[engage].[CommunicationLog]` | recipient = @email | D |
| 19 | `[engage].[AgentUsage]` | conversation_id in #conv | A (conversation_id cleared; usage is needed for billing and holds nothing else about the person) |
| 20 | `[engage].[Conversation]` | id in #conv (also the source of returning-visitor memory: "Remember this conversation" reads the visitor's earlier conversations by visitor_id) | D |
| 21 | `[engage].[LearningInsight]` | evidence mentioning the person (search, step 4) | A (evidence and rationale cleared) |
| 22 | `[engage].[TranscriptImport]` | uploaded transcripts mentioning the person (search, step 4; they expire after 30 days) | D |

Records about the **customer's own users and staff** (only when the person is one of them, not a visitor):
`[engage].[TeamPerson]` (email, user_email), `[engage].[TeamAvailability]` (email), `[engage].[PilotGrant]` (email),
`[engage].[CalendarConnection]` (account_email, host_email), `[engage].[CalendarException]` (host_email),
`[engage].[BDConfigVersion]` (host_email), `[engage].[Booking]` (host_email), `[engage].[SupportRequest]` (raised_by,
messages), `[engage].[Workspace]` (owner_email, admin_emails, member_emails, contact_email, contact_phone) and
`[engage].[AuthAccount]` (email), with `[engage].[AuthChallenge]` (one-time sign-in and reset codes keyed on the
email; they expire after 15 minutes and are removed with the account). Remove the person through Command Centre, the customer's Users page (it updates
Workspace, AuthAccount and the audit log together), then delete their TeamPerson, TeamAvailability and PilotGrant rows
with the pattern in step 5. A calendar connection belongs to the business: disconnect it in the customer's
Calendar settings rather than deleting rows.

The `owner_email` column on `[engage].[AgentGuidance]`, `[engage].[BDConfigVersion]`, `[engage].[BDQuestion]`, `[engage].[Booking]`, `[engage].[CalendarConnection]`, `[engage].[CalendarException]`, `[engage].[Conversation]`, `[engage].[KnowledgeChunk]`, `[engage].[KnowledgeSource]`, `[engage].[LeadActivity]`, `[engage].[LeadAnswer]`, `[engage].[LearningInsight]`, `[engage].[Message]` and `[engage].[VoiceUsage]` is the customer's workspace owner (a business contact), not the visitor. It changes only if that owner is the person.

Detent's own records are kept: `[engage].[StaffAuditEvent]` (hash chained, it may name a customer user's email in a
user change), `[engage].[AdminCredential]` (Detent staff), `[engage].[StaffNote]`. They are Detent's records of what
staff did, kept under legitimate interest; tell the person they exist if they ask.

These columns match the words email, phone or visitor but hold no one's personal data: `[engage].[DetentActionPolicy]`
(per_visitor_per_hour, a number), `[engage].[ProactiveMessage]` (once_per_visitor, a setting),
`[engage].[LiveHandoverSettings]` (email_alerts, a setting) and LiveHandover's last_visitor_at (a time).

### Export first (subject access, and before any erasure)

Run each statement with **Results to File** (or `sqlcmd -o`), one file per table, into the private data folder. The
same `WHERE` clauses are used for the erasure below, so what is exported is exactly what is erased.

```sql
SELECT [data] FROM [engage].[Conversation] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #conv) FOR JSON PATH;
SELECT [data] FROM [engage].[Message] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) FOR JSON PATH;
SELECT [data] FROM [engage].[LeadRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #lead) FOR JSON PATH;
SELECT [data] FROM [engage].[LeadAnswer] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) OR JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv)) FOR JSON PATH;
SELECT [data] FROM [engage].[LeadActivity] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) FOR JSON PATH;
SELECT [data] FROM [engage].[Contact] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #contact) FOR JSON PATH;
SELECT [data] FROM [engage].[CallbackRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #callback) FOR JSON PATH;
SELECT [data] FROM [engage].[CallbackActivity] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.request_id') IN (SELECT id FROM #callback) FOR JSON PATH;
SELECT [data] FROM [engage].[Booking] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) OR JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@email<>'' AND LOWER(JSON_VALUE([data],'$.visitor_email'))=@email) OR (@phone<>'' AND JSON_VALUE([data],'$.visitor_phone')=@phone)) FOR JSON PATH;
SELECT [data] FROM [engage].[LiveHandover] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead)) FOR JSON PATH;
SELECT [data] FROM [engage].[ContentSend] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) OR (@email<>'' AND LOWER(JSON_VALUE([data],'$.recipient'))=@email) OR (@visitor<>'' AND JSON_VALUE([data],'$.visitor_key')=@visitor)) FOR JSON PATH;
SELECT [data] FROM [engage].[CommunicationLog] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND @email<>'' AND LOWER(JSON_VALUE([data],'$.recipient'))=@email FOR JSON PATH;
SELECT [data] FROM [engage].[PipelineEvent] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND @visitor<>'' AND JSON_VALUE([data],'$.visitor_key')=@visitor FOR JSON PATH;
SELECT [data] FROM [engage].[DetentActionRun] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@visitor<>'' AND JSON_VALUE([data],'$.visitor_key')=@visitor)) FOR JSON PATH;
SELECT [data] FROM [engage].[ConversationAuditEvent] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) FOR JSON PATH;
SELECT [data] FROM [engage].[CommerceBasket] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) FOR JSON PATH;
-- Orders: customer_email_digest is SHA-256 of 'engage-order-email|' + the lower-cased email.
DECLARE @digest nvarchar(64) = LOWER(CONVERT(nvarchar(64),HASHBYTES('SHA2_256',CONVERT(varchar(400),'engage-order-email|'+@email)),2));
SELECT [data] FROM [engage].[CommerceOrder] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@email<>'' AND JSON_VALUE([data],'$.customer_email_digest')=@digest)) FOR JSON PATH;
```

The encrypted conversation archive (`ConversationArchive`) can only be read through Command Centre's archive review
(it records the purpose). For a subject access request, open each of the person's conversations there and include
the decrypted transcript.

## 4. Search the free-text places

Names, emails and phone numbers can also appear in free text the visitor typed. Search for each identifier (and the
person's name) and review every hit before step 5:

```sql
DECLARE @needle nvarchar(254) = N'%'+@email+N'%';   -- repeat with the phone number and the person's name
SELECT id,'Message' t FROM [engage].[Message] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND [data] LIKE @needle
UNION ALL SELECT id,'LeadAnswer' FROM [engage].[LeadAnswer] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND [data] LIKE @needle
UNION ALL SELECT id,'LearningInsight' FROM [engage].[LearningInsight] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND [data] LIKE @needle
UNION ALL SELECT id,'TranscriptImport' FROM [engage].[TranscriptImport] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND [data] LIKE @needle
UNION ALL SELECT id,'SupportRequest' FROM [engage].[SupportRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND [data] LIKE @needle
UNION ALL SELECT id,'Workspace (Detent Memory)' FROM [engage].[Workspace] WHERE id=@ws AND [data] LIKE @needle;
```

Detent Memory (the `detent_memory` field on the Workspace record) holds what the assistant learned from conversations.
If the person's details appear there, ask the engineering contact to remove that entry with a reviewed change to the
Workspace record (there is no screen for removing one learned entry in v0.7); record it with the erasure.

## 5. Erase (one transaction, children first)

Cancel any future diary appointment for the person in the business's calendar first (the Booking row only records it).
Then run the whole block. If any statement fails, everything rolls back.

```sql
SET XACT_ABORT ON;
BEGIN TRANSACTION;
DECLARE @digest2 nvarchar(64) = LOWER(CONVERT(nvarchar(64),HASHBYTES('SHA2_256',CONVERT(varchar(400),'engage-order-email|'+@email)),2));
DELETE FROM [engage].[Message] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv);
DELETE FROM [engage].[ConversationArchive] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv);
DELETE FROM [engage].[ConversationAuditEvent] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv);
DELETE FROM [engage].[LiveHandover] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead));
DELETE FROM [engage].[DetentActionRun] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@visitor<>'' AND JSON_VALUE([data],'$.visitor_key')=@visitor));
DELETE FROM [engage].[ContentSend] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) OR (@email<>'' AND LOWER(JSON_VALUE([data],'$.recipient'))=@email) OR (@visitor<>'' AND JSON_VALUE([data],'$.visitor_key')=@visitor));
DELETE FROM [engage].[PipelineEvent] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND @visitor<>'' AND JSON_VALUE([data],'$.visitor_key')=@visitor;
DELETE FROM [engage].[CommerceBasket] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv);
UPDATE [engage].[CommerceOrderEvent] SET [data]=JSON_MODIFY([data],'$.detail',NULL) WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.order_id') IN
 (SELECT id FROM [engage].[CommerceOrder] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@email<>'' AND JSON_VALUE([data],'$.customer_email_digest')=@digest2)));
UPDATE [engage].[CommerceOrder] SET [data]=JSON_MODIFY(JSON_MODIFY(JSON_MODIFY([data],'$.customer',JSON_QUERY('{}')),'$.customer_email_digest',''),'$.conversation_id',NULL)
 WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@email<>'' AND JSON_VALUE([data],'$.customer_email_digest')=@digest2));
DELETE FROM [engage].[LeadAnswer] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) OR JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv));
DELETE FROM [engage].[LeadActivity] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead);
DELETE FROM [engage].[CallbackActivity] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.request_id') IN (SELECT id FROM #callback);
DELETE FROM [engage].[Booking] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (JSON_VALUE([data],'$.lead_id') IN (SELECT id FROM #lead) OR JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv) OR (@email<>'' AND LOWER(JSON_VALUE([data],'$.visitor_email'))=@email) OR (@phone<>'' AND JSON_VALUE([data],'$.visitor_phone')=@phone));
DELETE FROM [engage].[CallbackRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #callback);
DELETE FROM [engage].[LeadRequest] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #lead);
DELETE FROM [engage].[Contact] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #contact);
DELETE FROM [engage].[CommunicationLog] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND @email<>'' AND LOWER(JSON_VALUE([data],'$.recipient'))=@email;
UPDATE [engage].[AgentUsage] SET [data]=JSON_MODIFY([data],'$.conversation_id',NULL) WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND JSON_VALUE([data],'$.conversation_id') IN (SELECT id FROM #conv);
DELETE FROM [engage].[Conversation] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (SELECT id FROM #conv);
-- Free-text hits from step 4 that were reviewed: LearningInsight evidence is cleared, a TranscriptImport is deleted.
-- UPDATE [engage].[LearningInsight] SET [data]=JSON_MODIFY(JSON_MODIFY([data],'$.evidence',JSON_QUERY('[]')),'$.rationale','') WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (N'<id>');
-- DELETE FROM [engage].[TranscriptImport] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND id IN (N'<id>');
-- Customer users or staff only (see section 3), after removing them on the customer's Users page:
-- DELETE FROM [engage].[TeamPerson] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND (LOWER(JSON_VALUE([data],'$.email'))=@email OR LOWER(JSON_VALUE([data],'$.user_email'))=@email);
-- DELETE FROM [engage].[TeamAvailability] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND LOWER(JSON_VALUE([data],'$.email'))=@email;
-- DELETE FROM [engage].[PilotGrant] WHERE JSON_VALUE([data],'$.workspace_id')=@ws AND LOWER(JSON_VALUE([data],'$.email'))=@email;
COMMIT TRANSACTION;
```

Stored daily usage summaries (`UsageDailySummary`) are counts only and stay; the customer's charges do not change.

## 6. Confirm the person is gone

Re-run the whole of step 2 and every export query in step 3: each must return nothing (counts 0, empty JSON). Re-run
the step 4 searches: only hits you decided to keep (for example Detent's staff audit log) may remain. Then, in the
customer's Command Centre view, search Leads and Conversations for the email, phone and name: nothing may be found.

Backups still hold the person until they expire under the backup schedule. Record the erasure (step 7) so a restore
from an older backup re-applies it.

## 7. Record it

1. **Subject erasure ledger.** Append one line to `privacy-subject-erasures.jsonl` in the same protected folder as
   `PRIVACY_ERASURE_LEDGER` (outside the database and its backups). Never write a person's line into the
   `PRIVACY_ERASURE_LEDGER` file itself: that file holds whole-customer erasures only, every line must be a customer's
   tenant key, and the server refuses to start if a line is not one. The subject line holds no readable identifier:

   ```json
   {"kind":"subject","workspace_id":"<workspace id>","subject_key":"<SHA-256 of the lower-cased email, or of the phone, or of the visitor id>","erased_at":"<UTC time>","request_received":"<DD/MM/YYYY>","by":"<owner email>","checked_by":"<second person>"}
   ```

   After any database restore, before the assistant is switched back on, repeat steps 2, 5 and 6 for every line in
   this file whose `erased_at` is later than the backup (the identifier is found again from the request record).
2. **Request record.** Keep the request date, the identity check, what was exported, the date of the reply and the
   date of erasure in the privacy request register (the team's password-protected store), not in a ticket.
3. **Reply** to the customer (or, on their instruction, to the person) within the month: what was found, the export
   for an access request, confirmation of erasure, and what is kept and why (Detent's staff audit log; anonymised
   order records for accounts; backups until they expire).

The in-product action writes this same subject line and an audited staff event (`customer.subject_erased`). The
manual procedure stays as the fallback; when it is used, record the erasure here by hand as above.
