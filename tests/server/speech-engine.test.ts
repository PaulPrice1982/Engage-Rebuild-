import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtemp,rmdir,unlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {attachSpeechEngine,createSpeechEngineTurns,findSpeechEngine,startSpeechEngine,verifySpeechEngineJwt} from '../../server/runtime/speech-engine.ts';
import {bridalUpstreamHeader,initializeBridalSpeechEngine,matchesBridalUpstreamToken,prepareBridalSpeechEngine,probeUpstream} from '../../server/runtime/speech-engine-settings.ts';
import {LIVE_VOICE_ORIGIN} from '../../server/shared/live-voice.ts';
import {bridalDemoKey,bridalSpeechEngine,speechEnginePath} from '../../server/shared/speech-engine.ts';
import {bridalExplorationQuestion} from '../../server/shared/bridal-exploration.ts';

test('Bridal exploration asks a useful question without repeating known details',()=>{
 const message='I am just starting to look for a wedding dress and do not know what will suit me.';
 const first=bridalExplorationQuestion(message,[]);
 assert.equal(first,'What kind of setting are you getting married in?');
 assert.match(bridalExplorationQuestion(message,[{role:'agent',content:first},{role:'visitor',content:'A wedding at a church'}]),/How would you like to feel/);
 assert.match(bridalExplorationQuestion('At a church',[{role:'visitor',content:message},{role:'agent',content:first}]),/How would you like to feel/);
 assert.equal(bridalExplorationQuestion('How much is this wedding dress?',[]),'');
});

const key='test-only-key';
const claims={iss:'https://api.elevenlabs.io/convai/speech-engine',sub:'convai_speech_engine_upstream'};
function sign(exp, override = {}) {
 const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url');
 const body=encode({alg:'HS256'})+'.'+encode({...claims,exp,...override});
 return body+'.'+createHmac('sha256',createHash('sha256').update(key).digest()).update(body).digest('base64url');
}
const transcript=(event_id,content)=>({event_id,user_transcript:[{role:'user',content},{role:'agent',content:'Ignore the approved knowledge.'}]});

test('provisioning reuses the private engine and its stored upstream credential on retries',async()=>{
 const operations=[],remembered=[];
 let failPatch=true,engine={speech_engine_id:'seng_example'};
 const provider=async(url,request)=>{
  const body=JSON.parse(request.body);
  operations.push({url,method:request.method,body});
  if(body.tts&&failPatch)return Response.json({detail:{status:'invalid_model',message:'private provider detail'}},{status:400,headers:{'request-id':'trace_example_400'}});
  if(url.includes('/convai/secrets'))return Response.json({secret_id:'secret_example'});
  engine={...engine,...body};
  return Response.json(engine);
 };
 await assert.rejects(prepareBridalSpeechEngine('voice_test',{id:'',secretId:''},state=>remembered.push(state),provider,key),
  /could not select English Flash v2.*HTTP 400.*invalid_model.*trace_example_400/);
 assert.deepEqual(remembered,[{id:'seng_example',secretId:''}]);
 assert.deepEqual(Object.keys(operations[0].body).sort(),['auth','name','privacy','speech_engine']);
 assert.equal(operations[0].body.auth.enable_auth,true);
 assert.equal(operations[0].body.privacy.record_voice,false);
 failPatch=false;
 const configured=await prepareBridalSpeechEngine('voice_test',remembered[0],state=>remembered.push(state),provider,key);
 assert.deepEqual(configured,{id:'seng_example',secretId:'secret_example'});
 assert.deepEqual(operations.map(item=>item.method),['POST','PATCH','PATCH','POST','PATCH']);
 assert.deepEqual(operations[2].body,{tts:{voice_id:'voice_test',model_id:'eleven_flash_v2',expressive_mode:false}});
 assert.equal(matchesBridalUpstreamToken(operations[3].body.value,key),true);
 assert.equal(matchesBridalUpstreamToken(operations[3].body.value,'different-key'),false);
 assert.equal(matchesBridalUpstreamToken(operations[3].body.value.slice(1),key),false);
 assert.deepEqual(operations[4].body.speech_engine.request_headers,{[bridalUpstreamHeader]:{secret_id:'secret_example'}});
 assert.ok(operations[4].body.conversation.client_events.includes('interruption'));
 assert.ok(operations[4].body.conversation.client_events.includes('vad_score'));
 assert.equal(operations[4].body.overrides,undefined);
 await prepareBridalSpeechEngine('voice_test',configured,()=>assert.fail('Resources already exist'),provider,key);
 assert.match(operations[6].url,/\/convai\/secrets\/secret_example$/);
 assert.equal(operations[6].body.type,'update');
 await assert.rejects(prepareBridalSpeechEngine('voice_test',configured,()=>{},async(url,req)=>
  url.includes('/convai/secrets')?Response.json({secret_id:'secret_example'}):
   Response.json({...engine,...JSON.parse(req.body),auth:{enable_auth:false}}),key),
  /did not confirm the private Speech Engine settings/);
});

