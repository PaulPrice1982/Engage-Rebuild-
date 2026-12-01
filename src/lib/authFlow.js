// The verification endpoint may confirm the email without establishing a session.
export async function completeEmailVerification(auth, email, otpCode, password) {
  const verified = await auth.verifyOtp({ email: email.trim().toLowerCase(), otpCode });
  if (verified?.access_token) {
    auth.setToken(verified.access_token);
  } else if (password) {
    const session = await auth.loginViaEmailPassword(email.trim().toLowerCase(), password);
    if (!session?.access_token) throw new Error('Email verified. Please log in to continue.');
  } else {
    return false;
  }
  await auth.me();
  return true;
}
export function authErrorMessage(error, fallback) {
  const status = error?.status || error?.response?.status;
  if (status === 429) return 'Too many attempts. Please wait a few minutes before trying again.';
  const data = error?.response?.data || error?.data;
  const message = data?.message || data?.detail || data?.error || error?.message;
  if (typeof message === 'string' && /captcha|turnstile/i.test(message)) return 'Bot verification is required. Try Continue with Google or contact your administrator.';
  return typeof message === 'string' && message.length < 400 ? message : fallback;
}
