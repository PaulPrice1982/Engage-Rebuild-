// v0.10 visual flow designer: layout and plain-English edits (src/lib/conversationFlow.js). Every edit keeps the
// business's flow valid for the same runtime checks as before. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {flowLayout,addStepAfter,addRoute,removeStep,renameRoute,describeConditions,conceptLabel,conceptFromLabel,conceptOptions,testedPath,BOX} from '../../src/lib/conversationFlow.js';
import {validateGraph} from '../../server/shared/conversation-web.ts';

const GRAPH={routes:[{id:'bridal',label:'Wedding dresses',entry:'welcome'},{id:'alter',label:'Alterations',entry:'alter_start'}],
 nodes:[{id:'welcome',purpose:'Welcome and ask the date'},{id:'style',purpose:'Ask about style',follow_up_concepts:['custom.dress_style']},{id:'book',purpose:'Offer an appointment',outcome:'booking_link'},{id:'alter_start',purpose:'Explain alterations'}],
 edges:[{id:'e1',from:'welcome',to:'style',priority:10,on:'visitor_input',when:[{fact:'purchase.timeframe',op:'exists'}]},{id:'e2',from:'style',to:'book',priority:10,on:'visitor_input'}]};

test('each conversation is a band, steps run left to right, and every connection is drawn',()=>{
 const layout=flowLayout(GRAPH),at=(id:string)=>layout.boxes.find(b=>b.id===id)!;
 assert.equal(layout.bands.length,2);
 assert.ok(at('welcome').x<at('style').x&&at('style').x<at('book').x);
 assert.equal(at('welcome').y,at('style').y);
 assert.ok(at('alter_start').y>at('welcome').y+BOX.height);
 assert.equal(layout.lines.length,2);
 assert.equal(layout.lines[0].label,'If When they need it is known');
});

test('adding, removing and renaming keep the flow valid',()=>{
 assert.equal(validateGraph(GRAPH).valid,true,JSON.stringify(validateGraph(GRAPH).errors));
 const added=addStepAfter(GRAPH,'style','Ask who is coming');
 assert.equal(validateGraph(added.graph).valid,true,JSON.stringify(validateGraph(added.graph).errors));
 assert.ok(added.graph.edges.some((e:any)=>e.from==='style'&&e.to===added.id));
 const route=addRoute(added.graph,'Bridesmaid dresses');
 assert.equal(validateGraph(route.graph).valid,true,JSON.stringify(validateGraph(route.graph).errors));
 assert.equal(route.graph.routes.at(-1).label,'Bridesmaid dresses');
 const removed=removeStep(route.graph,'style');
 assert.equal(validateGraph(removed).valid,true,JSON.stringify(validateGraph(removed).errors));
 assert.ok(removed.edges.some((e:any)=>e.from==='welcome'&&e.to==='book'),'What led into the removed step now leads to the next one');
 const entryRemoved=removeStep(GRAPH,'welcome');
 assert.equal(entryRemoved.routes.find((r:any)=>r.id==='bridal').entry,'style','A conversation keeps a first step');
 assert.equal(renameRoute(GRAPH,'alter','Alterations and fittings').routes[1].label,'Alterations and fittings');
});

test('details are named in plain English, and a business can add its own',()=>{
 assert.equal(conceptLabel('purchase.budget'),'Budget');assert.equal(conceptLabel('custom.dress_style'),'Dress style');
 assert.equal(conceptFromLabel('Wedding date'),'custom.wedding_date');assert.equal(conceptFromLabel('budget'),'purchase.budget');
 assert.ok(conceptOptions(GRAPH).some(o=>o.value==='custom.dress_style'&&o.label==='Dress style'));
 assert.equal(describeConditions([{fact:'purchase.budget',op:'missing'}]),'If Budget is not known yet');
 assert.deepEqual(testedPath({steps:[{node:'welcome'},{node:'style'},{node:'style'},{node:null}]}),['welcome','style']);
});
