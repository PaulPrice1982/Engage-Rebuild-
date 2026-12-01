export function memoryService(seed:any={}){
 const tables:any=structuredClone(seed);let serial=0;
 const matches=(row,q)=>Object.entries(q||{}).every(([key,wanted]:any)=>{
  if(wanted&&typeof wanted==='object'&&!Array.isArray(wanted))return Object.entries(wanted).every(([op,value]:any)=>op==='$in'?value.includes(row[key]):op==='$nin'?!value.includes(row[key]):op==='$ne'?row[key]!==value:op==='$gte'?row[key]>=value:op==='$gt'?row[key]>value:op==='$lt'?row[key]<value:op==='$lte'?row[key]<=value:op==='$exists'?(row[key]!==undefined)===value:false);
  return row[key]===wanted;
 });
 const entities:any=new Proxy({}, {get(_target,name:string){tables[name]||=[];const rows=()=>tables[name];return {
  get:async id=>{const row=rows().find(r=>r.id===id);if(!row)throw Error('Missing');return structuredClone(row);},
  filter:async(q,sort='id',limit=100,skip=0)=>{if(typeof sort==='object'){limit=sort.limit||limit;skip=sort.skip||skip;sort=sort.sort||'id';}const keys=String(sort).split(',');return structuredClone(rows().filter(row=>matches(row,q)).sort((a,b)=>{for(const order of keys){const key=order.replace(/^-/,'');const result=String(a[key]||'').localeCompare(String(b[key]||''))*(order.startsWith('-')?-1:1);if(result)return result;}return 0;}).slice(skip,skip+limit));},
  create:async input=>{const row={id:name+'-'+(++serial),created_date:new Date().toISOString(),updated_date:new Date().toISOString(),...structuredClone(input)};rows().push(row);return structuredClone(row);},
  update:async(id,patch)=>{const row=rows().find(r=>r.id===id);if(!row)throw Error('Missing');Object.assign(row,structuredClone(patch));return structuredClone(row);},
  replace:async(id,input)=>{const index=rows().findIndex(r=>r.id===id);const old=rows()[index];if(!old)throw Error('Missing');rows()[index]={id,created_date:old.created_date,updated_date:new Date().toISOString(),...structuredClone(input)};return structuredClone(rows()[index]);},
  delete:async id=>{tables[name]=rows().filter(row=>row.id!==id);},
  updateMany:async(q,patch)=>{for(const row of rows())if(matches(row,q))Object.assign(row,structuredClone(patch.$set||patch));},
  deleteMany:async q=>{tables[name]=rows().filter(row=>!matches(row,q));},
  bulkCreate:async values=>{const records=[];for(const value of values)records.push(await entities[name].create(value));return records;},
 };}});
 const lock=async(_key,work)=>{const before=structuredClone(tables);try{return await work();}catch(error){for(const key of Object.keys(tables))delete tables[key];Object.assign(tables,before);throw error;}};
 return {tables,service:{entities},lock};
}
