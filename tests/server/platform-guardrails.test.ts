import {mkdtemp,rmdir,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './helpers/load-source.ts';
import {createGuardrailSettings,DEFAULT_GUARDRAILS} from '../../server/shared/platform-guardrails.mjs';
import * as scope from '../../server/shared/approved-scope.ts';
import * as responseQuality from '../../server/shared/response-quality.ts';

test('global guardrails require a Dev super admin and persist validated revisions',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'engage-guardrails-'));
  let enabled=true,user:any={role:'user',email:'tenant@example.invalid'};
  const guardrailsEnabled=()=>enabled;
  try{
    const platformGuardrails=createGuardrailSettings({directory,enabled:guardrailsEnabled});
    const {default:handler}=await loadSource('server/functions/manageGuardrails/entry.ts',{
      '../../runtime/client.ts':{createClientFromRequest:()=>({})},
      '../../shared/pilot.ts':{requestUser:async()=>user},
      '../../shared/platform-guardrails.mjs':{DEFAULT_GUARDRAILS,guardrailsEnabled,platformGuardrails},
    });
    const call=async body=>{
      const result=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageGuardrails',{method:'POST',body:JSON.stringify(body)}));
      return {status:result.status,data:await result.json()};
    };
    const settings={maxSentences:3,allowExactQuotes:false,offerHandoffForMissingDetail:false,scopePolicy:'Ask the visitor to clarify an ambiguous service.',responsePolicy:'Use short paragraphs.',negativePrompts:'Avoid unsupported claims.\nAvoid filler.'};
    const save={action:'save',settings,revision:0};
    assert.equal((await call({action:'get'})).status,403);
    assert.equal((await call(save)).status,403);
    user={role:'admin',email:'admin@example.invalid',pilot_workspace_id:'tenant'};
    assert.equal((await call(save)).status,403);
    user={role:'admin',email:'admin@example.invalid'};
    const initial=await call({action:'get'});
    assert.deepEqual(initial.data.settings,DEFAULT_GUARDRAILS);
    assert.equal(initial.data.policies.scope,scope.APPROVED_SCOPE_POLICY);
    assert.equal(initial.data.policies.response,responseQuality.RESPONSE_QUALITY_POLICY);
    assert.deepEqual(initial.data.defaults,DEFAULT_GUARDRAILS);
    assert.match(initial.data.settings.negativePrompts,/Do not repeat/);
    assert.equal((await call({...save,settings:{...settings,negativePrompts:'x'.repeat(5001)}})).status,400);
    assert.equal((await call({...save,settings:{...settings,scopePolicy:'   '}})).status,400);
    assert.equal((await call({...save,settings:{...settings,responsePolicy:'x'.repeat(6001)}})).status,400);
    assert.equal((await call({...save,settings:{...settings,maxSentences:8}})).status,400);
    const results=await Promise.all([call(save),call(save)]);
    assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
    const restarted=createGuardrailSettings({directory,enabled:guardrailsEnabled});
    assert.deepEqual(await restarted.active(),settings);
    assert.equal((await restarted.read()).updatedBy,'admin@example.invalid');
    assert.equal((await call({action:'get'})).data.policies.scope,settings.scopePolicy);
    const {scopePolicy,responsePolicy,negativePrompts,...olderSettings}=settings;
    assert.equal((await call({action:'save',revision:1,settings:olderSettings})).status,200);
    assert.deepEqual(await restarted.active(),settings);
    await writeFile(path.join(directory,'guardrails-settings.json'),JSON.stringify({revision:3,settings:olderSettings}));
    assert.deepEqual(await restarted.active(),{...DEFAULT_GUARDRAILS,...olderSettings});
    assert.notEqual(scopePolicy,scope.APPROVED_SCOPE_POLICY);
    assert.notEqual(responsePolicy,responseQuality.RESPONSE_QUALITY_POLICY);
    assert.notEqual(negativePrompts,DEFAULT_GUARDRAILS.negativePrompts);
    assert.equal((await call({action:'save',revision:3,settings:{...settings,negativePrompts:'   '}})).data.settings.negativePrompts,'');
    enabled=false;
    assert.equal((await call({action:'get'})).status,404);
    assert.deepEqual(await restarted.active(),DEFAULT_GUARDRAILS);
  }finally{
    await unlink(path.join(directory,'guardrails-settings.json')).catch(error=>{if(error.code!=='ENOENT')throw error;});
    await rmdir(directory);
  }
});
