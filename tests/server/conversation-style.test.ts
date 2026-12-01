import test from 'node:test';import assert from 'node:assert/strict';import {businessOverviewQuestion,fullConversationWords,requestClarification,contextualQuery,conversationalReply} from '../../server/shared/conversation.ts';
test('plain descriptions of the business request an overview without broadening a specific enquiry',()=>{
 for(const question of ['Can you tell me what services your business offers, please?','What services does your business offer?','What products and services do you offer?','What services do you offer as a business?'])assert.equal(businessOverviewQuestion(question),true,question);
 assert.equal(businessOverviewQuestion('What alterations services do you offer?'),false);
});
test('conversation prose uses full month and weekday names while preserving addresses and links',()=>{assert.equal(fullConversationWords('Fri 20 Nov 2026, approx. 10:00; e.g. a callback.'),'Friday 20 November 2026, approximately 10:00; for example a callback.');assert.equal(fullConversationWords('Email jan@example.invalid or https://example.invalid/20-Nov. Ref Jan-123.'),'Email jan@example.invalid or https://example.invalid/20-Nov. Ref Jan-123.');});
test('unclear requests and corrections are clarified before another qualification question',()=>{assert.match(requestClarification('Can you help me?',[]),/little more/);assert.match(requestClarification('How much is it?',[]),/Which service/);assert.match(requestClarification('You misunderstood',[]),/little more/);assert.equal(requestClarification('How much is it?',[{role:'visitor',content:'A house purchase'}]),'');const history=[{role:'visitor',content:'How long will the process take?'},{role:'agent',content:'Which service?',clarification:true}];assert.match(contextualQuery('Conveyancing',history),/How long will the process take/);});


test('unapproved price negotiations get an authority boundary without inventing business discount policy',async()=>{
 const {priceAuthorityReply}=await import('../../server/shared/conversation.ts');
 for(const request of ['Can you reduce that price by twenty percent?','Could you lower the quote?','Give me a discount please','Can you offer a better price?','Can you knock ten pounds off the price?']){
  const reply=priceAuthorityReply(request);assert.match(reply,/can’t authorise/);assert.doesNotMatch(reply,/never offers|no discounts|twenty percent|10%/);
 }
 for(const question of ['Do you offer student discounts?','What is your discount policy?','When does the lower price apply?','I do not want you to reduce the price','I am not asking you to lower the quote','I want to reduce noise in my office','Can you give me the delivery date?'])assert.equal(priceAuthorityReply(question),'',question);
});

test('a budget constraint keeps the product context even without a demonstrative pronoun',()=>{
 const history=[{role:'visitor',content:'How much is the Studio garden room?'},{role:'agent',grounded:true,content:'The Studio starts at £18,500 including VAT.'}];
 assert.match(contextualQuery('My budget is only five thousand pounds. What could work for me?',history),/Studio garden room/);
 assert.equal(contextualQuery('What are your opening hours?',history),'What are your opening hours?');
});
import { conversationTimeFormat } from '../../server/shared/conversation.ts';
import { slotLabel } from '../../server/shared/calendar.ts';

test('approved answers and calendar labels follow the selected time format', () => {
  assert.equal(conversationTimeFormat('Open from 9am to 2.30pm, email info@example.com.', '24'), 'Open from 09:00 to 14:30, email info@example.com.');
  assert.equal(conversationTimeFormat('We open at 09:00 and close at 14:30.', '12'), 'We open at 9am and close at 2.30pm.');
  assert.match(slotLabel('2026-07-01T13:30:00Z', 'Europe/London', '24'), /14:30$/);
  assert.match(slotLabel('2026-07-01T13:30:00Z', 'Europe/London', '12'), /2\.30pm$/);
});

test('questions about the assistant or the next topic do not replay business knowledge',()=>{
 assert.match(conversationalReply('Okay, so, why am I talking to you','The Dressing Rooms Bridal'),/AI assistant for The Dressing Rooms Bridal/);
 assert.equal(conversationalReply('Okay, anything else'),'What would you like to find out next?');
 assert.equal(conversationalReply('Anything else about the Marion gown?'),'');
 assert.equal(conversationalReply('That answers my question, thanks.'),'Glad I could help.');
 assert.equal(conversationalReply('I’m all set.'),'Glad I could help.');
});

test('a short reply to a grounded follow-up keeps the earlier goal in the query',()=>{
 const history=[{role:'visitor',content:'I’m looking for a wedding dress'},{role:'agent',grounded:true,content:'We have several styles. Which shape do you normally like?'}];
 assert.match(contextualQuery('Something less formal',history),/looking for a wedding dress/);
 assert.equal(contextualQuery('Where is the shop?',history),'Where is the shop?');
});
