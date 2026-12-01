import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {completeEmailVerification,authErrorMessage} from '../src/lib/authFlow.js';
import {safeReturnTo} from '../src/lib/authReturnTo.js';
let checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
let calls=[];
const auth={
 verifyOtp:async()=>{calls.push('verify');return {verified:true};},
 loginViaEmailPassword:async(email,password)=>{calls.push('login');check(email==='person@example.com'&&password==='test-password','Login receives normalised email and original password');return {access_token:'test-session'};},
 setToken:()=>calls.push('setToken'),
 me:async()=>{calls.push('me');return {role:'user'};}
};
check(await completeEmailVerification(auth,' Person@Example.com ','123456','test-password'),'Verification without token establishes login');
check(calls.join(',')==='verify,login,me','A verified email alone is never treated as a session');
calls=[];
auth.verifyOtp=async()=>{calls.push('verify');return {access_token:'test-session'};};
check(await completeEmailVerification(auth,'person@example.com','123456','test-password'),'Verification with token works');
check(calls.join(',')==='verify,setToken,me','Returned token is installed and authenticated');
auth.verifyOtp=async()=>({verified:true});
check(await completeEmailVerification(auth,'person@example.com','123456','')===false,'Reload recovery directs verified user to login');
auth.verifyOtp=async()=>{throw Error('Expired code');};
await assert.rejects(()=>completeEmailVerification(auth,'person@example.com','123456','test-password'),/Expired/);checks++;
auth.verifyOtp=async()=>({verified:true});
auth.loginViaEmailPassword=async()=>({});await assert.rejects(()=>completeEmailVerification(auth,'person@example.com','123456','test-password'),/Please log in/);checks++;
auth.verifyOtp=async()=>({access_token:'test-session'});
auth.me=async()=>{throw Error('Session rejected');};await assert.rejects(()=>completeEmailVerification(auth,'person@example.com','123456','test-password'),/Session rejected/);checks++;
globalThis.window={location:{origin:'https://engage.mialab.co.uk',search:''}};
check(safeReturnTo()==='/portal','Default login destination is control panel');
for(const raw of ['https://evil.example/x','//evil.example/x','/login','/register','/reset-password','/','/\\evil.example']){
 window.location.search='?returnTo='+encodeURIComponent(raw);
 check(safeReturnTo()==='/portal','Unsafe/looping destination rejected: '+raw);
}
window.location.search='?returnTo='+encodeURIComponent('/widget?key=public-test-key&access_token=evil&functions_version=evil');
check(safeReturnTo()==='/widget?key=public-test-key','Staff widget return path preserved without injected auth parameters');
check(authErrorMessage({status:429},'fallback').includes('Too many'),'Throttling gets a useful error');
check(authErrorMessage({response:{data:{detail:'Example failure'}}},'fallback')==='Example failure','Platform detail is surfaced');
check(authErrorMessage({message:'turnstile token required'},'fallback').includes('Bot verification'),'CAPTCHA failures are explained');
check(fs.readFileSync('src/components/admin/CustomerOnboardingWizard.jsx','utf8').includes("choice('assistant','access_mode'"),'Detent onboarding retains access-mode setup');
console.log(checks+' authentication and redirect checks passed.');
