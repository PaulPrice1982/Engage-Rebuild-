// Child process for tests/sql/signin-lockout.test.ts: its own SQL Server connection pool, like one serving process.
// Sends `count` wrong-password sign-ins for one account at once through the real account sign-in and prints the
// HTTP statuses as JSON on the last line.
import {authAction} from '../../../server/runtime/auth.ts';
import {HttpError} from '../../../server/runtime/errors.ts';
import {closeDatabase} from '../../../server/runtime/store.ts';
const [email,countText,tag]=process.argv.slice(2);
const attempt=async(i:number)=>{
 try{const response=await authAction('login',new Request('http://engage.test/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:i%3?email:email.toUpperCase(),password:'wrong-'+tag+'-'+i+'-password'})}));return response.status;}
 catch(error){if(error instanceof HttpError)return error.status;return 500;}
};
try{const statuses=await Promise.all(Array.from({length:Number(countText)},(_,i)=>attempt(i)));console.log(JSON.stringify(statuses));}
finally{await closeDatabase();}
