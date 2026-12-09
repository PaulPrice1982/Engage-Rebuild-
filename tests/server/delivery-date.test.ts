// Delivery estimates (2026-12-09): estimatedDelivery(settings, optionTitle, orderedAt) worked out from the business's
// own rules only. Cut-off in Europe/London time (BST and GMT), dispatch days, close-downs, England and Wales bank
// holidays, processing days, transit counted in working days, ranges, and no estimate at all when the option has no
// transit days. December 2026 is GMT, so UTC times there are London times.
import test from 'node:test';
import assert from 'node:assert/strict';
import {estimatedDelivery,deliveryEstimateText,formatDeliveryWindow,validDeliveryRules,deliveryRules,DeliveryRulesError,DEFAULT_DELIVERY_RULES} from '../../server/shared/commerce/delivery-date.ts';
import {ENGLAND_AND_WALES_BANK_HOLIDAYS,BANK_HOLIDAY_YEARS} from '../../server/shared/commerce/bank-holidays.ts';

const rules=(delivery:any={})=>({delivery:{...DEFAULT_DELIVERY_RULES,options:[{title:'Standard delivery',min_days:1,max_days:1},{title:'Tracked 48',min_days:1,max_days:3}],...delivery}});
const next=(settings:any,at:string,option='Standard delivery')=>estimatedDelivery(settings,option,at);

test('the defaults are Monday to Friday, a 14:00 cut-off, no processing days and no options',()=>{
 assert.deepEqual(DEFAULT_DELIVERY_RULES,{dispatch_days:[1,2,3,4,5],cutoff:'14:00',processing_days:0,options:[],closures:[]});
 assert.deepEqual(deliveryRules({}),DEFAULT_DELIVERY_RULES);
});

test('cut-off: an order just before 14:00 is dispatched that day, one at or just after 14:00 the next dispatch day',()=>{
 // Wednesday 9 December 2026.
 assert.deepEqual(next(rules(),'2026-12-09T13:59:00Z'),{earliest:'2026-12-10',latest:'2026-12-10'});
 assert.deepEqual(next(rules(),'2026-12-09T14:00:00Z'),{earliest:'2026-12-11',latest:'2026-12-11'});
 assert.deepEqual(next(rules(),'2026-12-09T14:01:00Z'),{earliest:'2026-12-11',latest:'2026-12-11'});
 // A business with a different cut-off.
 assert.deepEqual(next(rules({cutoff:'11:30'}),'2026-12-09T11:45:00Z'),{earliest:'2026-12-11',latest:'2026-12-11'});
});

test('a Friday afternoon order is dispatched on Monday and arrives on Tuesday',()=>{
 const estimate=next(rules(),'2026-12-11T15:30:00Z');
 assert.deepEqual(estimate,{earliest:'2026-12-15',latest:'2026-12-15'});
 assert.equal(deliveryEstimateText(estimate),'Estimated delivery: Tue 15 Dec');
 // A Saturday or Sunday order is the same: Monday dispatch.
 assert.deepEqual(next(rules(),'2026-12-12T09:00:00Z'),{earliest:'2026-12-15',latest:'2026-12-15'});
 assert.deepEqual(next(rules(),'2026-12-13T09:00:00Z'),{earliest:'2026-12-15',latest:'2026-12-15'});
});

test('the BST change weekends: the cut-off is London time, not UTC',()=>{
 // Clocks go back on Sunday 25 October 2026. Friday 23 October 13:30 UTC is 14:30 BST: after the cut-off.
 assert.deepEqual(next(rules(),'2026-10-23T13:30:00Z'),{earliest:'2026-10-27',latest:'2026-10-27'});
 assert.deepEqual(next(rules(),'2026-10-23T12:59:00Z'),{earliest:'2026-10-26',latest:'2026-10-26'},'13:59 BST is before the cut-off');
 // Monday 26 October 13:30 UTC is 13:30 GMT: before the cut-off.
 assert.deepEqual(next(rules(),'2026-10-26T13:30:00Z'),{earliest:'2026-10-27',latest:'2026-10-27'});
 // Saturday 24 October 23:30 UTC is already Sunday 00:30 in London; still a Monday dispatch.
 assert.deepEqual(next(rules({dispatch_days:[1,2,3,4,5,6]}),'2026-10-24T23:30:00Z'),{earliest:'2026-10-27',latest:'2026-10-27'});
 // Clocks go forward on Sunday 29 March 2026. Friday 27 March 13:30 UTC is 13:30 GMT (before); Monday 30 March
 // 13:30 UTC is 14:30 BST (after).
 assert.deepEqual(next(rules(),'2026-03-27T13:30:00Z'),{earliest:'2026-03-30',latest:'2026-03-30'});
 assert.deepEqual(next(rules(),'2026-03-30T13:30:00Z'),{earliest:'2026-04-01',latest:'2026-04-01'});
});

