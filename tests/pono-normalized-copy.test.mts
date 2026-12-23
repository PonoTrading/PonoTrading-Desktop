import assert from 'node:assert/strict'
import {existsSync,readdirSync,statSync,writeFileSync} from 'node:fs'
import {mkdtemp,readFile,rm,writeFile,readdir} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {readSelection} from '../overlay/apps/desktop/electron/pono-bars-bridge.ts'
import {saveNormalizedCopy} from '../overlay/apps/desktop/electron/pono-normalized-copy.ts'
test('exclusive streaming copy refuses a late destination race and cleans staging on cancellation',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'pono-copy-test-'))
  const src=path.join(root,'source.csv'),dest=path.join(root,'destination.csv')
  const original=Buffer.alloc(1024*1024,'a')
  await writeFile(src,original)
  const grant=(await readSelection(src))!
  const staged=()=>{const dir=readdirSync(root).find(v=>v.startsWith('.pono-copy-'));return dir?path.join(root,dir,'data.csv'):null}
  try{
    const c=new AbortController()
    const race=await saveNormalizedCopy(grant,dest,()=>{
      const temp=staged()
      if(temp&&existsSync(temp)&&statSync(temp).size>0&&!existsSync(dest))writeFileSync(dest,'other process wins')
      return true
    },c.signal)
    assert.equal(race.ok,false)
    if(!race.ok)assert.equal(race.error.code,'destination-exists')
    assert.equal(await readFile(dest,'utf8'),'other process wins')
    assert.deepEqual((await readdir(root)).sort(),['destination.csv','source.csv'])
    await rm(dest)
    const cancelled=await saveNormalizedCopy(grant,dest,()=>{
      const temp=staged()
      if(temp&&existsSync(temp)&&statSync(temp).size>0)c.abort()
      return true
    },c.signal)
    assert.equal(cancelled.ok,false)
    if(!cancelled.ok)assert.equal(cancelled.error.code,'cancelled')
    assert.equal(existsSync(dest),false)
    assert.deepEqual(await readdir(root),['source.csv'])
    assert.deepEqual(await readFile(src),original)
    const wrong=await saveNormalizedCopy(grant,path.join(root,'bad.txt'),()=>true,new AbortController().signal)
    assert.equal(wrong.ok,false)
  }finally{await rm(root,{recursive:true,force:true})}
})
