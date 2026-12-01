export function createVoiceClipPlayer({onStart,onEnd,onError},dependencies={}){
 const AudioPlayer=dependencies.AudioPlayer||Audio,urls=dependencies.urls||URL;
 let queue=[],current=null,closed=false,generation=0;
 const finish=()=>{if(!current)return;current.audio.onended=null;current.audio.onerror=null;current.audio.pause();urls.revokeObjectURL(current.url);current=null;};
 const play=()=>{if(closed||current||!queue.length)return;const clip=queue.shift(),version=generation;
  try{const binary=atob(clip.audio),bytes=Uint8Array.from(binary,char=>char.charCodeAt(0));const url=urls.createObjectURL(new Blob([bytes],{type:'audio/mpeg'})),audio=new AudioPlayer(url);current={audio,url};onStart(clip.text);audio.onended=()=>{if(version!==generation)return;finish();if(queue.length)play();else onEnd();};audio.onerror=()=>{if(version!==generation)return;finish();queue=[];onError('The assistant voice could not play. Your conversation is saved.');};Promise.resolve(audio.play()).catch(()=>{if(version!==generation)return;finish();queue=[];onError('Audio playback was blocked. Allow sound for this site or use text.');});}catch{queue=[];onError('The spoken audio was invalid. Your conversation is saved.');}
 };
 return {enqueue(clip){if(closed||typeof clip.audio!=='string'||clip.audio.length>6000000||typeof clip.text!=='string')return;queue.push(clip);if(queue.length>8){queue=[];onError('Voice playback fell behind. Start voice again to continue.');return;}play();},interrupt(){generation++;queue=[];finish();},close(){closed=true;generation++;queue=[];finish();}};
}
