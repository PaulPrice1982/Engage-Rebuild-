import {useEffect,useState} from 'react';
const VERSION=/^\d{4}\.\d{2}\.\d{2}v0\.[1-9]\d*$/;
// v0.7 ops: the published version wins, then the commit's version tag, then the build's own label ("Local build" and
// the short commit) written by scripts/build-info.mjs, so a local or preview copy no longer reads "Unavailable".
export function releaseLabel(data){
 if(VERSION.test(String(data?.version||'')))return data.version;
 if(VERSION.test(String(data?.commitVersion||'')))return data.commitVersion;
 if(/^Local build(?: [0-9a-f]{7})?$/.test(String(data?.label||'')))return data.label;
 return 'Unavailable';
}
export default function ReleaseVersion(){
 const [version,setVersion]=useState('');
 useEffect(()=>{let active=true;fetch('/deployment.json',{cache:'no-store'}).then(response=>{if(!response.ok)throw Error('Release unavailable');return response.json();}).then(data=>{if(active)setVersion(releaseLabel(data));}).catch(()=>{if(active)setVersion('Unavailable');});return()=>{active=false;};},[]);
 return <p aria-label={'Release version '+(version||'loading')} className="mt-4 break-words text-[10px] leading-relaxed text-[#A4B6C7]"><span className="block">Release</span><span className="block break-all">{version||'…'}</span></p>;
}
