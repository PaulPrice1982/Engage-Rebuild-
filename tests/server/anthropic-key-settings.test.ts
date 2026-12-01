import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createAnthropicKeySettings, handleAnthropicKeySave} from '../../server/anthropic-key-settings.mjs';

const first = 'sk-synthetic-first-key-not-a-real-credential';
const second = 'sk-synthetic-second-key-not-a-real-credential';
async function fixture(run) {
  const directory = await mkdtemp(path.join(tmpdir(), 'engage-anthropic-key-'));
  assert.equal(path.dirname(path.resolve(directory)),path.resolve(tmpdir()));
  const env = {TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,9).toString('base64'),ANTHROPIC_API_KEY:'legacy-environment-test-key'};
  try {await run(directory,env);} finally {await rm(directory,{recursive:true,force:true});}
}

test('Anthropic key is encrypted, restored at startup, and immediately rotated across callers', async()=>{
  await fixture(async(directory,env)=>{
    const make=()=>createAnthropicKeySettings({storageDirectory:directory,environment:()=>env});
    const settings=make();
    assert.equal((await settings.initialize()).configured,true);
    assert.equal(env.ANTHROPIC_API_KEY,'legacy-environment-test-key');
    const result=await settings.save(first,'admin');
    assert.equal(env.ANTHROPIC_API_KEY,first);
    assert.equal(result.configured,true);
    assert.ok(!JSON.stringify(result).includes(first));
    const text=await readFile(path.join(directory,'anthropic-settings.json'),'utf8');
    assert.ok(!text.includes(first));
    assert.ok(JSON.parse(text).keyCipher);
    assert.equal(JSON.parse(text).apiKey,undefined);
    env.ANTHROPIC_API_KEY='stale-key';
    await make().initialize();
    assert.equal(env.ANTHROPIC_API_KEY,first);
    await settings.save(second,'admin');
    assert.equal(env.ANTHROPIC_API_KEY,second);
    env.ANTHROPIC_API_KEY='stale-key';
    await make().initialize();
    assert.equal(env.ANTHROPIC_API_KEY,second);
    assert.deepEqual(await readdir(directory),['anthropic-settings.json']);
  });
});

test('tampered settings fail closed without echoing the key; a replacement repairs them',async()=>{
  await fixture(async(directory,env)=>{
    const settings=createAnthropicKeySettings({storageDirectory:directory,environment:()=>env});
    await settings.save(first,'admin');
    const filename=path.join(directory,'anthropic-settings.json');
    const record=JSON.parse(await readFile(filename,'utf8'));
    const parts=record.keyCipher.split('.');
    const bytes=Buffer.from(parts[2],'base64'); bytes[0]^=1; parts[2]=bytes.toString('base64');record.keyCipher=parts.join('.');
    await writeFile(filename,JSON.stringify(record));
    await assert.rejects(settings.initialize(),error=>error.code==='ANTHROPIC_KEY_UNREADABLE'&&!error.message.includes(first));
    assert.equal(env.ANTHROPIC_API_KEY,undefined);
    await settings.save(second,'admin');
    await settings.initialize();
    assert.equal(env.ANTHROPIC_API_KEY,second);
  });
});

test('invalid keys and failed persistence never replace the working runtime key',async()=>{
  await fixture(async(directory,env)=>{
    const settings=createAnthropicKeySettings({storageDirectory:directory,environment:()=>env});
    for(const value of [undefined,'','short','sk-embedded white space key','sk-embedded\nline-break-key','x'.repeat(4097)]){
      await assert.rejects(settings.save(value,'admin'),error=>error.code==='INVALID_ANTHROPIC_KEY');
    }
    assert.equal(env.ANTHROPIC_API_KEY,'legacy-environment-test-key');
    const original=env.TOKEN_ENCRYPTION_KEY;
    env.TOKEN_ENCRYPTION_KEY='invalid';
    await assert.rejects(settings.save(first,'admin'),error=>error.code==='ANTHROPIC_ENCRYPTION_UNAVAILABLE');
    env.TOKEN_ENCRYPTION_KEY=original;
    const file=path.join(directory,'not-a-directory');await writeFile(file,'fixture');
    const broken=createAnthropicKeySettings({storageDirectory:file,environment:()=>env});
    await assert.rejects(broken.save(first,'admin'));
    assert.equal(env.ANTHROPIC_API_KEY,'legacy-environment-test-key');
    assert.deepEqual((await readdir(directory)).sort(),['not-a-directory']);
  });
});

test('overlapping key replacements retain the last completed requested value',async()=>{
  await fixture(async(directory,env)=>{
    const settings=createAnthropicKeySettings({storageDirectory:directory,environment:()=>env});
    await Promise.all([settings.save(first,'admin'),settings.save(second,'admin')]);
    assert.equal(env.ANTHROPIC_API_KEY,second);
    env.ANTHROPIC_API_KEY='stale-key';await settings.initialize();
    assert.equal(env.ANTHROPIC_API_KEY,second);
  });
});

test('anonymous, ordinary, and disabled accounts cannot save a shared Anthropic key',async()=>{
  const calls=[];
  const settings={save:async(value,actor)=>{calls.push({value,actor});return {configured:true};}};
  for(const user of [null,{id:'tenant',role:'user'},{id:'spoof',role:'user',email:'admin@detentgtm.io'},{id:'disabled',role:'admin',disabled:true}]){
    const response=await handleAnthropicKeySave({user,body:{apiKey:first},settings});
    assert.equal(response.status,user?403:401);
  }
  assert.deepEqual(calls,[]);
  const response=await handleAnthropicKeySave({user:{id:'admin',role:'admin'},body:{apiKey:first},settings});
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{configured:true});assert.equal(calls[0].actor,'admin');
});

test('unexpected storage errors never reveal the submitted API key',async()=>{
  const response=await handleAnthropicKeySave({user:{id:'admin',role:'admin'},body:{apiKey:first},settings:{save:async()=>{throw new Error('Unexpected error containing '+first);}}});
  assert.equal(response.status,503);assert.ok(!(await response.text()).includes(first));
});
