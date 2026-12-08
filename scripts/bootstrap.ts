import 'dotenv/config';
import {entity,atomic,closeDatabase} from '../server/runtime/store.ts';
import {emailAddress,passwordHash,secret} from '../server/runtime/auth.ts';
const email=emailAddress(process.env.BOOTSTRAP_ADMIN_EMAIL),password=process.env.BOOTSTRAP_ADMIN_PASSWORD;
try{if(!password||password.length<16)throw new Error('Set BOOTSTRAP_ADMIN_EMAIL and a BOOTSTRAP_ADMIN_PASSWORD of at least 16 characters.');await atomic('bootstrap',async()=>{if(await entity('AuthAccount').count({role:'admin'}))throw new Error('An administrator already exists. Bootstrap refuses to change it.');await entity('AuthAccount').create({email,password_hash:await passwordHash(password),role:'admin',staff_role:'owner',verified:true,session_version:secret()});});console.log('Administrator created. Remove bootstrap credentials from the environment.');}finally{await closeDatabase();}
