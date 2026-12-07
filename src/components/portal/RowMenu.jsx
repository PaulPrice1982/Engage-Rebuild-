import {useEffect,useRef,useState} from 'react';

// The v1.3 ellipsis (⋯) menu at the right of a record row. Outside click closes it; Escape closes it and returns focus
// to the trigger. Each item runs an existing handler supplied by the screen.
export default function RowMenu({label,items}){
 const [open,setOpen]=useState(false);
 const trigger=useRef(null),box=useRef(null);
 useEffect(()=>{
  if(!open)return;
  const outside=event=>{if(box.current&&!box.current.contains(event.target))setOpen(false);};
  const key=event=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();}};
  document.addEventListener('mousedown',outside);document.addEventListener('keydown',key);
  return ()=>{document.removeEventListener('mousedown',outside);document.removeEventListener('keydown',key);};
 },[open]);
 useEffect(()=>{if(open)box.current?.querySelector('[role=menuitem]')?.focus();},[open]);
 const shown=items.filter(Boolean);
 if(!shown.length)return null;
 return <div className="ep-menu" ref={box}>
  <button ref={trigger} type="button" className="ep-menu-trigger" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>⋯</button>
  {open&&<ul role="menu" aria-label={label} className="ep-menu-list">{shown.map(item=><li key={item.label} role="none"><button type="button" role="menuitem" disabled={item.disabled} className={item.danger?'ep-danger':undefined} onClick={()=>{setOpen(false);trigger.current?.focus();item.onSelect();}}>{item.label}</button></li>)}</ul>}
 </div>;
}
