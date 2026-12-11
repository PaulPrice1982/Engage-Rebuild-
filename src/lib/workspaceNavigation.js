export const WORKSPACE_SECTIONS=[
 {id:'dashboard',label:'Dashboard',icon:'LayoutDashboard'},
 {id:'connections',label:'Connections',icon:'Code2'},
 {id:'preferences',label:'Voice & region',icon:'AudioLines'},
 {id:'data',label:'Usage & data',icon:'UserRoundCog',staff:true},
 {id:'knowledge',label:'Knowledge',icon:'BookOpen'},
 // Listings catalogue: the customer's properties, vehicles, courses, rooms or holidays, shown to visitors as cards.
 {id:'catalogue',label:'Catalogue',icon:'LayoutGrid'},
 {id:'agent',label:'Assistant',icon:'Bot'},
 {id:'instant',label:'Instant replies',icon:'Zap'},
 {id:'bd',label:'Enquiry setup',icon:'ListChecks'},
 {id:'flows',label:'Conversation Web',icon:'GitBranch'},
 {id:'proactive',label:'Proactive messages',icon:'MessageSquare'},
 {id:'leads',label:'Leads',icon:'Users'},
 {id:'calendar',label:'Calendar',icon:'CalendarDays'},
 {id:'live',label:'Live conversations',icon:'MessagesSquare'},
 {id:'team',label:'Team calendars',icon:'Users'},
 {id:'content',label:'Content',icon:'BookOpen'},
 {id:'users',label:'Team access',icon:'UserRoundCog',staff:true},
 // build5 users: the customer admins' own Users page (portal only; staff use Team access above, so customer:true keeps it
 // out of the staff view).
 {id:'people',label:'Users',icon:'Users',customer:true},
 {id:'ai',label:'AI & voice',icon:'AudioLines',staff:true},
 // v0.7 staff console: the customer record, notes and timeline, and this customer's part of the staff audit log.
 {id:'company',label:'Company',icon:'Building2',staff:true},
 {id:'timeline',label:'Notes & timeline',icon:'NotebookPen',staff:true},
 {id:'audit',label:'Audit',icon:'ShieldCheck',staff:true},
 {id:'preview',label:'Try assistant',icon:'MessagesSquare'},
 {id:'embed',label:'Add to website',icon:'Code2'},
 {id:'conversations',label:'Conversations',icon:'History'},
 // v0.7 staff2 (support queue and customer care) START
 {id:'support',label:'Support',icon:'CircleHelp'},
 {id:'care',label:'Customer care',icon:'ShieldCheck',staff:true},
 // v0.7 staff2 END
 // v0.7: Detent Actions, tasks the assistant can carry out for visitors (Settings group).
 {id:'actions',label:'Detent Actions',icon:'Zap'},
 // v0.7 billing: customer Charges and the staff Plan and billing page (Settings group).
 {id:'charges',label:'Charges',icon:'Receipt'},
 {id:'billing',label:'Plan and billing',icon:'Receipt',staff:true},
 // v0.7 commerce: the retailer's store and payment settings, and (Detent staff) the customer's orders and exceptions.
 {id:'shop',label:'Shop and payments',icon:'ShoppingBasket'},
 {id:'orders',label:'Orders',icon:'Receipt',staff:true},
 // v0.7 seller: "Your best seller", the style of the business's best salesperson (customer and staff).
 {id:'seller',label:'Your best seller',icon:'Award'},
];
export const workspaceSections=adminMode=>WORKSPACE_SECTIONS.filter(item=>adminMode?!item.customer:!item.staff);
// v0.7 day-one gating: sections that exist only for customers Detent staff have given the feature (server/shared/
// entitlements.ts). The server sends the customer's list as workspace.entitlements; a workspace record without it (the
// staff view, or a record returned by a save) falls back to the staff switches saved on the workspace. Off by default.
export const ENTITLED_SECTIONS={shop:'commerce_v1',proactive:'proactive_v1',live:'live_handover_v1',actions:'detent_actions_v1'};
export function workspaceEntitlements(workspace){
 if(Array.isArray(workspace?.entitlements))return workspace.entitlements;
 const on=Array.isArray(workspace?.capabilities)?workspace.capabilities:[],off=Array.isArray(workspace?.capabilities_off)?workspace.capabilities_off:[];
 return Object.values(ENTITLED_SECTIONS).filter(key=>on.includes(key)&&!off.includes(key));
}
export const sectionEntitled=(entitlements,id)=>!ENTITLED_SECTIONS[id]||(Array.isArray(entitlements)?entitlements:workspaceEntitlements(entitlements)).includes(ENTITLED_SECTIONS[id]);
export const ADMIN_WORKSPACE_GROUPS=[
 {id:'assistant',label:'Assistant',icon:'Bot',sections:['knowledge','catalogue','agent','seller','instant','preview','embed']},
 {id:'enquiries',label:'Enquiries',icon:'Phone',sections:['live','leads','bd','flows','proactive','calendar','team','content']},
 {id:'activity',label:'Activity',icon:'History',sections:['dashboard','conversations','support']},// v0.7 staff2: support
  {id:'settings',label:'Settings',icon:'UserRoundCog',sections:['users','ai','preferences','connections','actions','shop','orders','data','charges','billing','company','timeline','audit','care']},// v0.7 actions: actions; staff: company, timeline, audit; staff2: care; billing: charges, billing; commerce: shop, orders
];
export function currentWorkspaceSection(value,adminMode){if(value==='crm')value='leads';return workspaceSections(adminMode).some(item=>item.id===value)?value:'dashboard';}
// Customer portal layout (Engage v1.3 design): three groups, with Settings expandable, then a Help group with Ask Detent
// (in-console help, 09/12/2026, rendered by ConsoleLayout). Conversations, Try assistant and
// Add to website sit at the end of Settings; Ask Detent is its own page. Security & access, Data & integrations and About
// are proposals in the design with no product route yet, so they are not shown to customers.
export const PORTAL_GROUPS=[
 {id:'workspace',label:'Workspace',sections:['dashboard','instant','flows','knowledge','catalogue']},// catalogue: listings catalogue
 {id:'growth',label:'Growth',sections:['live','bd','seller','proactive','leads','calendar','team','content']},
 {id:'settings',label:'Settings',expandable:true,sections:['preferences','agent','people','connections','actions','shop','charges','conversations','preview','embed','support']},// build5 users: people// v0.7 actions: actions; staff2: support; billing: charges; commerce: shop
];
// Page heading and one-line description shown in the portal header for each section.
export const SECTION_COPY={
 dashboard:['Dashboard','Here’s how Engage is performing on your website.'],
 instant:['Instant replies','Manage the common questions your assistant answers straight away.'],
 flows:['Conversation Web','Build and test the paths your assistant follows during a conversation.'],
 knowledge:['Knowledge','Manage approved sources and review improvements the assistant can use.'],
 catalogue:['Catalogue','The properties, vehicles, courses, rooms or holidays the assistant can show visitors as cards.'],
 bd:['Enquiry setup','Set up callbacks, qualification questions and routing.'],
 seller:['Your best seller','Teach your assistant to come across like your best salesperson. Style only: facts still come from your knowledge.'],// v0.7 seller
 proactive:['Proactive messages','Greet visitors at the right moment with messages that start a conversation.'],
 leads:['Leads','Find and follow up callback and booking requests.'],
 calendar:['Calendar','Manage appointments, working hours and unavailable time.'],
 live:['Live conversations','Take over a chat when a visitor asks to speak to a person.'],
 team:['Team calendars','Route meetings to the right person in your team.'],
 content:['Content','Choose the brochures and guides the assistant may email to visitors.'],
 preferences:['Voice & region','Set the assistant’s voice and regional preferences.'],
 agent:['Assistant','Configure the assistant’s identity and conversation behaviour.'],
 people:['Users','Invite colleagues, choose what each person can do, and see every change to who has access.'],// build5 users
 connections:['Connections','Choose where conversation handovers are emailed, review connections and suggest integrations.'],
 actions:['Detent Actions','Let your assistant carry out tasks for visitors, such as checking an order or booking a callback.'],
 conversations:['Conversations','Review conversations and spot where the assistant can improve.'],
 preview:['Try assistant','Try the assistant and check how it answers before visitors do.'],
 embed:['Add to website','Install the assistant on your website and check the launcher.'],
 charges:['Charges','Your plan, what you have used and what this month is likely to cost. A statement, not an invoice.'],
 shop:['Shop and payments','Connect your store and payments, and choose whether visitors can buy through the assistant.'],
 help:['Ask Detent','Ask a question about Engage or browse the help library.'],
 support:['Support','Raise a request with Detent support and follow the replies.'],// v0.7 staff2
};
// Staff view of a customer workspace (Command Centre). Staff see the same portal groups as the customer, then a Staff
// group with the Detent-only sections, so nothing customer-facing moves when staff open a workspace.
export const STAFF_PORTAL_GROUP={id:'staff',label:'Staff',sections:WORKSPACE_SECTIONS.filter(item=>item.staff).map(item=>item.id)};
// Header copy for the Staff sections, which customers never see.
export const STAFF_SECTION_COPY={
 data:['Usage & data','Set usage alerts, data retention and upgrade or credit requests for this customer.'],
 users:['Team access','Manage who in this customer’s business can sign in to the workspace.'],
 ai:['AI & voice','Choose the answer provider, voice and feature switches for this customer.'],
 company:['Company','Company details, contacts, account manager, tags and lifecycle stage for this customer.'],
 timeline:['Notes & timeline','Staff-only notes and everything that has happened on this account, newest first.'],
 audit:['Audit','Every staff change made to this customer, from the staff audit log.'],
 care:['Customer care','Health score, onboarding checklist, operations and emails for this customer.'],// v0.7 staff2
 billing:['Plan and billing','Assign this customer’s plan, prices, discount and dates, and check their charges.'],
 orders:['Orders','This customer’s assistant orders, their audit trails and reconciliation exceptions.'],
};
