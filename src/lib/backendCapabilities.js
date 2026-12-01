// CH14: the console shows a new workflow only when the tenant has it and the running backend says it is ready.
// A frontend published before its backend (or after a backend rollback) therefore hides the workflow instead of
// offering screens whose calls would fail. The readiness list is public and holds capability names only.
export const WORKFLOW_REQUIREMENTS={
 conversation_web:{tenant:'conversation_web_v1',backend:['conversation-web-v1','transcript-import-store-v1']},
};

// Pure decision, tested directly: missing or unreadable readiness means "not ready".
export function workflowAvailable(name,workspace,backendCapabilities){
 const rule=WORKFLOW_REQUIREMENTS[name];
 if(!rule)return false;
 const tenant=Array.isArray(workspace?.capabilities)&&workspace.capabilities.includes(rule.tenant);
 const ready=backendCapabilities instanceof Set&&rule.backend.every(item=>backendCapabilities.has(item));
 return tenant&&ready;
}

let pending=null;
export function loadBackendCapabilities(fetcher=globalThis.fetch){
 if(!pending)pending=Promise.resolve().then(()=>fetcher('/api/health/ready',{credentials:'omit',cache:'no-store'}))
  .then(response=>response.ok?response.json():{capabilities:[]})
  .then(data=>new Set(Array.isArray(data?.capabilities)?data.capabilities.map(String):[]))
  .catch(()=>{pending=null;return new Set();});
 return pending;
}
export const resetBackendCapabilities=()=>{pending=null;};