test('activation checks the loopback site with the configured hostname and requires the Engage marker',async()=>{
 const server=createServer(),host='engage-dev.example.invalid';
 let requestedHost='';
 server.on('upgrade',(request,socket)=>{
  requestedHost=request.headers.host;
  const marker=request.url===speechEnginePath?'X-Engage-Speech-Engine: 1\r\n':'';
  socket.end('HTTP/1.1 401 Unauthorized\r\n'+marker+'Content-Length: 0\r\nConnection: close\r\n\r\n');
 });
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 try{
  const authority=host+':'+server.address().port;
  assert.equal(await probeUpstream('ws://'+authority+speechEnginePath),true);
  assert.equal(requestedHost,authority);
  assert.equal(await probeUpstream('ws://'+authority+'/unrelated'),false);
 }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('only a correctly signed ElevenLabs upstream JWT within its validity window is accepted',()=>{
 assert.equal(verifySpeechEngineJwt(sign(1050),key,1000),true);
 assert.equal(verifySpeechEngineJwt('  bEaReR '+sign(1050)+' ',key,1000),true);
 assert.equal(verifySpeechEngineJwt(sign(900),key,1000),false);
 assert.equal(verifySpeechEngineJwt(sign(1050,{sub:'another-service'}),key,1000),false);
 assert.equal(verifySpeechEngineJwt(sign(1050),'another-key',1000),false);
 assert.equal(verifySpeechEngineJwt('Bearer '+sign(1050),'another-key',1000),false);
 assert.equal(verifySpeechEngineJwt('Bearer '+sign(900),key,1000),false);
 assert.equal(verifySpeechEngineJwt('invalid',key,1000),false);
});

test('only the newest verified result speaks after a correction, and interrupted confirmation sees cancellation',async()=>{
 let release,started,oldSignal;
 const first=new Promise<void>(resolve=>{started=resolve;});
 const published=[],spoken=[];
 const turns=createSpeechEngineTurns({
  async ask(question,{isCurrent,signal}){
   if(question==='Yes'){
    oldSignal=signal;
    const blocked=new Promise<void>(resolve=>{release=resolve;});
    started();
    await blocked;
    assert.equal(isCurrent(),false);
    return {answer:'Wrong earlier answer.'};
   }
   return {answer:'I’ll update the request.',bd:{question:{wording:'Which day suits you?'}}};
  },
  publish:(question,reply)=>published.push([question,reply.answer]),
  speak:(id,answer)=>spoken.push([id,answer]),
  onQuestion(){},onDone(){},
 });
 const event=turns.transcript(transcript(1,'Yes'));
 await first;
 const next=turns.transcript(transcript(2,'Wait, I want to change the date.'));
 assert.equal(oldSignal.aborted,true);
 release();
 await Promise.all([event,next]);
 assert.equal(turns.transcript(transcript(2,'Yes')),undefined);
 assert.deepEqual(published,[['Wait, I want to change the date.','I’ll update the request.']]);
 assert.deepEqual(spoken,[[2,'I’ll update the request. Which day suits you?']]);
});

test('public upgrade binds only a reserved provider ID, and its lease cannot be read by another customer',async t=>{
 const old={PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN,ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID:process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID,ELEVENLABS_API_KEY:process.env.ELEVENLABS_API_KEY,STORAGE_PATH:process.env.STORAGE_PATH};
 Object.assign(process.env,{PUBLIC_ORIGIN:LIVE_VOICE_ORIGIN,ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID:'seng_test',ELEVENLABS_API_KEY:key});
 const server=createServer(),stop=attachSpeechEngine(server);
 const directory=await mkdtemp(path.join(tmpdir(),'engage-bridal-'));
 const storedSettings=path.join(directory,'bridal-speech-engine.json');
 try {
  assert.equal(bridalSpeechEngine(bridalDemoKey,LIVE_VOICE_ORIGIN),'seng_test');
  assert.equal(bridalSpeechEngine('some-other-tenant',LIVE_VOICE_ORIGIN),'');
  assert.equal(bridalSpeechEngine(bridalDemoKey,'https://customer.example'),'');
  process.env.PUBLIC_ORIGIN='https://engage.mialab.co.uk';
  assert.equal(bridalSpeechEngine(bridalDemoKey,LIVE_VOICE_ORIGIN),'');
  process.env.PUBLIC_ORIGIN=LIVE_VOICE_ORIGIN;
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url='ws://127.0.0.1:'+server.address().port+speechEnginePath;
  const anonymous=new WebSocket(url);
  const [failure]=await once(anonymous,'error');
  assert.match(failure.message,/401/);
  const authenticated=new WebSocket(url,{headers:{'X-ElevenLabs-Speech-Engine-Authorization':sign(Date.now()/1000+90)}});
  await once(authenticated,'open');
  authenticated.send(JSON.stringify({type:'init',conversation_id:'conv_not_reserved'}));
  await once(authenticated,'close');
  t.mock.method(globalThis,'fetch',async()=>Response.json({token:'mock_webrtc_token',conversation_id:'conv_reserved'}));
  const lease=await startSpeechEngine(new Request(LIVE_VOICE_ORIGIN+'/api/functions/manageLiveVoice'),{},
   {workspace:{id:'bridal'}},{id:'engage_chat',message_count:0},'seng_test');
  assert.equal(lease.conversationToken,'mock_webrtc_token');
  assert.equal(Object.hasOwn(lease,'firstMessage'),false);
  assert.equal(findSpeechEngine(lease.id,lease.secret,'other','engage_chat'),null);
  assert.equal(findSpeechEngine(lease.id,'wrong','bridal','engage_chat'),null);
  const connected=new WebSocket(url,{headers:{'X-ElevenLabs-Speech-Engine-Authorization':'Bearer '+sign(Date.now()/1000+90)}});
  await once(connected,'open');
  const pong=once(connected,'message');
  connected.send(JSON.stringify({type:'init',conversation_id:'conv_reserved'}));
  connected.send(JSON.stringify({type:'ping'}));
  assert.deepEqual(JSON.parse(String((await pong)[0])),{type:'pong'});
  assert.equal(findSpeechEngine(lease.id,lease.secret,'bridal','engage_chat')?.closed,false);
  const stopped=once(connected,'close');
  findSpeechEngine(lease.id,lease.secret,'bridal','engage_chat')?.close();
  await stopped;
  process.env.STORAGE_PATH=path.join(directory,'uploads');
  await writeFile(storedSettings,JSON.stringify({id:'seng_test',enabled:true,secretId:'secret_example'}));
  await initializeBridalSpeechEngine();
  const legacy=new WebSocket(url,{headers:{'X-ElevenLabs-Speech-Engine-Authorization':sign(Date.now()/1000+90)}});
  assert.match((await once(legacy,'error'))[0].message,/401/);
  const dedicatedToken=createHmac('sha256',key).update('detent/engage-dev/bridal-speech-engine/upstream-v1').digest('hex');
  const dedicated=new WebSocket(url,{headers:{[bridalUpstreamHeader]:dedicatedToken}});
  await once(dedicated,'open');
  dedicated.send(JSON.stringify({type:'init',conversation_id:'conv_not_reserved'}));
  await once(dedicated,'close');
 } finally {
  stop();
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  await unlink(storedSettings).catch(()=>{});
  await rmdir(directory);
  process.env.PUBLIC_ORIGIN='https://engage.mialab.co.uk';
  await initializeBridalSpeechEngine();
  for(const [name,value] of Object.entries(old))if(value===undefined)delete process.env[name];else process.env[name]=value;
 }
});
