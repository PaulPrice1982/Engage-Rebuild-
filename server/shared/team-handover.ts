const clean=(value,max=120)=>String(value??'').trim().slice(0,max);
export function teamHandover(raw:any={}){
 raw=raw||{};
 const locations=(Array.isArray(raw.locations)?raw.locations:[]).slice(0,40).map(row=>({id:clean(row.id,60),name:clean(row.name)}));
 const departments=(Array.isArray(raw.departments)?raw.departments:[]).slice(0,40).map(row=>({id:clean(row.id,60),name:clean(row.name),locations:Array.isArray(row.locations)?[...new Set<string>(row.locations.map(id=>clean(id,60)))]:[]}));
 const members=(Array.isArray(raw.members)?raw.members:[]).slice(0,100).map(row=>({id:clean(row.id,60),name:clean(row.name),email:clean(row.email,254).toLowerCase(),active:row.active!==false,locations:Array.isArray(row.locations)?[...new Set<string>(row.locations.map(id=>clean(id,60)))]:[],departments:Array.isArray(row.departments)?[...new Set<string>(row.departments.map(id=>clean(id,60)))]:[]}));
 return {locations,departments,members};
}
export function handoverErrors(raw:any){
 const config=teamHandover(raw),errors=[];
 for(const [label,rows]of [['Locations',config.locations],['Departments',config.departments],['Team members',config.members]] as const){if(rows.some(row=>!row.name||!row.id||! /^[a-zA-Z0-9_-]{1,60}$/.test(row.id)))errors.push(label+': enter a name for every item.');if(new Set(rows.map(row=>row.id)).size!==rows.length||new Set(rows.map(row=>row.name.toLowerCase())).size!==rows.length)errors.push(label+': names and IDs must be unique.');if(rows.some(row=>row.name==='Not sure'))errors.push(label+': use a name other than Not sure.');}
 for(const department of config.departments)if(department.locations.some(id=>!config.locations.some(row=>row.id===id)))errors.push(department.name+': choose existing locations.');
 for(const member of config.members){
  if(member.locations.length&&member.departments.some(id=>{const department=config.departments.find(row=>row.id===id);return department?.locations.length&&!department.locations.some(location=>member.locations.includes(location));}))errors.push(member.name+': choose a department serving the selected locations.');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email))errors.push(member.name+': enter a valid team email.');if(member.locations.some(id=>!config.locations.some(row=>row.id===id))||member.departments.some(id=>!config.departments.some(row=>row.id===id)))errors.push(member.name+': choose existing locations and departments.');}
 return errors;
}
export function handoverFields(raw:any){const config=teamHandover(raw);return [['handover_location','Which location is your enquiry for?',config.locations],['handover_department','Which department would you like to speak to?',config.departments]].filter(([, ,rows]:any)=>rows.length>1).map(([key,label,rows]:any)=>({key,label,type:'single_select',required:true,max_length:120,options:[...rows.map(row=>row.name),'Not sure']}));}
export function scopedHandoverFields(fields:any[],config:any,values:any={}){
 if(!config?.departments?.some(row=>row.locations?.length))return fields;
 const location=config.locations.length===1?config.locations[0]:config.locations.find(row=>row.name===values.handover_location);
 if(!location)return fields;
 const departments=config.departments.filter(row=>!row.locations?.length||row.locations.includes(location.id));
 return fields.flatMap(field=>field.key!=='handover_department'?[field]:departments.length?[{...field,options:[...departments.map(row=>row.name),'Not sure']}]:[]);
}
export function handoverRoute(raw:any,values:any={}){
 const config=teamHandover(raw),pick=(rows,key)=>rows.length===1?rows[0]:rows.find(row=>row.name===values[key]);
 const location=pick(config.locations,'handover_location'),available=config.departments.filter(row=>!row.locations.length||location&&row.locations.includes(location.id)),department=pick(available,'handover_department');
 // Unknown choices go to the visible unassigned queue, never an arbitrary branch.
 const unresolved=(config.locations.length>1&&!location)||(config.departments.length>0&&!department);
 const members=unresolved?[]:config.members.filter(member=>member.active&&(!member.locations.length||!!location&&member.locations.includes(location.id))&&(!member.departments.length||!!department&&member.departments.includes(department.id)));
 return {location,department,members,key:(location?.id||'all')+':'+(department?.id||'all')};
}
export async function assignHandover(service:any,workspaceId:string,kind:string,row:any,raw:any,values:any,lock:Function){
 const config=teamHandover(raw);if(!config.locations.length&&!config.departments.length&&!config.members.length)return row;
 return lock('team-handover:'+workspaceId,async()=>{
  const request=await service.entities[kind].get(row.id);if(request.workspace_id!==workspaceId)throw Error('Request unavailable.');if(request.team_handover)return request;
  const workspace=await service.entities.Workspace.get(workspaceId),route=handoverRoute(config,values),cursors=workspace.team_handover_cursors||{},previous=cursors[route.key];
  const index=route.members.findIndex(member=>member.id===previous),member=route.members.length?route.members[(index+1)%route.members.length]:null;
  if(member)await service.entities.Workspace.update(workspaceId,{team_handover_cursors:{...cursors,[route.key]:member.id}});
  const handover={location:route.location?.name||'',department:route.department?.name||'',memberId:member?.id||'',memberName:member?.name||'',memberEmail:member?.email||'',status:member?'assigned':'unassigned',method:'rotation'};
  return service.entities[kind].update(row.id,{team_handover:handover,owner_host:member?.email||'',owner_host_name:member?.name||''});
 });
}
