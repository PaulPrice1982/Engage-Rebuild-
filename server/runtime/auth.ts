import {randomBytes,randomInt,scrypt as scryptCallback,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {entity,atomic,exclusive} from './store.ts';
import {fail} from './errors.ts';
import {sendEmail} from './integrations.ts';
import {storedStaffRole} from '../shared/staff-governance.ts';
import {INVITATION_MS,accountInvitationState,blocksState,invitationLinkStatus,invitationMessage,rowWorkspace,ukDate} from '../shared/invitations.ts';
const scrypt=promisify(scryptCallback);
export const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
export const secret=()=>randomBytes(32).toString('hex');
export function emailAddress(v:any){const email=String(v||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)fail(400,'Enter a valid email address.');return email;}
export async function passwordHash(password:string){if(typeof password!=='string'||password.length<12||password.length>128)fail(400,'Use a password of 12 to 128 characters.');const salt=randomBytes(16).toString('hex');return salt+':'+Buffer.from(await scrypt(password,salt,64) as any).toString('hex');}
export async function passwordMatches(password:string,stored:string){if(typeof password!=='string'||password.length>128)return false;const [salt,hash]=String(stored||'').split(':');const actual=Buffer.from(await scrypt(password,salt||'invalid-account',64) as any),expected=Buffer.from(hash||'','hex');return actual.length===expected.length&&timingSafeEqual(actual,expected);}
// v0.7: staff carry a staff role (owner or administrator); an admin account from before roles is an owner.
export const publicAccount=(a:any)=>({id:a.id,email:a.email,full_name:a.full_name||a.email,role:a.role==='admin'?'admin':'user',...(a.role==='admin'?{staff_role:storedStaffRole(a.staff_role,a.email)}:{})});
export function requestToken(req:Request){const bearer=req.headers.get('authorization');if(bearer?.startsWith('Bearer '))return bearer.slice(7);return (req.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('engage_session='))?.slice(15)||'';}
export async function nativePrincipal(req:Request){const token=requestToken(req);if(!/^[a-f0-9]{64}$/.test(token))fail(401,'Sign in to continue.');const session=(await entity('AuthSession').filter({token_digest:digest(token)},undefined,1))[0];if(!session||Date.parse(session.expires_at)<=Date.now())fail(401,'Session expired.');const account=await entity('AuthAccount').get(session.account_id).catch(()=>null);if(!account||account.disabled||!account.verified||session.version!==account.session_version)fail(401,'Session revoked.');return publicAccount(account);}
export function cookie(token:string,maxAge=28800){return 'engage_session='+token+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+maxAge+(process.env.NODE_ENV==='production'?'; Secure':'');}
// v0.7: every sign-in (password, verification code or Google/Microsoft) records last_login_at for the staff console.
export async function issueSession(account:any){const token=secret();await entity('AuthAccount').update(account.id,{last_login_at:new Date().toISOString()});await entity('AuthSession').create({token_digest:digest(token),account_id:account.id,version:account.session_version,expires_at:new Date(Date.now()+28800000).toISOString()});return token;}
async function challenge(account:any,purpose:string,otp=false){const raw=otp?String(randomInt(100000,1000000)):secret();await entity('AuthChallenge').deleteMany({email:account.email,purpose});await entity('AuthChallenge').create({email:account.email,account_id:account.id,purpose,token_digest:digest(raw),attempts:0,expires_at:new Date(Date.now()+900000).toISOString()});return raw;}
// v0.7 fix-staff (security review S1): a code is checked and its attempt count raised under one lock per email and
// purpose, so parallel guesses cannot each read the same count and overrun the five-attempt limit.
async function takeChallenge(email:string,purpose:string,raw:string){return exclusive('auth-challenge:'+purpose+':'+email,async()=>{const row=(await entity('AuthChallenge').filter({email,purpose},'-created_date',1))[0];if(!row||row.attempts>=5||Date.parse(row.expires_at)<=Date.now())fail(400,'The code is invalid or expired.');if(row.token_digest!==digest(String(raw||''))){await entity('AuthChallenge').update(row.id,{attempts:row.attempts+1});return null;}await entity('AuthChallenge').delete(row.id);return entity('AuthAccount').get(row.account_id);});}
// build5 users: an invitation link lasts seven days (shared/invitations.ts), is its own 'invite' link (not a 15-minute
// password reset), and sending again marks every earlier link replaced, so only the newest email works. A verified
// account (already registered) is sent a password reset link as before.
export async function invite(emailInput:string,options:{workspaceId?:string,invitedBy?:string,businessName?:string}={}){
 const email=emailAddress(emailInput);let account=(await entity('AuthAccount').filter({email},undefined,1))[0];
 if(account?.verified){const token=await challenge(account,'reset');await sendEmail({to:email,subject:'Your Detent Engage invitation',body:'Set your password: '+process.env.PUBLIC_ORIGIN+'/reset-password?token='+token,log:{template:'invitation',category:'invitation'}});return {ok:true};}
 const now=Date.now(),expires=now+INVITATION_MS;
 const fields={invited:true,invite_sent_at:new Date(now).toISOString(),invite_expires_at:new Date(expires).toISOString(),invite_withdrawn_at:'',invite_withdrawn_by:'',invited_workspace_id:String(options.workspaceId||''),invited_by:String(options.invitedBy||'').toLowerCase()};
 account=account?await entity('AuthAccount').update(account.id,fields):await entity('AuthAccount').create({email,role:'user',verified:false,session_version:secret(),...fields});
 // build5 fix U-1: only this business's earlier links are replaced; another business's invitation is left alone.
 const workspaceId=String(options.workspaceId||'');
 for(const row of await entity('AuthChallenge').filter({email,purpose:'invite'},undefined,200))if(rowWorkspace(row,account)===workspaceId&&!row.used_at&&!row.replaced_at)await entity('AuthChallenge').update(row.id,{replaced_at:new Date(now).toISOString()});
 await entity('AuthChallenge').deleteMany({email,purpose:'reset'});
 const raw=secret();await entity('AuthChallenge').create({email,account_id:account.id,purpose:'invite',workspace_id:workspaceId,sent_at:new Date(now).toISOString(),token_digest:digest(raw),attempts:0,expires_at:new Date(expires).toISOString()});
 const business=String(options.businessName||'').trim().slice(0,120);
 await sendEmail({to:email,subject:'Your Detent Engage invitation',body:(business?'You have been invited to '+business+' on Detent Engage.\n\n':'')+'Set your password: '+process.env.PUBLIC_ORIGIN+'/reset-password?invite=1&token='+raw+'\n\nThis invitation expires on '+ukDate(expires)+'. If it has expired, ask the person who invited you to send a new one.',log:{template:'invitation',category:'invitation'}});
 return {ok:true,expires_at:new Date(expires).toISOString()};
}
// build5 fix U-1: whether an unverified invited account is shut out, from every business's invitation links: it is
// blocked only when no business has an open invitation. Returns the state ('expired' or 'withdrawn') or ''.
export async function invitationBlock(account:any){if(!account?.invited||account.verified)return '';const rows=await entity('AuthChallenge').filter({email:account.email,purpose:'invite'},undefined,200);const state=accountInvitationState(account,rows);return blocksState(state)?state:'';}
// The invitation link row for a raw token and the account it was sent to (either may be missing).
async function invitationLink(raw:string){const row=raw?(await entity('AuthChallenge').filter({token_digest:digest(raw),purpose:'invite'},undefined,1))[0]:null;const account=row?await entity('AuthAccount').get(row.account_id).catch(()=>null):null;return {row,account};}
export async function authAction(action:string,req:Request){
 const body:any=req.method==='GET'?{}:await req.json().catch(()=>({}));
 if(action==='me')return Response.json(await nativePrincipal(req));
 // build5 users: what the invitation page says before anyone types a password. Reveals only the link's state.
 if(action==='invitation-status'){const {row,account}=await invitationLink(String(body.token||'').slice(0,128));const status=invitationLinkStatus(row,account);return Response.json({status,message:status==='valid'?'':invitationMessage(status)});}
 if(action==='logout'){const token=requestToken(req);if(token)await entity('AuthSession').deleteMany({token_digest:digest(token)});return Response.json({ok:true},{headers:{'Set-Cookie':cookie('',0)}});}
 if(action==='login'){
  // v0.7 fix-staff (security review S1): the lock check, the password check and the failure count happen under one
  // lock per account (per normalised email; on SQL Server an application lock held across every process), re-reading
  // the account inside it, so parallel wrong passwords are checked one at a time and at most five are ever evaluated
  // before the account locks.
  const email=emailAddress(body.email);
  return exclusive('auth-login:'+email,async()=>{
  const account=(await entity('AuthAccount').filter({email},undefined,1))[0];
  if(account&&Date.parse(account.locked_until)>Date.now())fail(429,'Too many attempts. Try again in 15 minutes.');
  const good=await passwordMatches(body.password,account?.password_hash);
  if(!account||!good||account.disabled||!account.verified){if(account){const failures=(account.failures||0)+1;await entity('AuthAccount').update(account.id,{failures,locked_until:failures>=5?new Date(Date.now()+900000).toISOString():''});}return Response.json({error:'Invalid email or password.'},{status:401});}
  await entity('AuthAccount').update(account.id,{failures:0,locked_until:''});const token=await issueSession(account);return Response.json({access_token:token,user:publicAccount(account)},{headers:{'Set-Cookie':cookie(token)}});
  });
 }
 if(action==='register'){
  const email=emailAddress(body.email),existing=(await entity('AuthAccount').filter({email},undefined,1))[0];
  // build5 users: an expired or withdrawn invitation never lets anyone register, even with open registration.
  {const blocked=existing&&!existing.verified?await invitationBlock(existing):'';if(blocked)fail(403,invitationMessage(blocked));}
  if(process.env.ALLOW_REGISTRATION!=='true'&&!existing?.invited)fail(403,'Ask your Detent administrator for an invitation.');
  if(existing?.verified)fail(409,'Account already registered. Please log in.');
  const password_hash=await passwordHash(body.password),values={email,password_hash,role:'user',verified:false,session_version:secret()};
  const account=existing?await entity('AuthAccount').update(existing.id,values):await entity('AuthAccount').create(values);const code=await challenge(account,'verify',true);await sendEmail({to:email,subject:'Verify your Detent Engage email',body:'Your verification code is '+code+'. It expires in 15 minutes.',log:{template:'verification_code',category:'account'}});return Response.json({ok:true});
 }
 if(action==='verify-otp'){const email=emailAddress(body.email),account=await takeChallenge(email,'verify',body.otpCode);if(!account)return Response.json({error:'Invalid verification code.'},{status:400});{const blocked=account.verified?'':await invitationBlock(account);if(blocked)fail(403,invitationMessage(blocked));}const updated=await entity('AuthAccount').update(account.id,{verified:true});const token=await issueSession(updated);return Response.json({access_token:token},{headers:{'Set-Cookie':cookie(token)}});}
 if(action==='resend-otp'||action==='reset-password-request'){
  const email=emailAddress(body.email),account=(await entity('AuthAccount').filter({email},undefined,1))[0];if(account&&!account.disabled){if(action==='resend-otp'&&!account.verified){const code=await challenge(account,'verify',true);await sendEmail({to:email,subject:'Verify your email',body:'Your verification code is '+code,log:{template:'verification_code',category:'account'}});}if(action==='reset-password-request'&&!(!account.verified&&await invitationBlock(account))){const token=await challenge(account,'reset');await sendEmail({to:email,subject:'Reset your Detent Engage password',body:'Reset password: '+process.env.PUBLIC_ORIGIN+'/reset-password?token='+token,log:{template:'password_reset',category:'account'}});}}return Response.json({ok:true});
 }
 if(action==='reset-password'){
  // build5 users: a reset link for an invited account that never registered works only while its invitation is open.
  // An invitation link (purpose 'invite') sets the first password once, and only while it is valid: an expired,
  // withdrawn, replaced or used link says which in plain words.
  const raw=String(body.resetToken||''),row=(await entity('AuthChallenge').filter({token_digest:digest(raw),purpose:'reset'},undefined,1))[0];
  if(row){if(Date.parse(row.expires_at)<=Date.now())fail(400,'Reset link is invalid or expired.');const account=await entity('AuthAccount').get(row.account_id).catch(()=>null);{const blocked=account&&!account.verified?await invitationBlock(account):'';if(blocked)fail(400,invitationMessage(blocked));}const hash=await passwordHash(body.newPassword);await entity('AuthAccount').update(row.account_id,{password_hash:hash,verified:true,session_version:secret(),failures:0,locked_until:''});await entity('AuthChallenge').delete(row.id);await entity('AuthSession').deleteMany({account_id:row.account_id});return Response.json({ok:true});}
  // One lock per link, re-reading it inside, so two submissions of the same invitation cannot both set a password.
  if(!raw||!(await invitationLink(raw)).row)fail(400,'Reset link is invalid or expired.');
  const hash=await passwordHash(body.newPassword);
  return exclusive('auth-invite:'+digest(raw),async()=>{const {row:link,account}=await invitationLink(raw);const status=invitationLinkStatus(link,account);if(status!=='valid')fail(400,invitationMessage(status));const now=new Date().toISOString();
  await entity('AuthAccount').update(link.account_id,{password_hash:hash,verified:true,invite_accepted_at:now,session_version:secret(),failures:0,locked_until:''});await entity('AuthChallenge').update(link.id,{used_at:now});await entity('AuthSession').deleteMany({account_id:link.account_id});return Response.json({ok:true,invitation:true});});
 }
 fail(404,'Unknown authentication action.');
}
