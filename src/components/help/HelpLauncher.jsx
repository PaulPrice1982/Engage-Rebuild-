import {useState} from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import {CircleHelp,X} from 'lucide-react';
import AskDetentPanel from '@/components/help/AskDetentPanel';
import {SECTION_COPY} from '@/lib/workspaceNavigation';
// In-console help (09/12/2026): the Ask Detent button in the header of every customer console screen. It opens a
// side panel over the current screen (nothing is lost underneath) with the help chat, the guides for that screen first
// and Talk to a person. Radix Dialog keeps keyboard focus inside the panel, closes it with Escape and puts focus back
// on the button. The conversation is kept here, so closing and reopening the panel does not lose it. Customer portal
// only: the visitor widget and the Command Centre platform pages never render it.
export default function HelpLauncher({workspaceId,section='',canHandOff=true}){
 // ConsoleLayout keys this by workspace, so another workspace starts a new conversation.
 const [open,setOpen]=useState(false),[messages,setMessages]=useState([]);
 const screen=SECTION_COPY[section]?.[0]||'';
 return <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
  <DialogPrimitive.Trigger asChild><button type="button" className="ep-help-button" aria-haspopup="dialog" title="Ask Detent: help with this screen or talk to a person"><CircleHelp aria-hidden="true" strokeWidth={1.75}/><span>Ask Detent</span></button></DialogPrimitive.Trigger>
  <DialogPrimitive.Portal>
   <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/20"/>
   <DialogPrimitive.Content className="ep-help-drawer fixed inset-y-0 right-0 z-50 w-full max-w-md overflow-y-auto border-l bg-background p-5 shadow-lg focus:outline-none">
    <div className="mb-4 flex items-start justify-between gap-3">
     <div><DialogPrimitive.Title className="text-lg font-semibold">Ask Detent help</DialogPrimitive.Title><DialogPrimitive.Description className="mt-1 text-xs text-muted-foreground">{screen?'You are on '+screen+'. ':''}Ask how to do something, read a guide or talk to a person. Press Escape to close.</DialogPrimitive.Description></div>
     <DialogPrimitive.Close className="rounded-sm p-1 opacity-80 hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Close help"><X aria-hidden="true" className="h-4 w-4"/></DialogPrimitive.Close>
    </div>
    <AskDetentPanel workspaceId={workspaceId} section={section} compact showHeading={false} canHandOff={canHandOff} conversation={{messages,setMessages}} onNavigate={()=>setOpen(false)}/>
   </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
 </DialogPrimitive.Root>;
}
