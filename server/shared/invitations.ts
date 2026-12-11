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
// build5 fix U-1: invitation state is per business. Each invitation link (AuthChallenge, purpose 'invite') carries the
// workspace_id it was sent for, and resend, withdraw and expiry apply to that business's links only. The state of one
// link row on its own: open, used, replaced, withdrawn or expired.
export type RowState='open'|'used'|'replaced'|'withdrawn'|'expired';
export function inviteRowState(row:any,now=Date.now()):RowState{
 if(row?.used_at)return 'used';
 if(row?.withdrawn_at)return 'withdrawn';
 if(row?.replaced_at)return 'replaced';
 return time(row?.expires_at)<=now?'expired':'open';
}
// Which business an invitation link belongs to ('' for one sent without a business, from the staff invite route).
export const rowWorkspace=(row:any,account:any)=>String(row?.workspace_id??(account?.invited_workspace_id||''));
// The invitation state of an account for one business, from that business's newest link. With no link for this
// business: pending only if a legacy account invitation (no links at all) was sent for it; otherwise 'none'.
export function workspaceInvitationState(account:any,rows:any[],workspaceId:string,now=Date.now()):InvitationState{
 if(!account?.invited||account.verified)return 'none';
 const mine=(rows||[]).filter(row=>rowWorkspace(row,account)===String(workspaceId||'')).sort((a,b)=>String(b.sent_at||b.created_date||'').localeCompare(String(a.sent_at||a.created_date||'')));
 if(!mine.length){if((rows||[]).length)return 'none';const legacy=invitationState(account,now);return !account.invited_workspace_id||account.invited_workspace_id===workspaceId?legacy:'none';}
 const state=inviteRowState(mine[0],now);
 return state==='open'?'pending':state==='withdrawn'?'withdrawn':state==='used'?'none':'expired';
}
// The account-wide view used by sign-up, codes, password resets and Google sign-in: blocked when no business has an
// open invitation. An account with no links (sent before links carried a business) keeps the account-field rules.
export function accountInvitationState(account:any,rows:any[],now=Date.now()):InvitationState{
 if(!account?.invited||account.verified)return 'none';
 if(!(rows||[]).length)return invitationState(account,now);
 const states=rows.map(row=>inviteRowState(row,now));
 if(states.includes('open'))return 'pending';
 if(states.includes('used'))return 'none';
 const newest=[...rows].sort((a,b)=>String(b.sent_at||b.created_date||'').localeCompare(String(a.sent_at||a.created_date||'')))[0];
 return inviteRowState(newest,now)==='withdrawn'?'withdrawn':'expired';
}
export const blocksState=(state:InvitationState)=>state==='expired'||state==='withdrawn';
// True when an unverified invited account must not get in by any route (password set, register, code, Google).
export const invitationBlocks=(account:any,now=Date.now(),rows?:any[])=>blocksState(rows?accountInvitationState(account,rows,now):invitationState(account,now));

export type LinkStatus='valid'|'expired'|'withdrawn'|'replaced'|'used'|'deactivated'|'invalid';
// The state of one invitation link (an AuthChallenge row with purpose 'invite') for the account it was sent to.
export function invitationLinkStatus(row:any,account:any,now=Date.now()):LinkStatus{
 if(!row||!account)return 'invalid';
 if(row.used_at||account.verified)return 'used';
 if(account.disabled)return 'deactivated';
 // Only this link's own state counts: another business withdrawing or resending its invitation never touches it.
 const state=inviteRowState(row,now);
 return state==='open'?'valid':state;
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
