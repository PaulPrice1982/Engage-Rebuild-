# Temporary customer pilot access

This is a separate pilot authentication flow, not a Base44 verification bypass. Native account registration and verified sign-in remain unchanged.

## Issue access
1. Super admin: Customers → open customer → Users.
2. Add the intended email as Primary admin / Customer admin / Agent user if needed.
3. In Temporary pilot access, enable pilot access and confirm. The switch applies across Engage, but grants must be issued individually.
4. Select the assigned customer user and an expiry of 1–30 days. Issue and confirm.
5. Copy the customer-specific pilot login link, email and temporary password. The password is shown once and hidden after two minutes or leaving the tab. Share privately.
6. The customer uses that link and password without an email OTP. Their access remains restricted to the selected workspace and current customer role.

Temporary passwords are generated server-side from 32 random bytes and stored only as PBKDF2-SHA256 hashes (210,000 iterations, per-grant random salt). No actual Base44 user or verified-email claim is created. Pilot grants and sessions have server-only entity access rules. Session tokens have 256-bit entropy and are stored as hashes server-side; the browser retains its token in sessionStorage for the current tab. Password grants expire after at most 30 days; sessions after at most eight hours. Failed attempts trigger a 15-minute grant lock after five failures. Limits are application-level and not transactional under concurrent requests.

## Revoke or replace
- Reissue a password to invalidate the prior credential and sessions.
- Revoke pilot access for one email in that customer.
- Removing a customer user or transferring primary ownership revokes the corresponding pilot grant. Current membership is also checked on every request.
- Disable all pilot access to invalidate every existing pilot credential and session. Re-enabling uses a new generation; old credentials do not become valid again.
- Sign-out revokes the current server session and clears the tab's token. Revocation cannot erase information already viewed or cancel a request already executing.

## End the pilot
Disable all pilot access. Customers then register and verify their assigned email using normal account sign-in (or use an enabled OAuth provider). Native accounts with the same assigned email receive their existing customer role; no password migration is needed. The separate pilot password is not their Base44 password.

## Verification
Automated tests use synthetic accounts and cover issuance, hashing, login without native authentication, customer binding, role restrictions, expiry, global off/on generation invalidation, lockout and revocation. Real-account onboarding acceptance still requires an authorised admin to enable pilot mode, issue credentials and test on a separate browser session. No real credentials have been issued during implementation.
