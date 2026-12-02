export const WORKSPACE_SECTIONS=[
 {id:'dashboard',label:'Dashboard',icon:'LayoutDashboard'},
 {id:'connections',label:'Connections',icon:'Code2'},
 {id:'preferences',label:'Voice & region',icon:'AudioLines'},
 {id:'data',label:'Usage & data',icon:'UserRoundCog',staff:true},
 {id:'knowledge',label:'Knowledge',icon:'BookOpen'},
 {id:'agent',label:'Assistant',icon:'Bot'},
 {id:'instant',label:'Instant replies',icon:'Zap'},
 {id:'bd',label:'Enquiry setup',icon:'ListChecks'},
 {id:'flows',label:'Conversation flows',icon:'GitBranch'},
 {id:'leads',label:'Leads',icon:'Users'},
 {id:'calendar',label:'Calendar',icon:'CalendarDays'},
 {id:'users',label:'Team access',icon:'UserRoundCog',staff:true},
 {id:'ai',label:'AI & voice',icon:'AudioLines',staff:true},
 {id:'preview',label:'Try assistant',icon:'MessagesSquare'},
 {id:'embed',label:'Add to website',icon:'Code2'},
 {id:'conversations',label:'Conversations',icon:'History'},
];
export const workspaceSections=adminMode=>WORKSPACE_SECTIONS.filter(item=>adminMode||!item.staff);
export const ADMIN_WORKSPACE_GROUPS=[
 {id:'assistant',label:'Assistant',icon:'Bot',sections:['knowledge','agent','instant','preview','embed']},
 {id:'enquiries',label:'Enquiries',icon:'Phone',sections:['leads','bd','flows','calendar']},
 {id:'activity',label:'Activity',icon:'History',sections:['dashboard','conversations']},
 {id:'settings',label:'Settings',icon:'UserRoundCog',sections:['users','ai','preferences','connections','data']},
];
export function currentWorkspaceSection(value,adminMode){if(value==='crm')value='leads';return workspaceSections(adminMode).some(item=>item.id===value)?value:'dashboard';}
