// Recommendation 3: an instant, claim-free acknowledgement in the native voice within moments of the visitor finishing,
// so the wait for a checked answer is not silent. Phrases are fixed, contain no figure or business claim, and are
// chosen by the visitor's intent; the checked answer replaces them as soon as it is ready.
import {classifyIntent} from './conversation-web.ts';
import {isBackchannel,waitRequest} from './turn-taking.ts';

export const ACKNOWLEDGEMENTS:Record<string,string[]>={
 pricing:['Sure, let me check the price.','Of course, one moment on the price.'],
 availability:['Sure, let me look at the times.','Of course, let me check when.'],
 appointment:['Of course, let me help with that.','Sure, let me sort that out.'],
 comparison:['Good question, let me compare those.','Sure, let me look at both.'],
 concern:['I understand, let me check that for you.','That makes sense, one moment.'],
 service:['Sure, let me check.','Good question, one moment.'],
 other:['Sure, one moment.','Of course, one moment.'],
};
for(const phrases of Object.values(ACKNOWLEDGEMENTS))for(const phrase of phrases)if(/\d|£|\$|€|%/.test(phrase))throw Error('An acknowledgement must not contain a figure.');

// The acknowledgement for a finished visitor turn, or '' when none should be spoken.
export function acknowledgementFor(text:string,{recent=[] as string[],formActive=false}={}){
 const value=String(text||'').trim(),words=value.split(/\s+/).filter(Boolean);
 if(formActive||words.length<3||isBackchannel(value)||waitRequest(value)||/^(?:yes|no|yeah|yep|nope|cancel|stop|skip)\b/i.test(value))return '';
 const intent=classifyIntent(value),options=ACKNOWLEDGEMENTS[intent]||ACKNOWLEDGEMENTS.other;
 if(['correction','regulated_advice','topic_change','unknown_question'].includes(intent))return '';
 return options.find(option=>!recent.includes(option))||options[0];
}
