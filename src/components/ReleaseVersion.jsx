import {useEffect,useState} from 'react';
export default function ReleaseVersion(){
 const [version,setVersion]=useState('');
 useEffect(()=>{let active=true;fetch('/deployment.json',{cache:'no-store'}).then(response=>{if(!response.ok)throw Error('Release unavailable');return response.json();}).then(data=>{if(active)setVersion(/^\d{4}\.\d{2}\.\d{2}v0\.[1-9]\d*$/.test(data.version)?data.version:'Unavailable');}).catch(()=>{if(active)setVersion('Unavailable');});return()=>{active=false;};},[]);
 return <p aria-label={'Release version '+(version||'loading')} className="mt-4 break-words text-[10px] leading-relaxed text-[#A4B6C7]"><span className="block">Release</span><span className="block break-all">{version||'…'}</span></p>;
}
