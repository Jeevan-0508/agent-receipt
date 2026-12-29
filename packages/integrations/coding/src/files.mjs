import { constants } from 'node:fs';
import { lstat, open, realpath, rename, unlink, mkdir, readdir, link } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';

const NOFOLLOW=process.platform==='win32'?0:(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0);
const names=new Set(['run.json','trusted-keys.json','before.json','approval.json','consumed.json','post-observed.json','principal.pem','agent.pem','observer.pem','README.md','receipt.json']);
const UTF8=new TextDecoder('utf-8',{fatal:true});
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
const regular=s=>s.isFile()&&!s.isSymbolicLink()&&s.nlink===1n;
const unchanged=(a,b)=>same(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
function unsafe(){throw new Error('fixture_unavailable');}
function safeName(name){if(!names.has(name))unsafe();return name;}
async function stat(path){return lstat(path,{bigint:true});}
async function boundedRead(handle,max) {
  const b=Buffer.alloc(max+1);let n=0;
  while(n<b.length){const {bytesRead}=await handle.read(b,n,b.length-n,n);if(!bytesRead)break;n+=bytesRead;}
  if(n>max)unsafe();return b.subarray(0,n);
}
export async function makeGuard(dir,parent,{allowName}={}) {
  const checkedName=name=>{if(allowName){if(typeof name!=='string'||!allowName(name)||name.includes('/')||name.includes('\\')||name==='.'||name==='..')unsafe();return name;}return safeName(name);};
  const initial=resolve(dir),original=await stat(initial);
  if(!original.isDirectory()||original.isSymbolicLink())unsafe();
  const root=await realpath(initial),identity=await stat(root);
  if(!same(original,identity))unsafe();
  async function check(){
    if(parent)await parent.check();
    const st=await stat(root);
    if(!st.isDirectory()||st.isSymbolicLink()||!same(st,identity)||await realpath(root)!==root)unsafe();
  }
  async function checkedHandle(name,flags,max){
    await check();const path=join(root,checkedName(name));const before=await stat(path);
    if(!regular(before)||before.size>BigInt(max))unsafe();
    const handle=await open(path,flags|NOFOLLOW);
    try{
      const opened=await handle.stat({bigint:true});
      if(!regular(opened)||!unchanged(before,opened))unsafe();
      await check();
      return {path,handle,opened};
    }catch(error){await handle.close();throw error;}
  }
  async function read(name,max=64_000){
    const {path,handle,opened}=await checkedHandle(name,constants.O_RDONLY,max);
    try{
      const b=await boundedRead(handle,max);const after=await handle.stat({bigint:true}),pathAfter=await stat(path);
      if(!regular(after)||!regular(pathAfter)||!unchanged(opened,after)||!unchanged(after,pathAfter)||BigInt(b.length)!==after.size)unsafe();
      await check();return b;
    }finally{await handle.close();}
  }
  async function syncDirectory(){
    await check();
    const handle=await open(root,constants.O_RDONLY|(constants.O_DIRECTORY??0)|NOFOLLOW);
    try{const st=await handle.stat({bigint:true});if(!st.isDirectory()||!same(st,identity))unsafe();await handle.sync();await check();}
    finally{await handle.close();}
  }
  async function createExclusive(name,data,{durableDirectory=false}={}){
    await check();const path=join(root,checkedName(name));
    const handle=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|NOFOLLOW,0o600);
    try{
      const opened=await handle.stat({bigint:true});if(!regular(opened))unsafe();
      await check();await handle.writeFile(data);await handle.sync();
      const after=await stat(path);if(!regular(after)||!same(opened,after))unsafe();
      await check();
    }finally{await handle.close();}
    if(durableDirectory)await syncDirectory();
  }
  async function replaceFile(name,data,{durableDirectory=false}={}){
    await check();const path=join(root,checkedName(name)),original=await stat(path);
    if(!regular(original))unsafe();
    const temp=join(root,`.receipt-${randomUUID()}.tmp`);
    let handle;
    try{
      handle=await open(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|NOFOLLOW,0o600);
      const identity=await handle.stat({bigint:true});
      await handle.writeFile(data);await handle.sync();await handle.close();handle=null;
      await check();const current=await stat(path),tempStat=await stat(temp);
      if(!regular(current)||!unchanged(original,current)||!regular(tempStat)||!same(identity,tempStat))unsafe();
      await rename(temp,path);await check();if(durableDirectory)await syncDirectory();
    }finally{if(handle)await handle.close().catch(()=>{});await unlink(temp).catch(()=>{});}
  }
  async function replaceText(name,before,after,max){
    const {path,handle,opened}=await checkedHandle(name,constants.O_RDWR,max);
    try{
      const observed=await boundedRead(handle,max);const readStat=await handle.stat({bigint:true}),pathStat=await stat(path);
      if(!observed.equals(before)||!regular(readStat)||!regular(pathStat)||!unchanged(opened,readStat)||!unchanged(readStat,pathStat))unsafe();
      await check();let offset=0;
      while(offset<after.length){const {bytesWritten}=await handle.write(after,offset,after.length-offset,offset);if(!bytesWritten)unsafe();offset+=bytesWritten;}
      await handle.truncate(after.length);await handle.sync();
      const result=await boundedRead(handle,max),end=await handle.stat({bigint:true}),endPath=await stat(path);
      if(!result.equals(after)||!regular(end)||!regular(endPath)||!same(opened,end)||!unchanged(end,endPath))unsafe();
      await check();
    }finally{await handle.close();}
  }
  // Linux protected broker only. The target directory is not mounted into
  // the agent; this is not a guard against a malicious same-UID host.
  async function replaceTextAtomic(name,before,after,max,{beforeRename,checkpoint=()=>{}}={}){
    if(process.platform!=='linux'||!Buffer.isBuffer(before)||!Buffer.isBuffer(after)||before.length>max||after.length>max||typeof beforeRename!=='function')unsafe();
    const {path,handle,opened}=await checkedHandle(name,constants.O_RDONLY,max);
    const temp=join(root,`.receipt-${randomUUID()}.tmp`);
    let staged=null,tempIdentity=null,renamed=false;
    try{
      const assertOriginal=async()=>{
        const bytes=await boundedRead(handle,max),current=await handle.stat({bigint:true}),named=await stat(path);
        if(!bytes.equals(before)||!regular(current)||!regular(named)||!unchanged(opened,current)||!unchanged(current,named))unsafe();
        await check();
      };
      await assertOriginal();
      staged=await open(temp,constants.O_RDWR|constants.O_CREAT|constants.O_EXCL|NOFOLLOW,0o600);
      tempIdentity=await staged.stat({bigint:true});if(!regular(tempIdentity))unsafe();
      await staged.writeFile(after);await staged.sync();
      const verified=await boundedRead(staged,max),stageStat=await staged.stat({bigint:true}),stagePath=await stat(temp);
      if(!verified.equals(after)||!regular(stageStat)||!regular(stagePath)||!same(tempIdentity,stageStat)||!unchanged(stageStat,stagePath))unsafe();
      await checkpoint('temp_synced');
      await assertOriginal();
      const again=await staged.stat({bigint:true}),againPath=await stat(temp);
      if(!regular(again)||!regular(againPath)||!unchanged(stageStat,again)||!unchanged(again,againPath))unsafe();
      await beforeRename();
      await rename(temp,path);renamed=true;
      await checkpoint('target_renamed');
      await syncDirectory();
      const final=await stat(path);
      if(!regular(final)||!same(stageStat,final)||!((await read(name,max)).equals(after)))unsafe();
    }finally{
      if(staged)await staged.close().catch(()=>{});
      await handle.close();
      if(!renamed&&tempIdentity){
        // Never delete an unrelated name if the exclusive temp was replaced.
        try{const current=await stat(temp);if(regular(current)&&same(tempIdentity,current)){await unlink(temp);await syncDirectory();}}catch{/* Quarantine on uncertain cleanup. */}
      }
    }
  }
  // Linux same-directory hard-link publication is atomic and never replaces
  // an existing name. After link and before unlink, both names alias the
  // complete synced inode; ordinary reads intentionally reject nlink > 1.
  async function createTextAtomic(name,after,max,{beforeRename,checkpoint=()=>{}}={}){
    if(process.platform!=='linux'||!Buffer.isBuffer(after)||after.length>max||typeof beforeRename!=='function')unsafe();
    const path=join(root,checkedName(name)),temp=join(root,`.receipt-${randomUUID()}.tmp`);
    let staged=null,tempIdentity=null,published=false;
    try{
      if(await optional(name,max)!==null)unsafe();
      staged=await open(temp,constants.O_RDWR|constants.O_CREAT|constants.O_EXCL|NOFOLLOW,0o600);
      tempIdentity=await staged.stat({bigint:true});if(!regular(tempIdentity))unsafe();
      await staged.writeFile(after);await staged.sync();
      const verified=await boundedRead(staged,max),stageStat=await staged.stat({bigint:true}),stagePath=await stat(temp);
      if(!verified.equals(after)||!regular(stageStat)||!regular(stagePath)||!same(tempIdentity,stageStat)||!unchanged(stageStat,stagePath))unsafe();
      await checkpoint('temp_synced');
      if(await optional(name,max)!==null)unsafe();
      const again=await staged.stat({bigint:true}),againPath=await stat(temp);
      if(!regular(again)||!regular(againPath)||!unchanged(stageStat,again)||!unchanged(again,againPath))unsafe();
      await beforeRename();
      await link(temp,path);published=true;
      await checkpoint('target_linked');
      const linked=await stat(path),alias=await stat(temp);
      if(!linked.isFile()||linked.isSymbolicLink()||linked.nlink!==2n||!same(stageStat,linked)||!same(linked,alias))unsafe();
      await unlink(temp);await syncDirectory();
      const final=await stat(path);
      if(!regular(final)||!same(stageStat,final)||!((await read(name,max)).equals(after)))unsafe();
    }finally{
      if(staged)await staged.close().catch(()=>{});
      if(!published&&tempIdentity){
        try{const current=await stat(temp);if(regular(current)&&same(tempIdentity,current)){await unlink(temp);await syncDirectory();}}catch{/* Quarantine on uncertain cleanup. */}
      }
    }
  }
  async function optional(name,max){
    try{return await read(name,max);}catch(error){if(error?.code!=='ENOENT')throw error;await check();return null;}
  }
  async function createChild(name,{durableDirectory=false}={}){
    await check();const path=join(root,checkedName(name));await mkdir(path,{mode:0o700});await check();if(durableDirectory)await syncDirectory();return path;
  }
  async function release(name,token,{durableDirectory=false}={}){
    const value=await read(name,4096);if(!value.equals(token))unsafe();await check();await unlink(join(root,checkedName(name)));await check();if(durableDirectory)await syncDirectory();
  }
  return {root,check,read,optional,createExclusive,replaceFile,replaceText,replaceTextAtomic,createTextAtomic,createChild,release,syncDirectory,async list(){await check();const entries=await readdir(root);await check();return entries;},
    replaceReceipt:data=>replaceFile('receipt.json',data),replaceReadme:(before,after)=>replaceText('README.md',before,after,4096),
    async json(name,max){return JSON.parse(UTF8.decode(await read(name,max)));}};

}
export const jsonBytes=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
