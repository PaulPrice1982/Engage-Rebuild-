import {spawnSync} from 'node:child_process';
const suites=['auth.mjs','admin-password.mjs','pilot.mjs','customers.mjs','users.mjs','guardrails.mjs','ai.mjs','voice.mjs','engage-improvements.mjs','bd-workflow.mjs','bd-storyboard.mjs','embed.mjs','ui-baseline.mjs','workspace-navigation.mjs','customer-ui.mjs','spec31-ui.mjs','browser-website.mjs','website.ts'];
for(const suite of suites){const result=spawnSync(process.execPath,['tests/'+suite],{stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);}
