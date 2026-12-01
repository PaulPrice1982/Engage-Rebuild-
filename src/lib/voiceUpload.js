// Send the recording as multipart data so its WAV bytes reach transcription intact.
export function transcribeRecording(invoke,{workspaceKey,hostOrigin,blob}) {
 const form=new FormData();
 form.set('key',workspaceKey);
 form.set('hostOrigin',hostOrigin||'');
 form.set('file',new File([blob],'question.wav',{type:'audio/wav'}));
 return invoke('transcribeVoice',form);
}
