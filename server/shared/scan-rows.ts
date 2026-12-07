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
