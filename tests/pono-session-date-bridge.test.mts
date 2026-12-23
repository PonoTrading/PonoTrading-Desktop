import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {spawnSync} from 'node:child_process'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {registerPonoSessionDateIpc,sessionDate} from '../overlay/apps/desktop/electron/pono-session-date-bridge.ts'
const skillDir=fileURLToPath(new URL('../overlay/skills/finance/pono-bars',import.meta.url))
const python=spawnSync(process.env.PONO_TEST_PYTHON||'python3',['-c','import sys;print(sys.executable)'],{encoding:'utf8'}).stdout.trim()
const url='file:///desktop/dist/index.html',frame={url}
test('date labels, role isolation, malformed options, exact observed gaps/empty and scope change',async()=>{
  assert.equal(sessionDate('2024-02-29'),true);assert.equal(sessionDate('2023-02-29'),false);assert.equal(sessionDate('2024-02-29T00:00:00Z'),false)
  const temp=await mkdtemp(path.join(os.tmpdir(),'session-date-native-'))
  const file=path.join(temp,'date.csv')
  const sender=Object.assign(new EventEmitter(),{mainFrame:frame}),other=Object.assign(new EventEmitter(),{mainFrame:frame})
  const owner={sender,senderFrame:frame},outside={sender,senderFrame:{url:'https://untrusted.invalid'}},secondary={sender:other,senderFrame:frame}
  const handlers=new Map<string,Function>()
  let picks=0
  let duringPick=()=>{}
  const invalidate=registerPonoSessionDateIpc({handle:(name,handler)=>handlers.set(name,handler)} as any,{
    expectedUrl:()=>url,isWindowTrusted:()=>true,pick:async()=>{picks++;duringPick();return file},skillDir:()=>skillDir,runtime:async()=>({python})})
  const call=(name:string,v?:unknown,event=owner)=>handlers.get('hermes:pono-session-date:'+name)!(event,v)
  try{
    const csv='date,open,high,low,close,volume\n2024-03-08,101,105,99,104,0\n2024-02-29,100,103,99,102,\n'
    await writeFile(file,csv)
    assert.equal((await call('pick',undefined,outside)).error.code,'not-allowed');assert.equal(picks,0)
    const picked=await call('pick');assert.equal(picked.ok,true)
    const token=picked.selection.token,m={token,symbol:'ES',source:'synthetic exact',period:'weekly',confirmedClosed:true}
    assert.equal((await call('build',m,secondary)).error.code,'selection-expired')
    assert.equal((await call('build',{...m,path:file})).error.code,'invalid-options')
    assert.equal((await call('build',{...m,confirmedClosed:false})).error.code,'invalid-options')
    const build=await call('build',m);assert.equal(build.ok,true,JSON.stringify(build));assert.equal(build.result.count,2)
    const q=await call('query',{token,start:'2024-02-29',end:'2024-03-08'})
    assert.equal(q.ok,true,JSON.stringify(q));assert.deepEqual(q.result.bars.map(b=>b.session_date),['2024-02-29','2024-03-08'])
    assert.deepEqual(q.result.coverage,{status:'observed-only',observed_count:2,duplicates:0})
    assert.equal(q.result.bars[0].volume,null);assert.equal(q.result.bars[1].volume,0);assert.ok(!JSON.stringify(q).includes(temp))
    const empty=await call('query',{token,start:'2024-03-01',end:'2024-03-02'});assert.deepEqual(empty.result.bars,[])
    assert.equal((await call('query',{token,start:'2024-03-01T00:00:00Z',end:'2024-03-02'})).error.code,'invalid-options')
    await writeFile(file,csv+'2024-03-20,100,101,99,100,1\n')
    assert.equal((await call('query',{token,start:'2024-02-29',end:'2024-03-08'})).error.code,'file-changed')
    const many='date,open,high,low,close\n'+Array.from({length:125},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString().slice(0,10)+',100,102,99,101').join('\n')+'\n'
    await writeFile(file,many)
    const paged=await call('pick')
    const pagedToken=paged.selection.token
    assert.equal((await call('build',{...m,token:pagedToken,period:'daily'})).ok,true)
    const first=await call('query',{token:pagedToken,start:'2024-01-01',end:'2024-12-31'})
    assert.equal(first.result.bars.length,120);assert.equal(first.result.next_start_date,'2024-04-30')
    const next=await call('query',{token:pagedToken,start:first.result.next_start_date,end:'2024-12-31'})
    assert.equal(next.result.bars.length,5);assert.equal(next.result.next_start_date,null)
    duringPick=()=>{void call('cancel')};assert.equal((await call('pick')).error.code,'cancelled');duringPick=()=>{}
    const fresh=await call('pick');invalidate()
    assert.equal((await call('build',{...m,token:fresh.selection.token})).error.code,'selection-expired')
  }finally{invalidate();await rm(temp,{recursive:true,force:true})}
})
