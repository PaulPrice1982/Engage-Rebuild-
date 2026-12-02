// CH14: the console shows a new workflow only when the tenant has it and the running backend says it is ready.
// A frontend published before its backend (or after a backend rollback) therefore hides the workflow instead of
// offering screens whose calls would fail. The readiness list is public and holds capability names only.
export const WORKFLOW_REQUIREMENTS={
 conversation_web:{tenant:'conversation_web_v1',backend:['conversation-web-v1','transcript-import-store-v1']},
};

// Pure decision, tested directly: missing or unreadable readiness means "not ready".
// v0.13: mirrors server/shared/capabilities.ts. Default-on features are available unless switched off for the business.
export const DEFAULT_ON_TENANT_CAPABILITIES=['conversation_web_v1'];
export function workspaceHas(workspace,name){
 if(Array.isArray(workspace?.capabilities_off)&&workspace.capabilities_off.includes(name))return false;
 if(Array.isArray(workspace?.capabilities)&&workspace.capabilities.includes(name))return true;
 return DEFAULT_ON_TENANT_CAPABILITIES.includes(name);
}
export function workflowAvailable(name,workspace,backendCapabilities){
 const rule=WORKFLOW_REQUIREMENTS[name];
 if(!rule)return false;
 const tenant=workspaceHas(workspace,rule.tenant);
 const ready=backendCapabilities instanceof Set&&rule.backend.every(item=>backendCapabilities.has(item));
 return tenant&&ready;
}

let pending=null;
// Results from a readiness check that could not be reached, so screens can say so instead of 'not enabled'.
const unreachable=new WeakSet();
export const readinessUnreachable=set=>set instanceof Set&&unreachable.has(set);
export function loadBackendCapabilities(fetcher=globalThis.fetch){
 if(!pending)pending=Promise.resolve().then(()=>fetcher('/api/health/ready',{credentials:'omit',cache:'no-store'}))
  // A failed check is not remembered: the next screen asks again, so one error cannot hide a workflow until a reload.
  .then(response=>{if(!response.ok)throw new Error('not ready');return response.json();})
  .then(data=>new Set(Array.isArray(data?.capabilities)?data.capabilities.map(String):[]))
  .catch(()=>{pending=null;const failed=new Set();unreachable.add(failed);return failed;});
 return pending;
}
export const resetBackendCapabilities=()=>{pending=null;};