test('Christmas and New Year bank holidays: no dispatch and no transit on them',()=>{
 // Wednesday 23 December, before the cut-off: dispatched that day; 1 to 3 working days skips Christmas Day (Fri 25),
 // the weekend and the Boxing Day substitute (Mon 28).
 const christmas=next(rules(),'2026-12-23T10:00:00Z','Tracked 48');
 assert.deepEqual(christmas,{earliest:'2026-12-24',latest:'2026-12-30'});
 assert.equal(deliveryEstimateText(christmas),'Estimated delivery: between Thu 24 and Wed 30 Dec');
 // Christmas Eve after the cut-off: the next dispatch day is Tuesday 29 December.
 assert.deepEqual(next(rules(),'2026-12-24T15:00:00Z'),{earliest:'2026-12-30',latest:'2026-12-30'});
 // New Year's Eve after the cut-off: Friday 1 January is a bank holiday, so dispatch is Monday 4 January.
 const newYear=next(rules(),'2026-12-31T15:00:00Z','Tracked 48');
 assert.deepEqual(newYear,{earliest:'2027-01-05',latest:'2027-01-07'});
 assert.equal(deliveryEstimateText(newYear),'Estimated delivery: between Tue 5 and Thu 7 Jan');
 // Across the year end the months are both named.
 assert.equal(deliveryEstimateText(next(rules(),'2026-12-30T10:00:00Z','Tracked 48')),'Estimated delivery: between Thu 31 Dec and Tue 5 Jan');
 // 2027: Christmas Day and Boxing Day fall at the weekend, so Monday 27 and Tuesday 28 are the substitute days.
 assert.deepEqual(next(rules(),'2027-12-24T10:00:00Z'),{earliest:'2027-12-29',latest:'2027-12-29'});
});

test('a close-down range stops dispatch (not carriers), and a single closed day works too',()=>{
 const closed=rules({closures:[{from:'2026-12-21',to:'2027-01-01'}]});
 // Friday 18 December after the cut-off: nothing is dispatched until Monday 4 January.
 assert.deepEqual(next(closed,'2026-12-18T15:00:00Z','Tracked 48'),{earliest:'2027-01-05',latest:'2027-01-07'});
 // Before the cut-off on Friday 18 December it still goes that day, and transit runs through the close-down.
 assert.deepEqual(next(closed,'2026-12-18T10:00:00Z','Tracked 48'),{earliest:'2026-12-21',latest:'2026-12-23'});
 const oneDay=rules({closures:[{from:'2026-12-10',to:'2026-12-10'}]});
 assert.deepEqual(next(oneDay,'2026-12-09T15:00:00Z'),{earliest:'2026-12-14',latest:'2026-12-14'},'Thursday closed, so Friday dispatch, Monday delivery');
});

test('processing days move dispatch on by that many dispatch days',()=>{
 // Monday 7 December before the cut-off, 2 processing days: dispatched Wednesday 9, delivered Thursday 10.
 assert.deepEqual(next(rules({processing_days:2}),'2026-12-07T10:00:00Z'),{earliest:'2026-12-10',latest:'2026-12-10'});
 // Thursday 10 December, 2 processing days: Friday, Monday; dispatched Monday 14, delivered Tuesday 15.
 assert.deepEqual(next(rules({processing_days:2}),'2026-12-10T10:00:00Z'),{earliest:'2026-12-15',latest:'2026-12-15'});
 // After the cut-off the count starts from the next dispatch day.
 assert.deepEqual(next(rules({processing_days:1}),'2026-12-10T15:00:00Z'),{earliest:'2026-12-15',latest:'2026-12-15'});
});

test('a range estimate reads "between ... and ..."',()=>{
 const estimate=next(rules(),'2026-12-11T15:00:00Z','Tracked 48');
 assert.deepEqual(estimate,{earliest:'2026-12-15',latest:'2026-12-17'});
 assert.equal(deliveryEstimateText(estimate),'Estimated delivery: between Tue 15 and Thu 17 Dec');
 assert.equal(formatDeliveryWindow({earliest:'2026-09-29',latest:'2026-10-01'}),'between Tue 29 Sep and Thu 1 Oct');
 // Option names match as the store writes them, ignoring case and spacing.
 assert.deepEqual(next(rules(),'2026-12-11T15:00:00Z',' tracked  48 '),estimate);
});

