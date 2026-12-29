import {readdir,lstat,realpath,open,writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const PROFILE='agent-receipt.local-pilot-release-manifest.v1',NAME='release-manifest.json',MAX_FILES=1000,MAX_BYTES=5_000_000;
const digest=b=>createHash('sha256').update(b).digest('hex');
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===[...keys].sort().join(',');
const safePart=s=>/^[A-Za-z0-9._-]+$/.test(s)&&s!=='.'&&s!=='..';
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
function invalid(){throw new Error('release_integrity_failed');}
async function boundedRegular(path){
 const first=await lstat(path,{bigint:true});if(!first.isFile()||first.isSymbolicLink()||first.nlink!==1n||first.size>BigInt(MAX_BYTES))invalid();
 const h=await open(path,constants.O_RDONLY|(process.platform==='win32'?0:constants.O_NOFOLLOW??0));
 try{
  const opened=await h.stat({bigint:true});if(!same(first,opened)||!opened.isFile()||opened.nlink!==1n)invalid();
  const data=Buffer.alloc(Number(opened.size)+1);let n=0;
  while(n<data.length){const r=await h.read(data,n,data.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
  const bytes=data.subarray(0,n),after=await h.stat({bigint:true}),named=await lstat(path,{bigint:true});
  if(!same(opened,after)||!same(after,named)||after.nlink!==1n||BigInt(n)!==after.size)invalid();
  return bytes;
 }finally{await h.close();}
}
async function inventory(root){
 const absolute=resolve(root);if(await realpath(absolute)!==absolute||!(await lstat(absolute)).isDirectory())invalid();
 const out=[];
 async function walk(path,rel=''){
  for(const entry of (await readdir(path)).sort()){
   if(!safePart(entry)||entry==='node_modules'||entry==='.git')invalid();
   if(!rel&&entry===NAME)continue;
   const file=join(path,entry),relative=rel?rel+'/'+entry:entry,st=await lstat(file);
   if(st.isDirectory()&&!st.isSymbolicLink()){if(await realpath(file)!==file)invalid();await walk(file,relative);}
   else{const bytes=await boundedRegular(file);out.push({path:relative,size:bytes.length,sha256:digest(bytes)});if(out.length>MAX_FILES)invalid();}
  }
 }
 await walk(absolute);return out.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
export async function createReleaseManifest(root){
 const files=await inventory(root);if(!files.length)invalid();
 const manifest={profile:PROFILE,files};
 await writeFile(join(root,NAME),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o644});return manifest;
}
export async function verifyReleaseManifest(root){
 const manifest=JSON.parse((await boundedRegular(join(root,NAME))).toString('utf8'));
 if(!exact(manifest,['profile','files'])||manifest.profile!==PROFILE||!Array.isArray(manifest.files)||manifest.files.length<1||manifest.files.length>MAX_FILES||
  !manifest.files.every(r=>exact(r,['path','size','sha256'])&&typeof r.path==='string'&&r.path.split('/').every(safePart)&&Number.isSafeInteger(r.size)&&r.size>=0&&r.size<=MAX_BYTES&&/^[a-f0-9]{64}$/.test(r.sha256)))invalid();
 const actual=await inventory(root);
 if(JSON.stringify(actual)!==JSON.stringify(manifest.files))invalid();
 return {verified:true,files:actual.length,meaning:'integrity_only_not_signed_provenance'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{
  const [command,root,...rest]=process.argv.slice(2);if(command!=='verify'||!root||rest.length)invalid();
  console.log(JSON.stringify(await verifyReleaseManifest(root)));
 }catch{console.error('Release integrity check failed. Verify the independently supplied archive SHA-256 and exact extracted inventory before installation.');process.exitCode=2;}
}
