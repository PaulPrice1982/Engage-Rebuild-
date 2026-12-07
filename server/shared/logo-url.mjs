// Spec v3.2 E2: where a workspace's logo is shown from. Shared by the API and the portal, so it has no imports.
// An uploaded logo takes priority over the Logo URL field; with neither, the default mark is used.
const HASH = /^[a-f0-9]{32}$/;
const EXTENSIONS = ['png', 'jpg', 'svg', 'webp'];
const ID = /^[A-Za-z0-9_-]{1,80}$/;

// The address of the uploaded logo on Engage: it contains the content hash, so it changes when the logo changes.
export function logoPath(workspace) {
  const asset = workspace?.logo_asset;
  if (!asset || !HASH.test(String(asset.hash || '')) || !EXTENSIONS.includes(asset.ext) || !ID.test(String(workspace?.id || ''))) return '';
  return '/api/logo/' + workspace.id + '/' + asset.hash + '.' + asset.ext;
}

// The logo to show: the uploaded one (made absolute with `origin` when given), else an https Logo URL, else ''.
export function effectiveLogoUrl(workspace, origin = '') {
  const uploaded = logoPath(workspace);
  if (uploaded) return (String(origin || '').replace(/\/+$/, '')) + uploaded;
  const url = String(workspace?.logo_url || '').trim();
  return /^https:\/\//i.test(url) ? url : '';
}
