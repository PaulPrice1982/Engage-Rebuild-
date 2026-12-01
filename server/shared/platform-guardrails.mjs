import {randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {APPROVED_SCOPE_POLICY} from './approved-scope.ts';
import {RESPONSE_QUALITY_POLICY} from './response-quality.ts';

const DEFAULT_NEGATIVE_PROMPTS=[
  'Do not say the answer is unavailable when approved material directly answers the question.',
  'Do not repeat an answer or ask for details the visitor already provided unless they ask you to repeat or correct them.',
  'Do not turn a request for information into an unsolicited callback or booking offer.',
  'Do not borrow a price, policy or availability from a different product, service or customer.',
  'Do not promise a booking, email or other action before it has been confirmed.',
  'Do not use vague filler or marketing claims in place of an answer.',
].join('\n');

export const DEFAULT_GUARDRAILS = Object.freeze({
  maxSentences:7,
  allowExactQuotes:true,
  offerHandoffForMissingDetail:true,
  scopePolicy:APPROVED_SCOPE_POLICY,
  responsePolicy:RESPONSE_QUALITY_POLICY,
  negativePrompts:DEFAULT_NEGATIVE_PROMPTS,
});

export const guardrailsEnabled = () => process.env.PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk'&&process.env.SQL_DATABASE==='Detent-Engage-Dev';

const settingsError = (message,status) => Object.assign(Error(message),{status});
function validateSettings(input,previous=DEFAULT_GUARDRAILS) {
  if(!input||Object.keys(input).some(key=>!Object.hasOwn(DEFAULT_GUARDRAILS,key))||!Number.isInteger(input.maxSentences)||input.maxSentences<1||input.maxSentences>7||
     typeof input.allowExactQuotes!=='boolean'||typeof input.offerHandoffForMissingDetail!=='boolean'){
    throw settingsError('Choose a response limit from 1 to 7 and set both options.',400);
  }
  return {
    maxSentences:input.maxSentences,
    allowExactQuotes:input.allowExactQuotes,
    offerHandoffForMissingDetail:input.offerHandoffForMissingDetail,
    scopePolicy:policyValue(input,'scopePolicy',previous),
    responsePolicy:policyValue(input,'responsePolicy',previous),
    negativePrompts:negativePromptsValue(input,previous),
  };
}

function negativePromptsValue(input,previous){
  if(!Object.hasOwn(input,'negativePrompts'))return previous.negativePrompts;
  const value=input.negativePrompts;
  if(typeof value!=='string'||value.length>5000)throw settingsError('Use up to 5,000 characters for negative prompts.',400);
  return value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).join('\n');
}

function policyValue(input,key,previous){
  if(!Object.hasOwn(input,key))return previous[key];
  const value=input[key];
  if(typeof value!=='string'||value.length>6000||!value.trim()){
    throw settingsError('Enter both policy texts using between 1 and 6,000 characters each.',400);
  }
  return value.trim();
}

export function createGuardrailSettings({directory,enabled=guardrailsEnabled}={}) {
  const root=()=>directory||path.dirname(path.resolve(process.env.STORAGE_PATH||'./var/uploads'));
  const filename=()=>path.join(root(),'guardrails-settings.json');
  let pending=Promise.resolve();

  async function read(){
    if(!enabled())return {settings:DEFAULT_GUARDRAILS,revision:0};
    let contents;
    try{contents=await readFile(filename(),'utf8');}
    catch(error){if(error.code==='ENOENT')return {settings:DEFAULT_GUARDRAILS,revision:0};throw error;}
    const saved=JSON.parse(contents);
    if(!Number.isSafeInteger(saved.revision)||saved.revision<1)throw Error('Invalid guardrails revision.');
    return {...saved,settings:validateSettings(saved.settings)};
  }

  return {
    read,
    async active(){
      try{return (await read()).settings;}
      catch{return DEFAULT_GUARDRAILS;}
    },
    save(input,expectedRevision,actor){
      const task=pending.catch(()=>{}).then(async()=>{
        if(!enabled())throw settingsError('Guardrails settings are available in Engage Dev only.',404);
        const previous=await read();
        if(previous.revision!==expectedRevision)throw settingsError('Guardrails changed since you opened this page. Reload before saving.',409);
        const settings=validateSettings(input,previous.settings);
        const record={settings,revision:previous.revision+1,updatedAt:new Date().toISOString(),updatedBy:String(actor)};
        const target=filename(),temporary=target+'.'+randomUUID()+'.tmp';
        await mkdir(root(),{recursive:true});
        try{
          await writeFile(temporary,JSON.stringify(record,null,2),{mode:0o600,flag:'wx'});
          await rename(temporary,target);
        }finally{await unlink(temporary).catch(()=>{});}
        return record;
      });
      pending=task;
      return task;
    },
  };
}

export const platformGuardrails = createGuardrailSettings();
