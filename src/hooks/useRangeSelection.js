import {useCallback,useEffect,useRef,useState} from 'react';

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

/**
 * @param {{selected: string[], setSelected: (next: string[]) => void, resetKey?: unknown}} options
 */
export function useRangeSelection({selected,setSelected,resetKey=''}){
 const anchor=useRef(null);
 // The latest selection, so two quick ticks before React re-renders both count.
 const latest=useRef(selected);
 latest.current=selected;
 const keyShift=useRef(false);
 const clickShift=useRef(false);
 const [announcement,setAnnouncement]=useState('');
 useEffect(()=>{anchor.current=null;setAnnouncement('');},[resetKey]);

 const clearAnchor=useCallback(()=>{anchor.current=null;},[]);

 const toggle=useCallback((id,ids,shift=false)=>{
  const result=nextRangeSelection({selected:latest.current,ids,anchor:anchor.current,target:id,shift});
  anchor.current=result.anchor;
  latest.current=result.selected;
  setSelected(result.selected);
  // Only a range change is announced here; a plain tick clears it so a stale count is never left behind.
  setAnnouncement(result.range>1?result.selected.length+' selected':'');
  if(result.range>1){
   // A Shift-click can extend the browser's text selection; clear it so the page does not flash highlighted.
   try{globalThis.getSelection?.()?.removeAllRanges?.();}catch{/* nothing selected */}
  }
  return result;
 },[setSelected]);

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
 const input=useCallback((id,ids)=>({...handlers(),onChange:()=>{toggle(id,ids,take());}}),[handlers,toggle]);
 /** Props for the Radix Checkbox in components/ui/checkbox. */
 const radix=useCallback((id,ids)=>({...handlers(),onCheckedChange:()=>{toggle(id,ids,take());}}),[handlers,toggle]);

 // For a list that already has a live "N selected" count: one persistent role="status" element whose text is the
 // count, or, once a range has cleared everything, "0 selected". Using it instead of a second live region means each
 // range change is announced once.
 const countText=count=>count>0?count+' selected':announcement;

 return {toggle,input,radix,clearAnchor,announcement,countText,anchor};
}

export const RANGE_TIP='Tip: tick one item, then hold Shift and tick another to select everything in between.';
