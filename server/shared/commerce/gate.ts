// v0.7 commerce: whether a chat turn is a shopping turn, decided from the text and the workspace alone, with no database
// or model call, so ordinary replies are not slowed. Kept apart from chat.ts so the chat function can load the shop
// tools only when a turn needs them.
import {commerceAvailable} from './settings.ts';
import {shoppingIntent,orderStatusIntent,readConsent,containsCardNumber,declinesOffer} from './intent.ts';

export function commerceTurnApplies(workspace:any,conversation:any,text:string){
 if(!commerceAvailable(workspace))return false;
 if(containsCardNumber(text))return true;
 return shoppingIntent(text)||orderStatusIntent(text)||(conversation?.commerce_active===true&&(readConsent(text)!=='none'||declinesOffer(text)||/\b(?:it|them|that one|this one|the (?:blue|green|red|black|white|first|second|other) one|remove|change|make it|one more|another)\b/i.test(text)));
}
