// v0.7: the business's own personality in ChatGPT Live (typed chat and voice).
//
// Two inputs shape HOW the assistant talks, and both reach Live through this one block:
//  1. The Assistant settings the business already has: the instructions box (workspace.agent_instructions), the tone
//     (assistant_behaviour.tone), the sector persona and the business or sector script (channel-aware, so a typed chat
//     never asks for contact details the on-screen form collects). Before v0.7 these reached only the older engine
//     (persona.ts profileGuidance), so every Live assistant sounded the same.
//  2. "Your best seller": the published seller profile, compiled ONCE at publish (seller-profile.ts compileSellerBlock)
//     and cached on the Workspace record as workspace.seller_style.
// Both come from the workspace record the reply path already holds: no database call and no model call per reply. The
// settings part is string work only, memoised by its inputs, so a changed setting is used on the next reply.
//
// The block sits below the safety, facts, policy, form and booking rules in buildInstructions and says itself that
// every rule above it wins. The Conversation Web still decides what to ask next; this block decides how it is said.
import {sectorTemplate,pacedScript} from './persona.ts';
import {scriptForChannel,channelOf} from './form-details.ts';

export const SELLER_BLOCK_BUDGET=1200;
export const SETTINGS_BUDGET={instructions:1500,script:1200,persona:500,total:3000};
export const SELLER_BLOCK_START='SELLER STYLE START';
export const SELLER_BLOCK_END='SELLER STYLE END';
export const SETTINGS_BLOCK_START='ASSISTANT SETTINGS START';
export const SETTINGS_BLOCK_END='ASSISTANT SETTINGS END';
// The most these blocks can add to Live's instructions (checked in tests/server/seller.test.ts).
export const PERSONALITY_MAX_CHARS=SETTINGS_BUDGET.total+SELLER_BLOCK_BUDGET+200;

const clean=(value:any,max:number)=>{const text=String(value??'').replace(/[ \t]+/g,' ').replace(/\s*\n\s*/g,'\n').trim();return text.length>max?text.slice(0,max).replace(/\s+\S*$/,'')+'…':text;};

export function sellerStyleBlock(workspace:any){
 const style=workspace?.seller_style;
 if(!style||style.enabled===false||typeof style.block!=='string')return '';
 const block=style.block.trim();
 // A block over budget was not written by compileSellerBlock: it is left out rather than trimmed mid-rule.
 if(!block||block.length>SELLER_BLOCK_BUDGET)return '';
 return SELLER_BLOCK_START+'\n'+block+'\n'+SELLER_BLOCK_END;
}

const memo=new Map<string,string>();
// The Assistant settings, compiled for Live within SETTINGS_BUDGET.
export function assistantSettingsBlock(workspace:any,channel:any='text'){
 const ch=channelOf(channel);
 const template=sectorTemplate(workspace?.sector);
 // Build six: the script as paced (persona.ts pacedScript): Helpful first gives an unedited sector template its
 // help-first wording; Book actively and the business's own scripts are unchanged.
 const inputs=[ch,workspace?.sector||'',workspace?.assistant_behaviour?.tone||workspace?.tone||'',workspace?.agent_instructions||'',workspace?.sector_script?pacedScript(workspace):''];
 const key=JSON.stringify(inputs);
 const cached=memo.get(key);if(cached!==undefined)return cached;
 const lines:string[]=[];
 const tone=clean(inputs[2],30);
 if(tone)lines.push('Tone: '+tone+'.');
 if(template)lines.push('Persona ('+template.label+'): '+clean(template.persona,SETTINGS_BUDGET.persona));
 const own=clean(inputs[3],SETTINGS_BUDGET.instructions);
 if(own)lines.push('The business\'s own instructions for you: '+own);
 const script=clean(scriptForChannel(inputs[4],ch),SETTINGS_BUDGET.script);
 if(script)lines.push('The business\'s conversation script, to follow where it fits (the conversation flow and the contact-detail rule above take precedence):\n'+script);
 let block='';
 if(lines.length){
  block=SETTINGS_BLOCK_START+'\nHow this business wants you to come across. Personality, tone and approach only: it never adds a fact, price or promise, and every rule above (facts, safety, policies, contact details, booking and the conversation flow) wins.\n'+lines.join('\n');
  if(block.length>SETTINGS_BUDGET.total)block=block.slice(0,SETTINGS_BUDGET.total).replace(/\s+\S*$/,'')+'…';
  block+='\n'+SETTINGS_BLOCK_END;
 }
 if(memo.size>=500)memo.delete(memo.keys().next().value as string);
 memo.set(key,block);
 return block;
}

// Everything that gives Live this business's personality, in one delimited part of the instructions.
export function personalityBlock(workspace:any,channel:any='text'){
 return [assistantSettingsBlock(workspace,channel),sellerStyleBlock(workspace)].filter(Boolean).join('\n\n');
}
