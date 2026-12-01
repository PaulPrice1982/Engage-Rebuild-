import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const pattern=/^(\d{4}\.\d{2}\.\d{2})v0\.([1-9]\d*)$/;
export function nextReleaseVersion(previous,commit,now=new Date()){
 if(typeof commit!=='string'||!commit.trim())throw Error('A release commit is required.');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(part=>[part.type,part.value]));
 const day=parts.year+'.'+parts.month+'.'+parts.day;
 const match=previous?.version?String(previous.version).match(pattern):null;
 if(previous?.version&&!match)throw Error('The published release version has an invalid format.');
 if(match&&previous.commit===commit)return previous.version;
 const sequence=match&&match[1]===day?Number(match[2])+1:1;
 if(!Number.isSafeInteger(sequence))throw Error('Release counter is invalid.');
 return day+'v0.'+sequence;
}
export async function prepareRelease(sourceFile,publishedFile,now=new Date()){
 const source=JSON.parse(await readFile(sourceFile,'utf8'));let previous=null;
 try{previous=JSON.parse(await readFile(publishedFile,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
 if(source.commitVersion!==undefined&&!pattern.test(String(source.commitVersion)))throw Error('The commit version has an invalid format.');
 const version=source.commitVersion||nextReleaseVersion(previous,source.commit,now);
 const metadata={...source,version,publishedAt:previous?.commit===source.commit&&previous?.version===version?previous.publishedAt:now.toISOString()};
 await writeFile(sourceFile,JSON.stringify(metadata));return metadata;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{if(process.argv.length!==4)throw Error('Provide staged and published deployment metadata paths.');const release=await prepareRelease(process.argv[2],process.argv[3]);console.log('Release '+release.version);}catch(error){console.error(error.message);process.exitCode=1;}
}
