// Requests between Engage's own serving processes (spec v3.1 SCALE-02), for example a voice request forwarded to the
// process that owns the call. The launcher gives every process the same random ENGAGE_INTERNAL_SECRET; without it no
// request is treated as internal. Internal requests are exempt from the per-address rate limit (they were already
// counted when they first arrived) and are only accepted from the loopback interface, or from the other hosts named in
// ENGAGE_INTERNAL_HOSTS (comma-separated addresses) when serving processes run on more than one machine.
import {timingSafeEqual} from 'node:crypto';
const secret=()=>String(process.env.ENGAGE_INTERNAL_SECRET||'');
export const internalHeaders=()=>secret()?{'x-engage-internal':secret()}:{};
export function isInternalRequest(header:any,remote:any){
 const expected=secret(),given=String(header||'');
 if(!expected||expected.length<32||given.length!==expected.length)return false;
 const address=String(remote||'').replace(/^::ffff:/,''),hosts=String(process.env.ENGAGE_INTERNAL_HOSTS||'').split(',').map(item=>item.trim()).filter(Boolean);
 if(!['::1','127.0.0.1',...hosts].includes(address))return false;
 return timingSafeEqual(Buffer.from(given),Buffer.from(expected));
}
