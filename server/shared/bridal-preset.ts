// v0.7 bridal stream: the bridal sector preset (server/content/bridal-preset.json). Pure data and readers only, with
// no database or network access, so the question bank (question-collection.ts) and the Live and typed paths can read it
// without slowing a visitor's reply. Applying it to a workspace is in sector-preset.ts.
//
// The preset holds starting defaults that Detent edits with the customer: assistant guidance (tone, the order a top
// stylist asks in, and the safeguarding rules for body image, budget pressure, bereavement and cancelled weddings),
// qualification questions for the enquiry setup, appointment types, a booking form template and a starter set of
// instant replies whose facts are [PLACEHOLDERS]. Nothing in it is a fact about any real retailer.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

export const PRESET_SECTORS=['bridal'] as const;
const file=import.meta.url.startsWith('file:')?new URL('../content/bridal-preset.json',import.meta.url):resolve('server/content/bridal-preset.json');
export const BRIDAL_PRESET:{
 about:string,sector:string,reviewed_at:string,
 guidance:{key:string,title:string,guidance:string}[],
 qualification:any[],
 appointment_types:{key:string,label:string,minutes:number,note:string}[],
 booking:{duration:number,buffer:number,notice_hours:number,horizon_days:number,timezone:string,fields:any[]},
 instant_replies:{topic:string,examples:string[],response:string}[],
}=JSON.parse(readFileSync(file,'utf8'));

// The preset for a sector key, or null for sectors without one.
export function sectorPreset(sector:any){return String(sector||'')===BRIDAL_PRESET.sector?BRIDAL_PRESET:null;}

// Qualification questions the sector adds to the default question bank (enabled), in the order they are asked.
export function presetQuestions(sector:any){return structuredClone(sectorPreset(sector)?.qualification||[]);}
