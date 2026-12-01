import test from 'node:test';
import assert from 'node:assert/strict';
import {configuredRequestType,handoffRequestType,handoffOffer} from '../../server/shared/request-type.mjs';

test('the configured next step defaults new qualified journeys without overriding an explicit visitor request',()=>{
 const config={behaviour:{requestType:'appointment'}};
 assert.equal(handoffRequestType(config,{},'Our offer on a house has been accepted'),'appointment');
 assert.equal(handoffRequestType(config,{},'Please call me back'),'callback');
 assert.equal(handoffRequestType({behaviour:{requestType:'callback'}},{},'Please book an appointment'),'appointment');
 assert.equal(handoffRequestType(config,{guided_request_type:'callback'},'Yes please'),'callback');
 assert.equal(configuredRequestType({service_label:'Initial consultation'}),'appointment');
 assert.equal(configuredRequestType({request_type:'callback',service_label:'Initial consultation'}),'callback');
 assert.equal(configuredRequestType({request_type:'unapproved-action'}),'callback');
 assert.match(handoffOffer('appointment','internal'),/book an appointment/);assert.match(handoffOffer('appointment','manual'),/request an appointment/);assert.match(handoffOffer('callback','internal'),/call you/);
 assert.equal(handoffOffer('callback','internal','The team can help. Would you prefer a call tomorrow?'),'Would you prefer a call tomorrow?');
 assert.equal(handoffOffer('callback','internal','I can arrange a call.'),handoffOffer('callback','internal'));
});
