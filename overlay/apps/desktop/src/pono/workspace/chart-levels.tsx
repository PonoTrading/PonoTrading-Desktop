import { useEffect, useState } from 'react'
import type { ChartWindow } from './price-chart-plot'

export type Level = { label: string; price: number }
export type LevelSet = { symbol: string; chartSource: string; referenceSource: string; series: string; referenceSession: string; studySession: string; levels: Level[] }
const validText = (value: unknown, max = 180): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)
export const levelColor = (level: Level) => /midpoint|^m$/i.test(level.label) ? '#e8b75d' : /upper|lower|projection/i.test(level.label) ? '#b79be9' : '#69c4e9'
export function parseLevels(text: string, chart: ChartWindow): LevelSet {
  if (text.length > 12000) throw new Error('Level set exceeds 12,000 characters.')
  const raw: unknown = JSON.parse(text)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Enter a level set object.')
  const value = raw as Partial<LevelSet>
  if (value.symbol !== chart.symbol || value.chartSource !== chart.source) throw new Error('Instrument or chart source does not match this page exactly.')
  if (![value.symbol, value.chartSource, value.referenceSource, value.series, value.referenceSession, value.studySession].every(v => validText(v)))
    throw new Error('Enter reference source, exact contract/continuous series (including adjustment), reference session and study/target session.')
  if (!Array.isArray(value.levels) || !value.levels.length || value.levels.length > 24 ||
      value.levels.some(level => !level || !validText(level.label, 48) || typeof level.price !== 'number' || !Number.isFinite(level.price)) ||
      new Set(value.levels.map(level => level.label)).size !== value.levels.length)
    throw new Error('Enter 1–24 uniquely labeled finite numeric prices.')
  return { symbol: value.symbol!, chartSource: value.chartSource!, referenceSource: value.referenceSource!, series: value.series!,
    referenceSession: value.referenceSession!, studySession: value.studySession!, levels: value.levels.map(({label,price}) => ({label,price})) }
}
export function ChartLevels({ data, applied, onApply }: { data: ChartWindow; applied: LevelSet | null; onApply: (set: LevelSet | null) => void }) {
  const [draft, setDraft] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setDraft(''); setConfirmed(false); setError('') }, [data])
  const setText = (value: string) => { setDraft(value); setConfirmed(false); setError('') }
  // No price values are generated from the current chart or inferred from a filename.
  const template = () => setText(JSON.stringify({ symbol: data.symbol, chartSource: data.source, referenceSource: '',
    series: '', referenceSession: '', studySession: '', levels: [{label:'High',price:null}, {label:'Low',price:null}, {label:'Midpoint',price:null}] }, null, 2))
  let editable: Record<string, unknown> | null = null
  try {
    const parsed: unknown = JSON.parse(draft)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) editable = parsed as Record<string, unknown>
  } catch { /* The raw editor remains available for invalid JSON. */ }
  const writeField = (key: string, value: unknown) => { if (editable) setText(JSON.stringify({...editable,[key]:value},null,2)) }
  const items = editable && Array.isArray(editable.levels) ? editable.levels.slice(0,24).map(item => item && typeof item === 'object' ? item : {}) : []
  const editLevel = (index: number,key: 'label'|'price',value:string) => writeField('levels',items.map((item,i) => i === index ? {
    ...item,[key]:key==='price' ? (value.trim() ? Number(value) : null) : value
  } : item))
  return <section className="pono-workbench-results" aria-label="Reference price levels">
    <details>
      <summary>Reference price levels · {applied ? 'Applied' : 'Optional'}</summary>
      <p>Paste a copied Market Structure Study level set or enter your own. Use the chart instrument, source and file shown above. A matching label is not verified file identity. Never mix contracts, adjusted and unadjusted continuous series, or session calendars.</p>
      <div className="pono-workbench-actions"><button type="button" className="pono-workbench-action" onClick={template}>Manual level template</button></div>
      {editable && <div className="pono-workbench-form">
        {(['symbol','chartSource','referenceSource','series','referenceSession','studySession'] as const).map((key,i) =>
          <label key={key}>{['Instrument','Chart source (exact displayed label)','Reference source','Exact contract or continuous series / adjustment','Reference session and timezone','Target session and timezone'][i]}
            <input maxLength={180} value={typeof editable![key] === 'string' ? editable![key] as string : ''} onChange={e => writeField(key,e.target.value)} />
          </label>)}
        <div className="pono-workbench-table-wrap"><table className="pono-workbench-table"><thead><tr><th>Level label</th><th>Price</th><th>Remove</th></tr></thead>
          <tbody>{items.map((item,i) => <tr key={i}>
            <td><input aria-label={`Level ${i+1} label`} maxLength={48} value={typeof item.label==='string'?item.label:''} onChange={e=>editLevel(i,'label',e.target.value)} /></td>
            <td><input aria-label={`Level ${i+1} price`} type="number" step="any" value={typeof item.price==='number'?item.price:''} onChange={e=>editLevel(i,'price',e.target.value)} /></td>
            <td><button type="button" className="pono-workbench-action" aria-label={`Remove reference row ${i+1}`} onClick={()=>writeField('levels',items.filter((_,j)=>i!==j))}>×</button></td>
          </tr>)}</tbody></table></div>
        <button type="button" className="pono-workbench-action" disabled={items.length>=24} onClick={()=>writeField('levels',[...items,{label:'',price:null}])}>Add reference row</button>
      </div>}
      <label>Paste or edit level set JSON <textarea aria-label="Level set JSON" rows={4} maxLength={12000} value={draft} onChange={e => setText(e.target.value)} /></label>
      <label><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I reviewed the exact instrument, source series, contract/roll adjustments, reference and target session/time. They are appropriate for this chart page.</label>
      <div className="pono-workbench-actions">
        <button type="button" className="pono-workbench-action" disabled={!confirmed || !draft} onClick={() => {
          try { onApply(parseLevels(draft, data)); setError('') } catch (e) { setError(e instanceof SyntaxError ? 'Enter valid level-set JSON.' : (e as Error).message) }
        }}>Apply reference levels</button>
        <button type="button" className="pono-workbench-action" onClick={() => { onApply(null); setText('') }}>Reset reference levels</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
    {applied && <div aria-label="Applied reference level set"><p><strong>{applied.symbol} · {applied.series}</strong> · Reference {applied.referenceSession} · Target {applied.studySession} · Source {applied.referenceSource}</p>
      <p>Reviewed manually, not verified file identity. Levels do not expand the price scale; off-screen levels remain listed. Hidden during replay.</p>
      <div className="pono-workbench-actions">{applied.levels.map(level => <span key={level.label} style={{color:levelColor(level)}}>{level.label}: {String(level.price)}</span>)}</div>
    </div>}
  </section>
}
