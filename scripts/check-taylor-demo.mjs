import https from 'node:https';
const hostname='engage-dev.mialab.co.uk';
const html=await new Promise((resolve,reject)=>{
 const request=https.get({hostname,servername:hostname,path:'/demo-taylor-rose/',family:4,lookup:(_name,options,callback)=>options.all?callback(null,[{address:'127.0.0.1',family:4}]):callback(null,'127.0.0.1',4),timeout:15000,headers:{'Cache-Control':'no-cache'}},response=>{let body='';response.setEncoding('utf8');response.on('data',chunk=>body+=chunk);response.on('end',()=>response.statusCode===200?resolve(body):reject(Error('Demo returned HTTP '+response.statusCode)));response.on('error',reject);});
 request.on('timeout',()=>request.destroy(Error('Local IIS demo check timed out.')));request.on('error',reject);
});
if(!html.includes('DETENT ENGAGE DEMONSTRATION')||!html.includes('kb_97ef6b0242b499b61c44133e0c11a71b'))throw Error('Expected labelled Taylor Rose Dev tenant embed.');
console.log('Taylor Rose Dev demo verified through local IIS with hostname and TLS certificate validation.');
