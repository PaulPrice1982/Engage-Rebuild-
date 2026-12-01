// CH13: renders docs/ACCEPTANCE_STATUS.md from tests/acceptance-catalogue.json. The catalogue is the source of
// truth; tests/server/acceptance-catalogue.test.ts fails if the page is out of date or cites a missing test.
// Usage: node scripts/acceptance-report.mjs   (rewrites the page)
import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const LABELS={automated:'Automated',partial:'Partial',requires_device:'Needs devices',not_covered:'Not yet covered'};
export function renderReport(catalogue){
 const counts=Object.fromEntries(Object.keys(LABELS).map(status=>[status,catalogue.scenarios.filter(s=>s.status===status).length]));
 const lines=['# Acceptance status','',
  'Generated from `tests/acceptance-catalogue.json` by `node scripts/acceptance-report.mjs`. Do not edit by hand.','',
  'Source: '+catalogue.specification+'. Each row names the automated tests that evidence it. A test name alone is not a pass: these tests run in `pnpm test` and `pnpm test:workflows`, and the release record must include that run. Real-device, audio, latency and listening checks are separate release gates.','',
  '| Status | Scenarios |','|---|---|',...Object.entries(LABELS).map(([status,label])=>'| '+label+' | '+counts[status]+' |'),'',
  '| ID | Scenario | Status | Evidence | Remaining |','|---|---|---|---|---|'];
 for(const s of catalogue.scenarios){
  const evidence=s.evidence.map(e=>'`'+e.file.replace(/^tests\//,'')+'`: '+e.test.replace(/\|/g,'\\|')).join('<br>')||'None';
  lines.push('| '+s.id+' | '+s.scenario.replace(/\|/g,'\\|')+' | '+LABELS[s.status]+' | '+evidence+' | '+(s.remaining||'').replace(/\|/g,'\\|')+' |');
 }
 return lines.join('\n')+'\n';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const catalogue=JSON.parse(readFileSync(new URL('../tests/acceptance-catalogue.json',import.meta.url),'utf8'));
 writeFileSync(new URL('../docs/ACCEPTANCE_STATUS.md',import.meta.url),renderReport(catalogue));
 console.log('Wrote docs/ACCEPTANCE_STATUS.md');
}
