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

test('dragging a step saves its position, the layout honours it, and Tidy layout clears it',async()=>{
 const {setStepPosition,clearPositions}=await import('../../src/lib/conversationFlow.js');
 const moved=setStepPosition(GRAPH,'book',901,402);
 assert.deepEqual(moved.nodes.find((n:any)=>n.id==='book').layout,{x:900,y:404},'Snapped to a 4px grid');
 assert.equal(validateGraph(moved).valid,true,JSON.stringify(validateGraph(moved).errors));
 const box=flowLayout(moved).boxes.find(b=>b.id==='book')!;assert.deepEqual([box.x,box.y],[900,404]);
 assert.equal(validateGraph({...GRAPH,nodes:GRAPH.nodes.map(n=>n.id==='book'?{...n,layout:{x:-1,y:'a'}}:n)}).valid,false,'An invalid position is refused');
 assert.equal(clearPositions(moved).nodes.some((n:any)=>n.layout),false);
});

test('dragging one step onto another connects them; branches are edited, ordered and deleted, and stay valid',async()=>{
 const {addConnection,updateConnection,removeConnection,movePath,pathsFrom,makeCondition,conditionValueText}=await import('../../src/lib/conversationFlow.js');
 const self=addConnection(GRAPH,'style','style');assert.equal(self.id,'');assert.equal(self.graph,GRAPH,'A step is never connected to itself');
 const again=addConnection(GRAPH,'welcome','style');assert.equal(again.id,'e1','An existing connection is reused');
 const {graph,id}=addConnection(GRAPH,'welcome','book');
 assert.equal(validateGraph(graph).valid,true,JSON.stringify(validateGraph(graph).errors));
 assert.deepEqual(pathsFrom(graph,'welcome').map((e:any)=>e.id),[id,'e1'],'A new path is checked first, with its own priority');
 const ordered=movePath(graph,id,1);
 assert.deepEqual(pathsFrom(ordered,'welcome').map((e:any)=>e.id),['e1',id]);
 assert.equal(validateGraph(ordered).valid,true);
 const conditions=[makeCondition('purchase.budget','gt','£1,500'),makeCondition('custom.dress_style','in','lace, satin'),makeCondition('custom.wedding_date','missing')];
 assert.deepEqual(conditions,[{fact:'purchase.budget',op:'gt',value:1500},{fact:'custom.dress_style',op:'in',value:['lace','satin']},{fact:'custom.wedding_date',op:'missing'}]);
 assert.equal(makeCondition('purchase.budget','eq',''),null,'Incomplete conditions are not built');
 assert.equal(conditionValueText(conditions[1]),'lace, satin');
 const branched=updateConnection(ordered,id,{when:conditions,on:'visitor_input'});
 assert.equal(validateGraph(branched).valid,true,JSON.stringify(validateGraph(branched).errors));
 assert.equal(describeConditions(branched.edges.find((e:any)=>e.id===id).when),'If Budget is more than 1500 and Dress style is one of lace, satin and Wedding date is not known yet');
 assert.equal('when' in updateConnection(branched,id,{when:[]}).edges.find((e:any)=>e.id===id),false,'No conditions: always taken');
 assert.equal(removeConnection(branched,id).edges.some((e:any)=>e.id===id),false);
});
