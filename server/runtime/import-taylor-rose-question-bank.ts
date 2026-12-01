import {entity,atomic,closeDatabase} from './store.ts';
import {replaceQuestionCollection} from '../shared/replace-question-collection.ts';
try{
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('This question-bank replacement is restricted to Engage Dev.');
 const matches=(await entity('Workspace').filter({embed_key:'kb_97ef6b0242b499b61c44133e0c11a71b'},'-created_date',2)).filter(row=>/taylor rose/i.test(String(row.business_name||'').trim()));
 if(matches.length!==1)throw Error('Expected exactly one Taylor Rose demo workspace. No questions changed.');
 const result=await replaceQuestionCollection({entities:new Proxy({},{get:(_,name:string)=>entity(name)})},matches[0],atomic);
 console.log(JSON.stringify({tenant:'Taylor Rose demo',...result}));
}catch(error){console.error(error.message);process.exitCode=1;}finally{await closeDatabase();}
