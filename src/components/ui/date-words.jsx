import {cloneElement,useId} from 'react';
import {dateWords,dateTimeWords} from '@/lib/dateWords';

// Wraps a native date or datetime-local field and shows its value in words in UK form under it ("Thursday 17 December
// 2026", or "Thu 17 Dec 2026, 14:30 UK time" for a date and time in the business's zone), so the browser's own
// format (12/17/2026 for English (United States)) does not matter. The words describe the field for screen readers
// (aria-describedby); its name is unchanged. inline keeps the field in a line of text.
/** @param {{children:any,zone?:string,inline?:boolean,className?:string}} props */
export default function DateWords({children,zone='',inline=false,className=''}){
 const id=useId();
 const field=children?.props||{},time=field.type==='datetime-local';
 const text=time?dateTimeWords(field.value,zone):dateWords(field.value);
 const describedBy=[field['aria-describedby'],id].filter(Boolean).join(' ');
 return <span className={(inline?'inline-flex align-middle':'flex')+' min-w-0 max-w-full flex-col items-start '+className} data-date-field="">
  {cloneElement(children,{'aria-describedby':describedBy})}
  <span id={id} className="mt-1 text-xs font-normal text-muted-foreground" data-date-words="">{text}</span>
 </span>;
}
