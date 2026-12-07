// Detent Actions in ChatGPT Live, typed and spoken (v0.7). The single entry point is registerDetentActionTools: it adds
// this workspace's ENABLED Detent Actions to a Live tool set made by liveTools() (server/shared/live-chat.ts) and routes
// their calls to the server-side runner. Other tool families (for example the commerce tools) register beside it in the
// same way; nothing else in the Live wiring needs to know about Detent Actions.
//
// Cost to an ordinary reply: one cached read of the enabled actions (server/shared/detent-actions.ts, 15 s cache). A
// workspace with no enabled actions adds no tools and no instructions.
import {featureEntitled} from './entitlements.ts';
import {enabledDetentActions,toolDefinition,runDetentAction,TOOL_PREFIX,DETENT_ACTIONS_INSTRUCTIONS,guardActionReply} from './detent-actions.ts';

export {DETENT_ACTIONS_INSTRUCTIONS};

export async function registerDetentActionTools(live:any,{service,workspace,conversation,channel,visitor,onWaiting,deps}:{service:any,workspace:any,conversation:any,
 channel:'text'|'voice',visitor:()=>{id:string,text:string},onWaiting?:(text:string)=>void,deps?:any}){
 live.detentActionTools=[];live.detentActionRuns=[];
 // v0.7 day-one gating: Live never receives Detent Actions tools unless Detent staff gave the customer the feature,
 // whatever the customer had switched on before.
 if(!featureEntitled(workspace,'detent_actions_v1'))return live.detentActionTools;
 const actions=await enabledDetentActions(service,workspace.id).catch(()=>[]);
 if(!actions.length)return live.detentActionTools;
 const byTool=new Map<string,string>(actions.map((a:any)=>[a.tool_name,a.id]));
 live.detentActionTools=actions.map(toolDefinition);
 const base=live.run;
 live.run=async(name:string,args:any)=>{
  if(!String(name).startsWith(TOOL_PREFIX))return base(name,args);
  const id=byTool.get(String(name));
  if(!id)return {status:'refused',say:'Sorry, I can’t do that here.',instruction:'Tell the visitor the say line. Do not say the action succeeded.'};
  const said=visitor();
  const result:any=await runDetentAction(service,workspace,id,args,{conversationId:conversation.id,visitorKey:String(conversation.visitor_id||conversation.id),
   visitorMessage:{id:String(said?.id||''),text:String(said?.text||'')},channel,onWaiting,deps}).catch(()=>({status:'failed',say:'Sorry, I couldn’t do that just now. I’ll make sure the team knows.'}));
  live.detentActionRuns.push({tool:name,status:result.status,say:result.say});
  return result;
 };
 return live.detentActionTools;
}

// Instructions added only when at least one Detent Action is offered.
export const detentActionInstructions=(live:any)=>live?.detentActionTools?.length?'\n\n'+DETENT_ACTIONS_INSTRUCTIONS:'';

// For a typed reply: never claim success unless an action succeeded this turn. Returns the reply and a trace summary.
export function finishDetentActionTurn(live:any,reply:string){
 const runs=live?.detentActionRuns||[];
 if(!runs.length)return {reply,trace:null};
 const guarded=guardActionReply(reply,runs);
 live.detentActionRuns=[];
 return {reply:guarded.reply,trace:{runs:runs.map((r:any)=>({tool:r.tool,status:r.status})),reply_replaced:guarded.replaced}};
}
