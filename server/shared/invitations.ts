// build5 users (11/12/2026): customer invitations. Pure rules shared by the auth runtime (server/runtime/auth.ts,
// oauth.ts) and the users functions (shared/workspace-users.ts). No store access here.
//
// An invitation lasts INVITATION_DAYS (7 days) from when it is sent. It can be withdrawn by a customer admin or Detent
// staff, and resending replaces it: every earlier link stops working. An invitation that is expired, withdrawn or
// replaced never lets anyone set a password, register, verify a code or sign in with Google or Microsoft.
//
// Account fields (AuthAccount, stored in its JSON data, no schema change): invited, verified, invite_sent_at,
// invite_expires_at, invite_withdrawn_at, invite_withdrawn_by, invited_workspace_id, invited_by.
// Link fields (AuthChallenge, purpose 'invite'): expires_at, used_at, replaced_at, withdrawn_at.
export const INVITATION_DAYS=7;
export const INVITATION_MS=INVITATION_DAYS*86400000;

export type InvitationState='none'|'pending'|'expired'|'withdrawn';
const time=(value:any)=>{const at=Date.parse(String(value||''));return Number.isFinite(at)?at:NaN;};

// When an invitation for this account expires. An invitation sent before this change has no invite_expires_at; it
// lasts seven days from when it was sent (or the account was created). With neither date it is treated as open.
export function invitationExpiry(account:any){
 const stored=time(account?.invite_expires_at);if(Number.isFinite(stored))return stored;
 const sent=time(account?.invite_sent_at||account?.created_date);return Number.isFinite(sent)?sent+INVITATION_MS:NaN;
}
// 'none': not an invitation (never invited, or already accepted). Otherwise pending, expired or withdrawn.
export function invitationState(account:any,now=Date.now()):InvitationState{
 if(!account?.invited||account.verified)return 'none';
 if(account.invite_withdrawn_at)return 'withdrawn';
 const expires=invitationExpiry(account);
 return Number.isFinite(expires)&&expires<=now?'expired':'pending';
}
// True when an unverified invited account must not get in by any route (password set, register, code, Google).
export const invitationBlocks=(account:any,now=Date.now())=>{const state=invitationState(account,now);return state==='expired'||state==='withdrawn';};

export type LinkStatus='valid'|'expired'|'withdrawn'|'replaced'|'used'|'deactivated'|'invalid';
// The state of one invitation link (an AuthChallenge row with purpose 'invite') for the account it was sent to.
export function invitationLinkStatus(row:any,account:any,now=Date.now()):LinkStatus{
 if(!row||!account)return 'invalid';
 if(row.used_at||account.verified)return 'used';
 if(account.disabled)return 'deactivated';
 if(row.withdrawn_at||account.invite_withdrawn_at)return 'withdrawn';
 if(row.replaced_at)return 'replaced';
 if(time(row.expires_at)<=now||invitationState(account,now)==='expired')return 'expired';
 return 'valid';
}
// Plain words for each state, with what to do next. Shown on the invitation page and returned by the auth API.
export const INVITATION_MESSAGES:Record<string,string>={
 expired:'This invitation has expired. Invitations last '+INVITATION_DAYS+' days. Ask the person who invited you to send a new one.',
 withdrawn:'This invitation was withdrawn. Ask your admin if you still need access.',
 replaced:'A newer invitation was sent to this address, so this link no longer works. Use the link in the most recent email.',
 used:'This invitation has already been used. Sign in with your email address and password.',
 deactivated:'This account has been deactivated. Ask your admin to reactivate it.',
 invalid:'This invitation link is not valid. Check you used the whole link from the email, or ask for a new invitation.',
};
export const invitationMessage=(status:string)=>INVITATION_MESSAGES[status]||INVITATION_MESSAGES.invalid;
// The UK date an invitation expires, for the email and the users list (DD/MM/YYYY).
export const ukDate=(ms:number)=>new Date(ms).toLocaleDateString('en-GB',{timeZone:'Europe/London',day:'2-digit',month:'2-digit',year:'numeric'});
