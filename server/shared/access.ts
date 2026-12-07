export async function authorizeWorkspace(base44, user, workspaceId) {
  if (!user) return { error: 'Please sign in again.', status: 401 };
  if (!workspaceId) return { error: 'No workspace selected.', status: 400 };
  const workspace = await base44.asServiceRole.entities.Workspace.get(String(workspaceId)).catch(() => null);
  if (!workspace) return { error: 'Workspace not found.', status: 404 };
  if(user.pilot_workspace_id&&user.pilot_workspace_id!==workspace.id)return {error:'You do not have access to this.',status:403};
  const isAdmin = user.role === 'admin';
  if(!isAdmin&&workspace.customer_state&&workspace.customer_state!=='active')return {error:'This customer account is suspended or deleted. Contact Detent.',status:403};
  const email=String(user.email||'').toLowerCase();
  const isOwner=!!email&&(email===workspace.owner_email?.toLowerCase()||(workspace.admin_emails||[]).some(value=>String(value).toLowerCase()===email));
  if (!isAdmin && !isOwner) return { error: 'You do not have access to this.', status: 403 };
  return { workspace };
}

export async function findWorkspaceByKey(base44, key) {
  const clean = String(key || '').trim();
  if (clean.length < 8 || clean.length > 80) return null;
  // v0.7 scale: the real service reads through the cross-process configuration cache (runtime/config-cache.ts).
  if (typeof base44?.asServiceRole?.workspaceByKey === 'function') return base44.asServiceRole.workspaceByKey(clean);
  const result = await base44.asServiceRole.entities.Workspace.filter({ embed_key: clean }, { limit: 1 });
  const items = Array.isArray(result) ? result : result.items || [];
  return items[0] || null;
}