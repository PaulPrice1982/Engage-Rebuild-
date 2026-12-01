import {readFileSync,readdirSync} from 'node:fs';
const dir=new URL('../schemas/',import.meta.url);
export const schemas=Object.fromEntries(readdirSync(dir).filter(p=>p.endsWith('.jsonc')).map(p=>[p.slice(0,-6),JSON.parse(readFileSync(new URL(p,dir),'utf8'))]));
for(const name of ['AuthAccount','AuthSession','AuthChallenge','OAuthState','OAuthConnection'])schemas[name]={properties:{}};
export const names=Object.keys(schemas);
export const meta=['id','created_date','updated_date','created_by','created_by_id'];
export function entityName(name:string){if(!names.includes(name))throw new Error('Unknown entity');return name;}
export function validate(name:string,input:any){if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Expected a record');const values={...input};for(const key of meta)delete values[key];for(const [k,v]of Object.entries(values)){if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k))throw new Error('Invalid field');const spec:any=schemas[name].properties[k];if(v===undefined){delete values[k];continue;}if(v===null||!spec)continue;const valid=spec.type==='array'?Array.isArray(v):spec.type==='number'?typeof v==='number'&&Number.isFinite(v):spec.type==='object'?typeof v==='object'&&!Array.isArray(v):typeof v===spec.type;if(!valid)throw new Error('Invalid type for '+k);if(spec.enum&&!spec.enum.includes(v))throw new Error('Invalid value for '+k);}return values;}
