// Auditor tool: moves this process's clock forward by SHIFT_DAYS (time-bomb check). Real timers are untouched.
const days=Number(process.env.SHIFT_DAYS||0),off=days*86400000,Real=Date;
class Shifted extends Real{constructor(...a){if(a.length===0){super(Real.now()+off);}else super(...a);}static now(){return Real.now()+off;}}
globalThis.Date=Shifted;