test('no configuration gives null, never a guessed date',()=>{
 assert.equal(estimatedDelivery({},'Standard delivery','2026-12-09T10:00:00Z'),null,'no rules saved');
 assert.equal(estimatedDelivery({delivery:{}},'Standard delivery','2026-12-09T10:00:00Z'),null,'rules with no options');
 assert.equal(next(rules(),'2026-12-09T10:00:00Z','Next day delivery'),null,'an option with no transit days');
 assert.equal(next(rules(),'2026-12-09T10:00:00Z',''),null,'no option chosen');
 assert.equal(next(rules(),'not a date'),null);
 assert.equal(deliveryEstimateText(null),'');
 // Outside the embedded bank holiday years there is no estimate rather than one that might miss a holiday.
 assert.equal(next(rules(),'2028-12-29T15:00:00Z','Tracked 48'),null);
 assert.equal(next(rules(),'2025-12-01T10:00:00Z'),null);
 // A damaged saved record gives no estimate rather than a wrong one.
 assert.equal(estimatedDelivery({delivery:{dispatch_days:[],options:[{title:'Standard delivery',min_days:1,max_days:1}]}},'Standard delivery','2026-12-09T10:00:00Z'),null);
});

test('Saturday dispatch enabled: a Friday afternoon order goes on Saturday; transit still counts working days only',()=>{
 const saturday=rules({dispatch_days:[1,2,3,4,5,6]});
 assert.deepEqual(next(saturday,'2026-12-11T15:00:00Z'),{earliest:'2026-12-14',latest:'2026-12-14'},'dispatched Sat 12, one working day is Mon 14');
 assert.deepEqual(next(saturday,'2026-12-12T10:00:00Z','Tracked 48'),{earliest:'2026-12-14',latest:'2026-12-16'},'Saturday before the cut-off goes that day');
 assert.deepEqual(next(saturday,'2026-12-12T15:00:00Z'),{earliest:'2026-12-15',latest:'2026-12-15'},'Saturday after the cut-off: Monday dispatch');
 // Zero transit days means delivered on the dispatch day itself (for example local same-day delivery).
 assert.deepEqual(estimatedDelivery({delivery:{...saturday.delivery,options:[{title:'Same day',min_days:0,max_days:0}]}},'Same day','2026-12-12T10:00:00Z'),{earliest:'2026-12-12',latest:'2026-12-12'});
});

test('rules from the settings page are checked and tidied',()=>{
 const tidy=validDeliveryRules({dispatch_days:[5,1,1,3],cutoff:'09:15',processing_days:'1',options:[{title:'  Express   delivery ',min_days:'1',max_days:2},{title:'Unset',min_days:'',max_days:''},{title:'',min_days:'',max_days:''}],closures:[{from:'2026-12-24'},{from:'2026-08-01',to:'2026-08-14'}]});
 assert.deepEqual(tidy,{dispatch_days:[1,3,5],cutoff:'09:15',processing_days:1,options:[{title:'Express delivery',min_days:1,max_days:2}],closures:[{from:'2026-08-01',to:'2026-08-14'},{from:'2026-12-24',to:'2026-12-24'}]});
 const refused=(input:any,message:RegExp)=>assert.throws(()=>validDeliveryRules({...DEFAULT_DELIVERY_RULES,...input}),(e:any)=>e instanceof DeliveryRulesError&&message.test(e.message));
 refused({dispatch_days:[]},/at least one dispatch day/);
 refused({cutoff:'2pm'},/24-hour time/);
 refused({processing_days:31},/Processing days/);
 refused({options:[{title:'A',min_days:3,max_days:2}]},/must not be less than the minimum/);
 refused({options:[{title:'A',min_days:1,max_days:2},{title:'a',min_days:1,max_days:2}]},/listed twice/);
 refused({closures:[{from:'2026-12-24',to:'2026-12-20'}]},/cannot end before it starts/);
 refused({closures:[{from:'24/12/2026'}]},/as dates/);
});

test('the embedded bank holidays cover 2026 to 2028, are sorted and are all weekdays',()=>{
 assert.deepEqual(BANK_HOLIDAY_YEARS,{first:2026,last:2028});
 const dates=ENGLAND_AND_WALES_BANK_HOLIDAYS.map(h=>h.date);
 assert.deepEqual([...dates].sort(),dates);
 for(const year of [2026,2027,2028])assert.equal(dates.filter(d=>d.startsWith(String(year))).length,8,String(year));
 for(const date of dates)assert.ok(![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay()),date+' is a weekday');
});
