# Customer user management
Super admins: Command Centre → Customers → open workspace → Users.

- Add user: normalise email and assign Customer admin or Agent user. This saves access only, without sending email.
- Send invitation: explicit confirmation sends a Base44 standard-user invitation if the email has no account. Existing accounts sign in using their assigned email. No customer role grants a platform-admin account.
- Customer admin: manage knowledge, agent settings and conversations for assigned workspaces. AI settings and user management remain super-admin functions.
- Agent user: use the internal assistant after authenticated sign-in; no knowledge library, settings or transcript access. Portal lists their assigned assistants.
- Remove access: revoke this tenant's roles. The account and other tenant assignments remain intact. Anonymous public-agent access is unaffected by removal; use Internal access for staff restrictions.
- Change primary admin: review/confirm the new email. The former primary admin loses customer access unless separately assigned a role. Platform-admin privileges, if any, remain independent.

Tenant data reads are mediated by getWorkspaceData, checking current workspace ownership/admin membership on each request. Direct Workspace, KnowledgeSource, Conversation, Message and VoiceUsage reads are restricted to platform admins, so stale owner_email values in historical rows do not grant a removed owner access. Widget and voice access also check current roles on each turn. Revocation prevents future reads/turns; it cannot erase information already viewed or cancel an in-flight response.

Account registration/email verification and actual invitation delivery depend on Base44. No live invitations were sent during verification. Access boundaries, ownership transfer, role escalation denial and revoked access were tested using synthetic accounts.
