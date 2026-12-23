// Developer-only fixture. No runtime dependency, user data, file input, or arbitrary script.
// Run this in an OS-isolated, no-network, read-only process; see docs/pine-compatibility.md.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isAbsolute } from "node:path";

const [index, mode = "--strict"] = process.argv.slice(2);
if (!index || !isAbsolute(index) || !["--strict", "--baseline"].includes(mode)) {
  throw new Error("Usage: node tests/pine-alpharesin-conformance.mjs /absolute/path/to/alpharesin/index.js [--strict|--baseline]");
}
if (createHash("sha256").update(readFileSync(index)).digest("hex") !==
    "879d4e6b8af4297a157b2acc391461462406b7e427ab7f83db4245d3f57ebe63") {
  throw new Error("Unreviewed engine bytes; refusing execution.");
}
const { convert, loadModule, runScript } = await import(pathToFileURL(index));

const ticks = 300_000;
const start = Date.UTC(2026, 0, 5, 14, 30);
const closes = [100,101,99,104,102,106,105,108,103];
const bars = closes.map((close,i) => ({ time:start+i*ticks, open:close, high:close+1, low:close-1, close, volume:i===2?null:i+1 }));
const mean = a => a.reduce((s,v)=>s+v,0)/a.length;
function sma(values,n) {
  const seen=[];
  return values.map(v=>{ if(v!==null) seen.push(v); return seen.length>=n?mean(seen.slice(-n)):null; });
}
function ema(values,n) {
  let prev=null;
  return values.map(v=>{ if(v!==null) prev=prev===null?v:prev+(v-prev)*2/(n+1); return prev; });
}
function rma(values,n) {
  const seen=[];
  let prev=null;
  return values.map(v=>{ if(v!==null){seen.push(v);if(prev!==null)prev+=(v-prev)/n;else if(seen.length===n)prev=mean(seen);} return prev; });
}
const delta=closes.map((x,i)=>i?x-closes[i-1]:null);
const up=rma(delta.map(x=>x===null?null:Math.max(0,x)),3);
const down=rma(delta.map(x=>x===null?null:Math.max(0,-x)),3);
const rsi=up.map((x,i)=>x===null?null:100-100/(1+x/down[i]));
const tr=bars.map((b,i)=>i?Math.max(b.high-b.low,Math.abs(b.high-bars[i-1].close),Math.abs(b.low-bars[i-1].close)):b.high-b.low);
const prior=[null,...closes.slice(0,-1)];
const masked=closes.map((x,i)=>i===2?null:x);
const dstBars=["2026-03-08T06:55:00Z","2026-03-08T07:00:00Z","2026-11-01T05:55:00Z","2026-11-01T06:00:00Z"].map((t,i)=>({...bars[i],time:Date.parse(t)}));
const gapped=bars.map((b,i)=>i>=3?{...b,time:b.time+ticks}:b);
const records=[];
function equal(a,b){
  return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>x===null?b[i]===null:typeof x==="number"&&typeof b[i]==="number"&&Number.isFinite(x)&&Number.isFinite(b[i])&&Math.abs(x-b[i])<=1e-9);
}
function check(id,actual,expected,known){
  const passes=equal(actual,expected);
  const status=passes?(known?"unexpected-fix":"pass"):(known&&equal(actual,known)?"known-mismatch":"unexpected-mismatch");
  records.push({id,status,expected,actual});
}
async function run(version,body,data=bars) {
  const compiled=convert("//@version="+version+"\n"+body);
  if(!compiled.ok||compiled.errors.length||compiled.warnings.length)throw new Error(JSON.stringify({errors:compiled.errors,warnings:compiled.warnings}));
  const result=runScript(await loadModule(compiled.code),data,{periodMs:ticks,symbol:"SYNTH"});
  const columns=Object.fromEntries(result.columns.map(c=>[c.title,c.values]));
  return {columns,strategy:result.strategy};
}
const mtfBody=`indicator("HTF controls")
plot(request.security(syminfo.tickerid,"15",close,gaps=barmerge.gaps_off,lookahead=barmerge.lookahead_off),"filled")
plot(request.security(syminfo.tickerid,"15",close,gaps=barmerge.gaps_on,lookahead=barmerge.lookahead_off),"sparse")
plot(request.security(syminfo.tickerid,"15",close[1],lookahead=barmerge.lookahead_on),"confirmed")`;
for(const v of [5,6]){
  const label=(s)=>"v"+v+" "+s;
  const {columns:c}=await run(v,`indicator("Pono conformance")
plot(ta.sma(close,3),"sma")
plot(ta.ema(close,3),"ema")
plot(ta.rsi(close,3),"rsi")
plot(ta.atr(3),"atr")
plot(close[1],"prior")
plot(nz(close[1],-1),"nz")
plot(na(close[1]) ? 1 : 0,"na")
src = bar_index == 2 ? na : close
plot(ta.sma(src,3),"sma-na")
plot(volume,"volume")`);
  check(label("SMA3"),c.sma,sma(closes,3));
  check(label("EMA3"),c.ema,ema(closes,3),[null,null,100,102,102,104,104.5,106.25,104.625]);
  check(label("RSI3"),c.rsi,rsi);
  check(label("ATR3"),c.atr,rma(tr,3));
  check(label("prior observed close"),c.prior,prior);
  check(label("nz first prior"),c.nz,[-1,...prior.slice(1)]);
  check(label("na first prior"),c.na,[1,...Array(8).fill(0)]);
  check(label("SMA3 ignores na"),c["sma-na"],sma(masked,3),[null,null,null,null,null,104,313/3,319/3,316/3]);
  check(label("missing volume remains null"),c.volume,bars.map(b=>b.volume));

  const {columns:g}=await run(v,`indicator("Gapped observed bars")
plot(time,"start")
plot(time_close,"end")
plot(close[1],"prior")`,gapped);
  check(label("gapped starts"),g.start,gapped.map(b=>b.time));
  check(label("gapped ends"),g.end,gapped.map(b=>b.time+ticks));
  check(label("gapped history"),g.prior,prior);
  const {columns:d}=await run(v,`indicator("DST")
plot(hour(time,"America/New_York"),"hour")
plot(minute(time,"America/New_York"),"minute")
plot(time,"timestamp")`,dstBars);
  check(label("IANA DST hours"),d.hour,[1,3,1,1],[6,7,5,6]);
  check(label("DST minutes"),d.minute,[55,0,55,0]);
  check(label("UTC timestamps unchanged"),d.timestamp,dstBars.map(b=>b.time));
  const {columns:m}=await run(v,mtfBody);
  check(label("15m historical gaps off"),m.filled,[null,null,99,99,99,106,106,106,103]);
  check(label("15m historical gaps on"),m.sparse,[null,null,99,null,null,106,null,null,103]);
  check(label("15m previous confirmed"),m.confirmed,[null,null,null,99,99,99,106,106,106]);
  // The file ends after two of the three bars in the final HTF interval.
  // Conservative local acceptance requires all three bars before confirmation.
  const {columns:p}=await run(v,mtfBody,bars.slice(0,-1));
  check(label("15m incomplete HTF never confirmed"),p.filled,[null,null,99,99,99,106,106,106],[null,null,99,99,99,106,106,108]);
  const {columns:s,strategy}=await run(v,`strategy("Simulated next-open fill",overlay=true)
if bar_index == 1
    strategy.entry("L",strategy.long)
if bar_index == 4
    strategy.close("L")
plot(strategy.position_size,"position")`);
  check(label("simulated position"),s.position,[0,0,1,1,1,0,0,0,0]);
  check(label("simulated entry and exit"),strategy?.list?.flatMap(t=>[t.entryTime,t.entryPrice,t.exitTime,t.exitPrice,t.qty,t.profit]),[bars[2].time,99,bars[5].time,106,1,7]);
}
const counts={};
for(const r of records)counts[r.status]=(counts[r.status]||0)+1;
console.log(JSON.stringify({engine:"alpharesin@0.1.7",mode,eligible:records.every(r=>r.status==="pass"),counts,records},null,2));
// Baseline detects all unanticipated changes; strict is the fail-closed parity gate.
// Even a future passing fixture is not permission to bundle an engine.
if(records.some(r=>r.status==="unexpected-mismatch"||r.status==="unexpected-fix") ||
   (mode==="--strict"&&records.some(r=>r.status!=="pass")))process.exitCode=1;
