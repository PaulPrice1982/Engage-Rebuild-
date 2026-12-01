import https from 'node:https';
import { pathToFileURL } from 'node:url';

// Connect locally while retaining the real hostname for SNI and certificate checks.
// The public address may not support NAT loopback from the IIS server itself.
export async function checkLocalIis({ application, address = '127.0.0.1', commit, environment = 'Live' }) {
  if (!['engage', 'recover'].includes(application)) throw new Error('Select engage or recover.');
  if (!['Live', 'Dev'].includes(environment)) throw new Error('Select Live or Dev.');
  const hostname = `${application}${environment === 'Dev' ? '-dev' : ''}.mialab.co.uk`;
  const get = path => new Promise((resolve, reject) => {
    const request = https.get({
      hostname, servername: hostname, path, family: 4,
      headers: { 'Cache-Control': 'no-cache' },
      lookup: (_name, options, callback) => options.all
        ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
      timeout: 15000,
    }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => response.statusCode === 200
        ? resolve(body) : reject(new Error(`Local IIS ${path}: HTTP ${response.statusCode}`)));
      response.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error(`Local IIS ${path}: timeout`)));
    request.on('error', reject);
  });
  const healthPath = application === 'engage' ? '/api/health/ready' : '/api/health';
  const health = JSON.parse(await get(healthPath));
  if (health.status !== (application === 'engage' ? 'ready' : 'healthy')) throw new Error('API did not report readiness.');
  if (commit) {
    const release = JSON.parse(await get('/deployment.json'));
    if (release.commit !== commit) throw new Error('IIS is not serving the expected release.');
    for (const path of ['/', '/deployment-route-check']) {
      if (!(await get(path)).includes('<html')) throw new Error(`Invalid frontend response for ${path}`);
    }
  }
  return { application, status: 'ready', hostname, ...(commit ? { commit } : {}) };
}

if (typeof process !== 'undefined' && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await checkLocalIis({ application: process.argv[2], commit: process.argv.slice(3).find(value => value !== '--dev'), environment: process.argv.includes('--dev') ? 'Dev' : 'Live' })));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
