import 'dotenv/config';
import {entity,closeDatabase} from '../server/runtime/store.ts';
import {recoverCallback} from '../server/shared/callback-service.ts';
// Run every five minutes. The queue is durable; retries are bounded to five attempts.
try{const rows=await entity('CallbackRequest').filter({reservation_state:{$in:['unknown','processing']},next_attempt_at:{$lte:new Date().toISOString()}},'next_attempt_at',100);
 for(const row of rows){if((row.attempts||0)>=5||Date.parse(row.processing_until||'')>Date.now())continue;try{await recoverCallback(row.id);}catch{console.warn(JSON.stringify({event:'callback_recovery_pending',requestId:row.id,workspaceId:row.workspace_id}));}}
}finally{await closeDatabase();}
