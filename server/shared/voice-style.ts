// Recommendation 4: answers written for speech. In voice, lead with the direct answer in one or two short sentences,
// then offer more detail as a question instead of reading everything out. The same approved-evidence rules apply.
export const VOICE_MAX_SENTENCES=3;
export const VOICE_STYLE=' VOICE: this answer will be spoken. Lead with the direct answer in one or two short sentences that sound natural aloud. Keep every condition that applies to a figure in the same sentence as the figure. Do not list more than two items. If more approved detail is relevant, end with one short question offering it, for example "Would you like the details on groundworks?". Never read out web addresses or long reference codes.';
export const voiceSentenceLimit=(channel:string,limit:number)=>channel==='voice'?Math.min(limit,VOICE_MAX_SENTENCES):limit;
