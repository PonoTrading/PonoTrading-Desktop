import { linkSync, lstatSync, realpathSync, type Stats } from 'node:fs'
import { open, lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import { allowedLocalPath, fail, sameFile, type Analysis, type FileGrant } from './pono-bars-bridge.ts'

const maxBytes=2n*1024n*1024n*1024n
const bufferSize=256*1024
const safeName=(s:string)=>path.basename(s).replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,180)
const sameDirectory=(a:{dev:bigint;ino:bigint},b:{dev:bigint;ino:bigint})=>a.dev===b.dev&&a.ino===b.ino
export async function saveNormalizedCopy(grant:FileGrant,destination:string,valid:()=>boolean,signal:AbortSignal):Promise<Analysis>{
  const cancelled=()=>fail('cancelled','Saving the normalized copy stopped.')
  const changed=()=>fail('file-changed','The converted history changed. Convert it again before saving.')
  const refused=()=>fail('invalid-destination','Choose a new local CSV filename in an existing folder.')
  if(!valid()||signal.aborted)return cancelled()
  if(!allowedLocalPath(destination)||path.extname(destination).toLowerCase()!=='.csv'||grant.format!=='csv'||
    grant.identity.size<=0n||grant.identity.size>maxBytes)return refused()
  let staging:string|undefined, stagedDirIdentity:Stats|undefined
  let src:Awaited<ReturnType<typeof open>>|undefined, out:Awaited<ReturnType<typeof open>>|undefined
  try{
    const parent=await realpath(path.dirname(destination))
    if(!allowedLocalPath(parent))return refused()
    const parentID=await lstat(parent,{bigint:true})
    if(!parentID.isDirectory())return refused()
    const target=path.join(parent,path.basename(destination))
    const before=await lstat(target,{bigint:true}).catch(err=>{
      if(err?.code==='ENOENT')return null
      throw err
    })
    if(before)return fail('destination-exists','That filename already exists. Choose a new filename; nothing was overwritten.')
    if(!valid()||signal.aborted)return cancelled()
    const current=await lstat(grant.file,{bigint:true})
    if(!current.isFile()||!sameFile(current,grant.identity)||await realpath(grant.file)!==grant.file)return changed()
    src=await open(grant.file,'r')
    if(!sameFile(await src.stat({bigint:true}),grant.identity))return changed()
    staging=await mkdtemp(path.join(parent,'.pono-copy-'))
    stagedDirIdentity=await lstat(staging)
    const staged=path.join(staging,'data.csv')
    out=await open(staged,'wx',0o600)
    const buffer=Buffer.allocUnsafe(bufferSize)
    let count=0
    for(;;){
      if(!valid()||signal.aborted)return cancelled()
      const {bytesRead}=await src.read(buffer,0,buffer.length,null)
      if(!bytesRead)break
      count+=bytesRead
      if(BigInt(count)>grant.identity.size)return changed()
      let written=0
      while(written<bytesRead){
        if(!valid()||signal.aborted)return cancelled()
        const next=(await out.write(buffer,written,bytesRead-written,null)).bytesWritten
        if(!next)throw new Error('Output write stalled')
        written+=next
      }
    }
    if(BigInt(count)!==grant.identity.size||!sameFile(await src.stat({bigint:true}),grant.identity))return changed()
    await out.sync()
    const completed=await out.stat({bigint:true})
    await out.close();out=undefined
    await src.close();src=undefined
    // No JavaScript callback can revoke the grant between this final check and
    // exclusive publication. Hard-link publication is atomic and never overwrites
    // a file created by another process after the Save As dialog.
    if(!valid()||signal.aborted)return cancelled()
    const stageNow=lstatSync(staging)
    if(!stageNow.isDirectory()||stageNow.dev!==stagedDirIdentity.dev||stageNow.ino!==stagedDirIdentity.ino||
        !sameFile(lstatSync(staged,{bigint:true}),completed)||realpathSync(staged)!==staged||realpathSync(parent)!==parent||!sameDirectory(lstatSync(parent,{bigint:true}),parentID)||
        realpathSync(grant.file)!==grant.file||!sameFile(lstatSync(grant.file,{bigint:true}),grant.identity))return changed()
    linkSync(staged,target)
    return {ok:true,result:{name:safeName(target),bytes:count}}
  }catch(err){
    if(signal.aborted||!valid())return cancelled()
    if((err as NodeJS.ErrnoException).code==='EEXIST')return fail('destination-exists','That filename already exists. Choose a new filename; nothing was overwritten.')
    return fail('save-failed','The normalized copy could not be saved. Choose a writable local folder that supports exclusive file publication.')
  }finally{
    await out?.close().catch(()=>{})
    await src?.close().catch(()=>{})
    if(staging&&stagedDirIdentity){
      try{
        const current=await lstat(staging)
        if(current.isDirectory()&&current.dev===stagedDirIdentity.dev&&current.ino===stagedDirIdentity.ino)
          await rm(staging,{recursive:true,force:true,maxRetries:3,retryDelay:150})
      }catch{/* Never delete a replacement directory or expose a private path. */}
    }
  }
}
