import {useCallback,useEffect,useRef} from 'react';

// Build five: Shift-click range selection for every list with row checkboxes and bulk actions.
// Behaviour matches email and file managers:
// - a plain tick or untick toggles that row and makes it the anchor;
// - Shift with a tick sets every row between the anchor and the clicked row (inclusive) to the clicked row's new
//   state, and the anchor stays put so repeated Shift ticks adjust the range;
// - ranges only ever cover the ids the caller passes, which must be the rows as currently shown (after filters,
//   search, sort and the current page) and only the rows that can be ticked, so hidden or disabled rows are never
//   selected by a range;
// - changing resetKey (filter, search, sort or page) forgets the anchor.

/**
 * Work out the next selection after a tick. Pure, so it can be unit tested without React.
 * @param {{selected: string[], ids: string[], anchor: string|null, target: string, shift: boolean}} input
 * @returns {{selected: string[], anchor: string|null, range: number, checked: boolean}}
 */
export function nextRangeSelection({selected,ids,anchor,target,shift}){
 const current=Array.isArray(selected)?selected:[];
 const order=Array.isArray(ids)?ids:[];
 const checked=!current.includes(target);
 const from=shift&&anchor!=null&&anchor!==target?order.indexOf(anchor):-1;
 const to=order.indexOf(target);
 if(from<0||to<0){
  return {selected:checked?[...current,target]:current.filter(id=>id!==target),anchor:target,range:1,checked};
 }
 const span=order.slice(Math.min(from,to),Math.max(from,to)+1);
 const inSpan=new Set(span);
 const next=checked?[...current,...span.filter(id=>!current.includes(id))]:current.filter(id=>!inSpan.has(id));
 return {selected:next,anchor,range:span.length,checked};
}

const sameSet=(a,b)=>{const x=Array.isArray(a)?a:[],y=Array.isArray(b)?b:[];if(x.length!==y.length)return false;const set=new Set(x);return y.every(id=>set.has(id));};

/**
 * @param {{selected: string[], setSelected: (next: string[]) => void, resetKey?: unknown, prune?: boolean}} options
 * resetKey: changes when the rows shown change (search, filter, sort, page or a reload). The anchor is forgotten and,
 * unless prune is false, selected rows that are no longer shown are dropped, as in Gmail.
 */
export function useRangeSelection({selected,setSelected,resetKey='',prune=true}){
 const anchor=useRef(null);
 // The latest selection, so two quick ticks before React re-renders both count.
 const latest=useRef(selected);
 // The selection this hook last produced. A selection that differs from it was changed some other way (Clear
 // selection, Select all, a bulk action or a reload): the anchor and any range announcement are then out of date.
 const own=useRef(selected);
 const rangeText=useRef('');
 // Once anything has been selected, the count always reads the real number, "0 selected" included.
 const touched=useRef(false);
 if(!sameSet(selected,own.current)){anchor.current=null;rangeText.current='';own.current=selected;}
 latest.current=selected;
 if(Array.isArray(selected)&&selected.length)touched.current=true;
 // Every row checkbox rendered in this render registers its id, so a view change can drop rows no longer shown.
 const shown=useRef(new Set());
 shown.current=new Set();
 const keyShift=useRef(false);
 const clickShift=useRef(false);

 const apply=useCallback((next,text)=>{latest.current=next;own.current=next;rangeText.current=text;setSelected(next);},[setSelected]);

 const first=useRef(true);
 useEffect(()=>{
  if(first.current){first.current=false;return;}
  anchor.current=null;rangeText.current='';
  if(!prune)return;
  const current=Array.isArray(latest.current)?latest.current:[];
  const kept=current.filter(id=>shown.current.has(id));
  if(kept.length!==current.length)apply(kept,kept.length+' selected');
 },[resetKey]);

 const clearAnchor=useCallback(()=>{anchor.current=null;},[]);

 const toggle=useCallback((id,ids,shift=false)=>{
  const result=nextRangeSelection({selected:latest.current,ids,anchor:anchor.current,target:id,shift});
  anchor.current=result.anchor;
  // Only a range change is announced; a plain tick clears it so a stale count is never left behind.
  apply(result.selected,result.range>1?result.selected.length+' selected':'');
  if(result.range>1){
   // A Shift-click can extend the browser's text selection; clear it so the page does not flash highlighted.
   try{globalThis.getSelection?.()?.removeAllRanges?.();}catch{/* nothing selected */}
  }
  return result;
 },[apply]);

 // Handlers shared by native and Radix checkboxes. onClick runs before onChange (native) and before
 // onCheckedChange (Radix), so the Shift state is known by the time the selection changes.
 const handlers=useCallback(()=>({
  onMouseDown:event=>{if(event.shiftKey)event.preventDefault();},
  onKeyDown:event=>{if(event.key===' '||event.key==='Spacebar')keyShift.current=event.shiftKey;},
  onKeyUp:event=>{if(event.key===' '||event.key==='Spacebar')keyShift.current=keyShift.current||event.shiftKey;},
  onClick:event=>{
   clickShift.current=!!event.shiftKey||keyShift.current;keyShift.current=false;
   // Shift+mousedown is prevented above to stop text selection, which also stops focus moving; restore it.
   if(event.shiftKey&&event.currentTarget&&globalThis.document?.activeElement!==event.currentTarget)event.currentTarget.focus?.({preventScroll:true});
  },
 }),[]);

 const take=()=>{const shift=clickShift.current;clickShift.current=false;return shift;};

 /** Props for a native <input type="checkbox">. */
 const input=(id,ids)=>{shown.current.add(id);return {...handlers(),onChange:()=>{toggle(id,ids,take());}};};
 /** Props for the Radix Checkbox in components/ui/checkbox. */
 const radix=(id,ids)=>{shown.current.add(id);return {...handlers(),onCheckedChange:()=>{toggle(id,ids,take());}};};

 // For a list that already has a live "N selected" count: one persistent role="status" element whose text is always
 // the real count (empty until something has been selected). Using it instead of a second live region means each
 // change is announced once.
 const countText=count=>count>0||touched.current?count+' selected':'';

 // For a list with no count of its own: text for a polite live region, set by a range change or by rows being dropped
 // when the view changes, and cleared by any other change.
 const announcement=rangeText.current;

 return {toggle,input,radix,clearAnchor,announcement,countText,anchor};
}

export const RANGE_TIP='Tip: tick one item, then hold Shift and tick another to select everything in between.';
