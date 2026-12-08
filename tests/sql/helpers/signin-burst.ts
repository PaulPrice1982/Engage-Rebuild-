// Child process for tests/sql/signin-lockout.test.ts: its own SQL Server connection pool, like one serving process.
// Sends `count` wrong-password sign-ins for one identity at once through the real sign-in code and prints the HTTP
// statuses as JSON on the last line. kind: account (/api/auth/login), admin (adminPasswordLogin) or pilot (pilotLogin).
import {authAction} from '../../../server/runtime/auth.ts';
import {HttpError} from '../../../server/runtime/errors.ts';
import {closeDatabase} from '../../../server/runtime/store.ts';
import adminLogin from '../../../server/functions/adminPasswordLogin/entry.ts';
import pilotLogin from '../../../server/functions/pilotLogin/entry.ts';
const [kind,email,countText,tag,workspaceId='']=process.argv.slice(2);
const post=(path:string,body:any)=>new Request('http://engage.test'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const attempt=async(i:number)=>{
 const address=i%3?email:email.toUpperCase(),password='wrong-'+tag+'-'+String(i).padStart(4,'0')+'-password-long-enough';
 try{
  const response=kind==='admin'?await adminLogin(post('/api/functions/adminPasswordLogin',{email:address,password}))
   :kind==='pilot'?await pilotLogin(post('/api/functions/pilotLogin',{workspaceId,email:address,password}))
   :await authAction('login',post('/api/auth/login',{email:address,password}));
  return response.status;
 }catch(error){if(error instanceof HttpError)return error.status;return 500;}
};
try{const statuses=await Promise.all(Array.from({length:Number(countText)},(_,i)=>attempt(i)));console.log(JSON.stringify(statuses));}
finally{await closeDatabase();}
