// v0.7 scale: reads every row matching a filter in id order, a page at a time, by key ("id greater than the last one")
// instead of by OFFSET. With OFFSET, SQL Server reads and discards every earlier row for each page, so reading N rows
// cost about N*N/page row reads: a few thousand customers or a day's messages made it the slowest query in a run.
// A key page is one index seek on the primary key, whatever the position.
// A caller that already filters on id, or a test double that ignores the id bound, falls back to OFFSET paging.
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
async function offsetScan(entity:any,filter:any,pageSize:number,cap:number){
 const rows:any[]=[];
 for(let skip=0;rows.length<cap;skip+=pageSize){const batch=list(await entity.filter(filter,'id',pageSize,skip));rows.push(...batch);if(batch.length<pageSize)break;}
 return rows.slice(0,cap);
}
export async function scanRows(entity:any,filter:any={},{pageSize=1000,cap=Infinity}:{pageSize?:number,cap?:number}={}):Promise<any[]>{
 if(filter&&Object.prototype.hasOwnProperty.call(filter,'id'))return offsetScan(entity,filter,pageSize,cap);
 const rows:any[]=[];let last='';
 while(rows.length<cap){
  const batch=list(await entity.filter(last?{...(filter||{}),id:{$gt:last}}:filter||{},'id',pageSize));
  if(last&&batch.some((row:any)=>!(String(row.id)>last)))return offsetScan(entity,filter,pageSize,cap);
  rows.push(...batch);
  if(batch.length<pageSize)break;
  last=String(batch[batch.length-1].id);
 }
 return rows.slice(0,cap);
}

// v0.7 scale: hands `fn` one page of rows at a time, so a run over a day's rows (the hourly operations run reads every
// model call and every assistant reply of the last 24 hours, across every customer) never holds them all in memory.
// With the real store (it has select()) only `fields` are read when named, and each page is one index seek: on (created_date, id)
// when order is 'created_date' (every table has an index on created_date), otherwise on the primary key. A test double
// without select() is paged by id with whole rows. Returns how many pages and rows were read.
export async function forEachPage(entity:any,filter:any,fn:(rows:any[])=>any,{fields,order='id',pageSize=1000}:{fields?:string[],order?:'id'|'created_date',pageSize?:number}={}){
 const base=filter&&Object.keys(filter).length?filter:null;let pages=0,count=0;
 if(typeof entity.select==='function'){// the real store: keyset pages, and only `fields` when given
  let last:any=null;
  for(;;){
   // created_date order: the $gte bound is a plain range on the created_date index, so SQL Server seeks straight to
   // the last page's final row. The $or alone (later date, or same date and later id) is not a range the optimiser can
   // seek on, so each page re-read every row from the start of the window before reaching the next page.
   const after=!last?null:order==='created_date'?{$and:[{created_date:{$gte:last.created_date}},{$or:[{created_date:{$gt:last.created_date}},{created_date:last.created_date,id:{$gt:String(last.id)}}]}]}:{id:{$gt:String(last.id)}};
   const where=after&&base?{$and:[base,after]}:after||base||{},sort=order==='created_date'?'created_date':'id';
   const rows=fields?await entity.select(where,fields,sort,pageSize):list(await entity.filter(where,sort,pageSize));
   pages++;count+=rows.length;if(rows.length)await fn(rows);
   if(rows.length<pageSize)return {pages,rows:count};
   last=rows[rows.length-1];
  }
 }
 let last='';
 for(;;){
  const batch=list(await entity.filter(last?{...(base||{}),id:{$gt:last}}:base||{},'id',pageSize));
  if(last&&batch.some((row:any)=>!(String(row.id)>last))){const rest=(await offsetScan(entity,base||{},pageSize,Infinity)).filter((row:any)=>String(row.id)>last);pages++;count+=rest.length;if(rest.length)await fn(rest);return {pages,rows:count};}
  pages++;count+=batch.length;if(batch.length)await fn(batch);
  if(batch.length<pageSize)return {pages,rows:count};
  last=String(batch[batch.length-1].id);
 }
}

// v0.7 scale: every row matching `filter`, with only `fields` (plus id and created_date) on the real store, paged with
// no ceiling. A test double without select() returns whole rows. For lists over every customer that need a few fields.
export async function readFields(entity:any,filter:any,fields:string[],pageSize=2000):Promise<any[]>{
 const out:any[]=[];await forEachPage(entity,filter,rows=>{out.push(...rows);},{fields,pageSize});return out;
}
