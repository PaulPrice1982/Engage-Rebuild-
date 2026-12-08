// Seeds synthetic load-test businesses into the LOCAL SQLite copy (DB_ENGINE=sqlite) for scripts/load/qualify.mjs.
// Never run against production: it refuses unless DB_ENGINE=sqlite. Every business, fact and answer here is invented
// for load testing (spec v3.1 TEST-01) and is not taken from any customer or from the specification's illustrations.
// Usage: DB_ENGINE=sqlite SQLITE_PATH=... node --import tsx scripts/load/seed-local.ts [businesses=2] [facts=8] > keys.json
// v0.7 scale: up to 5,000 businesses (scripts/load/scale-run.mjs seeds hundreds or thousands); fewer facts each keeps a
// large seed quick. An existing business is reused, so a seed can be grown by running it again with a larger count.
import {entity,closeDatabase} from '../../server/runtime/store.ts';
import {randomBytes} from 'node:crypto';
// v0.7 limits: it may also seed a disposable SQL Server load-test database (EngageTest or EngageLoad*, never anything
// else) when ENGAGE_LOAD_SQL=1 is set, for the capacity runs against SQL Server (scripts/load/capacity-*.ts --db mssql).
const disposableSql=process.env.ENGAGE_LOAD_SQL==='1'&&/^(EngageTest|EngageLoad[A-Za-z0-9]*)$/.test(String(process.env.SQL_DATABASE||''));
if(String(process.env.DB_ENGINE||'').toLowerCase()!=='sqlite'&&!disposableSql){console.error('seed-local only runs against the local SQLite copy.');process.exit(1);}
const count=Math.max(1,Math.min(5000,Number(process.argv[2]||2))),factCount=Math.max(1,Math.min(8,Number(process.argv[3]||8)));
const FACTS=[
 ['Opening hours','Our showroom is open Monday to Saturday, 9am to 5pm. We are closed on Sundays and bank holidays.'],
 ['Design visits','A design visit lasts about one hour. A designer measures the space and talks through layouts with you.'],
 ['Installation','Installation of a standard garden office takes three to five working days once the base is ready.'],
 ['Insulation','Every building is fully insulated in the walls, floor and roof, so it can be used all year round.'],
 ['Planning','Most garden offices under 2.5 metres tall do not need planning permission. We check this at the design visit.'],
 ['Warranty','Every building comes with a ten year structural warranty and a two year warranty on fittings.'],
 ['Electrics','A qualified electrician fits sockets, lighting and a consumer unit as part of every installation.'],
 ['Finance','Spread the cost over 12 to 36 months with finance, subject to status.'],
];
const REPLIES=[
 ['How long does a design visit take?','A design visit lasts about one hour. A designer measures the space and talks through layouts with you.'],
 ['What are your opening hours?','Our showroom is open Monday to Saturday, 9am to 5pm, and closed on Sundays and bank holidays.'],
 ['Are your buildings insulated?','Yes. Every building is fully insulated in the walls, floor and roof, so it can be used all year round.'],
 ['Do you offer a warranty?','Yes. Every building has a ten year structural warranty and a two year warranty on fittings.'],
];
const out:any[]=[];
for(let n=1;n<=count;n++){
 const name='Load Test Garden Rooms '+n,owner='load'+n+'@loadtest.invalid';
 let ws=(await entity('Workspace').filter({business_name:name},'id',1))[0];
 if(!ws){
  ws=await entity('Workspace').create({business_name:name,owner_email:owner,status:'active',customer_state:'active',agent_name:'Sam',embed_key:'ek_load_'+randomBytes(8).toString('hex'),
   onboarding:{status:'complete'},daily_message_limit:1000,access_mode:'public',allowed_origins:['https://loadtest.invalid'],access_version:'',voice_enabled:true,
   instant_replies:REPLIES.map(([question,answer])=>({question,answer,status:'confirmed',updated_at:new Date().toISOString(),updated_by:'load-seed'}))});
  for(const [title,text] of FACTS.slice(0,factCount)){
   const source=await entity('KnowledgeSource').create({workspace_id:ws.id,owner_email:owner,title,type:'text',status:'ready',approved:true,archived:false,char_count:text.length,chunk_count:1,approved_by:'load-seed',approved_at:new Date().toISOString()});
   await entity('KnowledgeChunk').create({workspace_id:ws.id,source_id:source.id,source_title:title,owner_email:owner,content:text,search_text:text.toLowerCase(),position:0});
  }
 }
 out.push({workspaceId:ws.id,key:ws.embed_key,name,instant:REPLIES.map(r=>r[0]),verified:['When are you open on Saturday?','How long does installation take?','Do I need planning permission for a garden office?','Is the electrical work included?','Can I pay with finance?','How long is the warranty on fittings?']});
}
console.log(JSON.stringify(out,null,1));
await closeDatabase();
