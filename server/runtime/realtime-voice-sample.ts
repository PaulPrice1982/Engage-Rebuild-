import WebSocket from 'ws';
import {BRIDAL_REALTIME_MODEL} from '../shared/speech-engine.ts';
import {UK_ACCENT} from '../shared/tenant-preferences.mjs';

export function realtimeVoiceSample(voice:string,sample:string,apiKey:string,Socket=WebSocket):Promise<string>{
 return new Promise((resolve,reject)=>{
  const socket=new Socket('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(BRIDAL_REALTIME_MODEL),{headers:{Authorization:'Bearer '+apiKey},handshakeTimeout:8000});
  const chunks:Buffer[]=[];
  let bytes=0;
  const fail=()=>{clearTimeout(timer);reject(Error('Realtime voice preview failed.'));socket.terminate();};
  const timer=setTimeout(fail,25000);
  socket.on('error',fail);
  socket.once('close',()=>{clearTimeout(timer);reject(Error('Realtime voice preview closed.'));});
  socket.on('message',raw=>{
   try{
    const event=JSON.parse(raw.toString());
    if(event.type==='session.created'){
     socket.send(JSON.stringify({type:'response.create',response:{output_modalities:['audio'],audio:{output:{voice,format:{type:'audio/pcm',rate:24000}}},instructions:UK_ACCENT+' Read this sample exactly once in a natural British voice: '+sample}}));
    }else if(event.type==='response.output_audio.delta'){
     const chunk=Buffer.from(event.delta,'base64');bytes+=chunk.length;
     if(bytes>2_000_000)return fail();
     chunks.push(chunk);
    }else if(event.type==='error')fail();
    else if(event.type==='response.done'){
     if(!bytes||event.response.status!=='completed')return fail();
     const header=Buffer.alloc(44);
     header.write('RIFF');header.writeUInt32LE(36+bytes,4);header.write('WAVEfmt ',8);
     header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);
     header.writeUInt32LE(24000,24);header.writeUInt32LE(48000,28);header.writeUInt16LE(2,32);
     header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(bytes,40);
     clearTimeout(timer);resolve(Buffer.concat([header,...chunks]).toString('base64'));socket.close();
    }
   }catch{fail();}
  });
 });
}
