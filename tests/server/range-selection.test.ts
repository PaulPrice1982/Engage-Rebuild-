// Build five: Shift-click range selection (src/hooks/useRangeSelection.js). Synthetic ids only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToString} from 'react-dom/server';
import {nextRangeSelection,useRangeSelection,RANGE_TIP} from '../../src/hooks/useRangeSelection.js';

const IDS=['r1','r2','r3','r4','r5','r6','r7','r8'];
const sorted=(list:string[])=>[...list].sort();

test('a plain tick toggles one row and sets the anchor', ()=>{
 const on=nextRangeSelection({selected:[],ids:IDS,anchor:null,target:'r2',shift:false});
 assert.deepEqual(on,{selected:['r2'],anchor:'r2',range:1,checked:true});
 const off=nextRangeSelection({selected:['r2','r5'],ids:IDS,anchor:'r2',target:'r5',shift:false});
 assert.deepEqual(off.selected,['r2']);
 assert.equal(off.anchor,'r5');
 assert.equal(off.checked,false);
});

test('Shift-tick selects every row from the anchor to the clicked row, inclusive, in either direction', ()=>{
 const down=nextRangeSelection({selected:['r2'],ids:IDS,anchor:'r2',target:'r6',shift:true});
 assert.deepEqual(sorted(down.selected),['r2','r3','r4','r5','r6']);
 assert.equal(down.anchor,'r2','the anchor stays put');
 assert.equal(down.range,5);
 const up=nextRangeSelection({selected:['r6'],ids:IDS,anchor:'r6',target:'r3',shift:true});
 assert.deepEqual(sorted(up.selected),['r3','r4','r5','r6']);
});

test('Shift-untick clears the range from the anchor to the clicked row', ()=>{
 const start=['r2','r3','r4','r5','r6'];
 const out=nextRangeSelection({selected:start,ids:IDS,anchor:'r2',target:'r4',shift:true});
 assert.equal(out.checked,false);
 assert.deepEqual(out.selected,['r5','r6']);
 assert.equal(out.anchor,'r2');
});

test('rows already selected outside the range are kept, and nothing is duplicated', ()=>{
 const out=nextRangeSelection({selected:['r8','r3'],ids:IDS,anchor:'r2',target:'r4',shift:true});
 assert.deepEqual(sorted(out.selected),['r2','r3','r4','r8']);
 assert.equal(new Set(out.selected).size,out.selected.length);
});

test('hidden or disabled rows are never selected by a range', ()=>{
 // r3 and r5 are filtered out (or cannot be ticked), so they are not in the ids shown.
 const shown=['r1','r2','r4','r6','r7'];
 const out=nextRangeSelection({selected:['r2'],ids:shown,anchor:'r2',target:'r7',shift:true});
 assert.deepEqual(sorted(out.selected),['r2','r4','r6','r7']);
 // A hidden row selected before the filter changed stays as it was: a range never touches it.
 const kept=nextRangeSelection({selected:['r3'],ids:shown,anchor:'r1',target:'r4',shift:true});
 assert.deepEqual(sorted(kept.selected),['r1','r2','r3','r4']);
});

test('Shift with no anchor, or an anchor no longer shown, behaves as a plain tick', ()=>{
 const none=nextRangeSelection({selected:[],ids:IDS,anchor:null,target:'r4',shift:true});
 assert.deepEqual(none,{selected:['r4'],anchor:'r4',range:1,checked:true});
 const gone=nextRangeSelection({selected:[],ids:['r4','r5'],anchor:'r1',target:'r5',shift:true});
 assert.deepEqual(gone.selected,['r5']);
 assert.equal(gone.anchor,'r5');
 const self=nextRangeSelection({selected:['r4'],ids:IDS,anchor:'r4',target:'r4',shift:true});
 assert.deepEqual(self.selected,[]);
});

test('the hook: click sets the anchor, Shift-click selects the range, Shift-click again adjusts it', ()=>{
 let range:any=null;let selected:string[]=[];
 const setSelected=(next:string[])=>{selected=next;};
 renderToString(createElement(function Probe(){range=useRangeSelection({selected,setSelected,resetKey:'a'});return null;}));
 const fire=(id:string,shift:boolean)=>{
  const props=range.input(id,IDS);let prevented=false;
  props.onMouseDown({shiftKey:shift,preventDefault:()=>{prevented=true;}});
  props.onClick({shiftKey:shift,currentTarget:null});
  props.onChange({});
  return prevented;
 };
 assert.equal(fire('r2',false),false);
 assert.deepEqual(selected,['r2']);
 assert.equal(fire('r6',true),true,'Shift+mousedown is prevented so page text is not selected');
 assert.deepEqual(sorted(selected),['r2','r3','r4','r5','r6']);
 fire('r4',true);
 assert.deepEqual(sorted(selected),['r5','r6']);
 assert.equal(range.anchor.current,'r2');
});

test('the hook: Shift+Space on a focused checkbox extends from the anchor; plain Space toggles one', ()=>{
 let range:any=null;let selected:string[]=[];
 renderToString(createElement(function Probe(){range=useRangeSelection({selected,setSelected:(next:string[])=>{selected=next;}});return null;}));
 const key=(id:string,shift:boolean)=>{
  const props=range.input(id,IDS);
  props.onKeyDown({key:' ',shiftKey:shift});props.onKeyUp({key:' ',shiftKey:shift});
  props.onClick({shiftKey:false,currentTarget:null});props.onChange({});
 };
 key('r1',false);
 assert.deepEqual(selected,['r1']);
 key('r3',true);
 assert.deepEqual(sorted(selected),['r1','r2','r3']);
 key('r5',false);
 assert.deepEqual(sorted(selected),['r1','r2','r3','r5']);
 assert.equal(range.anchor.current,'r5');
});

test('the hook: Radix checkboxes use onCheckedChange with the same behaviour', ()=>{
 let range:any=null;let selected:string[]=[];
 renderToString(createElement(function Probe(){range=useRangeSelection({selected,setSelected:(next:string[])=>{selected=next;}});return null;}));
 const press=(id:string,shift:boolean)=>{const props=range.radix(id,IDS);props.onClick({shiftKey:shift,currentTarget:null});props.onCheckedChange(true);};
 press('r7',false);press('r4',true);
 assert.deepEqual(sorted(selected),['r4','r5','r6','r7']);
});

test('the help tip is plain UK English with no em dash', ()=>{
 assert.equal(RANGE_TIP,'Tip: tick one item, then hold Shift and tick another to select everything in between.');
 assert.ok(!RANGE_TIP.includes('—'));
});
