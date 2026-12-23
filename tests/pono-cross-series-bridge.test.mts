import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {mkdir,mkdtemp,readFile,rm,stat,writeFile,link} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {comparisonOptions,registerPonoCrossSeriesIpc} from '../overlay/apps/desktop/electron/pono-cross-series-bridge.ts'
const root=fileURLToPath(new URL('..',import.meta.url))
const skillDir=path.join(root,'overlay/skills/finance/pono-bars')
const python=spawnSync(process.env.PONO_TEST_PYTHON||(process.platform==='win32'?'python':'python3'),['-c','import sys; print(sys.executable)'],{encoding:'utf8'}).stdout.trim()
assert.ok(path.isAbsolute(python))
const url='file:///desktop/dist/index.html'
const channel='hermes:pono-cross-series:'
const opts={leftSymbol:'ES',rightSymbol:'NQ',leftSeries:'Synthetic ES unadjusted',rightSeries:'Synthetic NQ unadjusted',seconds:60,confirmedClosed:true}
async function exercise(fn:(f:any)=>Promise<void>,mock?:string) {
  const scratch=await mkdtemp(path.join(os.tmpdir(),'cross-bridge-test-'))
  const l=path.join(scratch,'left.csv'),r=path.join(scratch,'right.csv')
  const source=(s:string)=>['timestamp,symbol,open,high,low,close','2026-03-09T14:30:00Z,'+s+',100,101,99,100','2026-03-09T14:31:00Z,'+s+',110,111,109,110',
    '2026-03-09T14:32:00Z,'+s+',100,101,99,100'].join('\n')+'\n'
  const receiver={url:url+'#/trading'},sender=Object.assign(new EventEmitter(),{mainFrame:receiver})
  const owner={sender,senderFrame:receiver},outside={sender,senderFrame:{url:'https://untrusted.invalid'}}
  let auth=true,picks=0,selected={left:l,right:r},duringPick=()=>{}
  try {
    await writeFile(l,source('ES'));await writeFile(r,source('NQ'))
    let scripts=skillDir
    if(mock){scripts=scratch;await mkdir(path.join(scratch,'scripts'));await writeFile(path.join(scratch,'scripts','compare_series.py'),mock)}
    const handlers=new Map<string,Function>()
    const invalidate=registerPonoCrossSeriesIpc({handle:(id,fn)=>handlers.set(id,fn)} as any,{
      expectedUrl:()=>auth?url:'',isWindowTrusted:event=>event.sender===sender as any,
      skillDir:()=>scripts,runtime:async()=>({python}),pick:async (_event,role)=>{picks++;duringPick();return selected[role]}
    })
    const call=(name:string,data?:unknown,event=owner)=>handlers.get(channel+name)!(event,data)
    const grants=async()=>{
      const a=await call('pick','left'),b=await call('pick','right')
      assert.equal(a.ok,true);assert.equal(b.ok,true);assert.ok(!JSON.stringify([a,b]).includes(scratch))
      return {...opts,leftToken:a.selection.token,rightToken:b.selection.token}
    }
    await fn({l,r,scratch,call,grants,sender,outside,invalidate,picks:()=>picks,auth:(v:boolean)=>{auth=v},
      selection:(role:'left'|'right',value:string)=>{selected[role]=value},afterPick:(f:()=>void)=>{duringPick=f}})
    invalidate()
  } finally{await rm(scratch,{recursive:true,force:true})}
}
test('strict options reject arbitrary paths, unconfirmed data, duplicate symbol, and off-grid bounds',()=>{
  const args={...opts,leftToken:'00000000-0000-4000-a000-000000000000',rightToken:'00000000-0000-4000-a000-000000000001'}
  assert.deepEqual(comparisonOptions(args)?.argv,['--left-symbol=ES','--right-symbol=NQ','--left-series=Synthetic ES unadjusted','--right-series=Synthetic NQ unadjusted','--seconds=60'])
  for(const bad of [{...args,path:'/arbitrary'},{...args,confirmedClosed:false},{...args,rightSymbol:'es'},
    {...args,start:'2026-03-09T14:30:01Z',end:'2026-03-09T14:31:00Z'},{...args,rightToken:args.leftToken}])assert.equal(comparisonOptions(bad),null)
})
test('gated native pickers and fixed CLI project real matched pairs, no paths',async()=>exercise(async f=>{
  assert.equal((await f.call('pick','third')).error.code,'invalid-options')
  assert.equal((await f.call('pick','left',f.outside)).error.code,'not-allowed')
  assert.equal(f.picks(),0)
  const req=await f.grants()
  assert.equal((await f.call('run',{...req,leftToken:req.rightToken,rightToken:req.leftToken})).error.code,'selection-expired')
  assert.equal((await f.call('run',req,f.outside)).error.code,'not-allowed')
  const result=await f.call('run',req)
  assert.equal(result.ok,true,JSON.stringify(result));assert.ok(!JSON.stringify(result).includes(f.scratch))
  assert.equal(result.result.alignment.matched,3);assert.equal(result.result.returns.sample_size,2)
  assert.ok(Math.abs(result.result.returns.pearson-1)<1e-12)
  assert.equal(result.result.disagreement.left_higher_high_only,0)
}))
test('same physical file, replacement and sign-out fail safely',async()=>exercise(async f=>{
  await f.call('pick','left');const alias=path.join(f.scratch,'alias.csv');await link(f.l,alias);f.selection('right',alias)
  assert.equal((await f.call('pick','right')).error.code,'invalid-file')
  f.selection('right',f.r);const req=await f.grants()
  await writeFile(f.l,(await readFile(f.l,'utf8'))+'\n')
  assert.equal((await f.call('run',req)).error.code,'file-changed')
  assert.equal((await f.call('run',req)).error.code,'selection-expired')
  const next=await f.grants();f.auth(false);f.invalidate()
  assert.equal((await f.call('run',next)).error.code,'not-allowed')
  f.auth(true);assert.equal((await f.call('run',next)).error.code,'selection-expired')
  f.afterPick(()=>f.invalidate());assert.equal((await f.call('pick','right')).error.code,'not-allowed')
}))
test('cancel cleans owner temporary directory; untrusted frame cannot cancel',async()=>exercise(async f=>{
  const req=await f.grants(); const pending=f.call('run',req)
  const marker=path.join(f.scratch,'ran');let owner=''
  for(let i=0;i<100&&!owner;i++){owner=await readFile(marker,'utf8').catch(()=>'');if(!owner)await new Promise(resolve=>setTimeout(resolve,20))}
  assert.ok(owner)
  assert.equal(await f.call('cancel',undefined,f.outside),false)
  assert.equal(await f.call('cancel'),true)
  const result=await pending;assert.equal(result.ok,false)
  assert.ok(!JSON.stringify(result).includes(f.scratch))
  await assert.rejects(stat(owner),{code:'ENOENT'})
},"import sys,time\nfrom pathlib import Path\nPath(sys.argv[1]).with_name('ran').write_text(next(s.split('=',1)[1] for s in sys.argv if s.startswith('--scratch-dir=')))\ntime.sleep(15)\n"))
test('invalid or path-bearing subprocess output is never forwarded',async()=>exercise(async f=>{
  const result=await f.call('run',await f.grants())
  assert.equal(result.error.code,'invalid-output');assert.ok(!JSON.stringify(result).includes(f.scratch))
},"import json,sys\nprint(json.dumps({'left':sys.argv[1],'alignment':{'matched':100}}))\n"))
