import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MarketStructurePanel } from './market-structure-panel'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('uses three explicit picker tokens and displays coverage and eligible denominators', async () => {
  const pick = vi.fn((role: string) => Promise.resolve({ ok: true, selection: { token: role + '-token', name: role + '.csv', format: 'csv' } }))
  const run = vi.fn().mockResolvedValue({ ok: true, result: {
    symbol: 'SYNTH', seconds: 300, offset: 0, next_offset: null,
    summary: { sessions: 2, complete: 1, incomplete: 1, references: { current_week_opening: { eligible_sessions: 0, levels: {} } } },
    sessions: [{ session: '2026-03-09', coverage: 'incomplete', expected_count: 2, observed_count: 1, missing_count: 1,
      references: { current_week_opening: { status: 'incomplete_reference', reference_session: '2026-03-09', levels: null, events: null } } }]
  } })
  vi.stubGlobal('hermesDesktop', { ponoSessionStudyPick: pick, ponoMarketStructureRun: run })
  render(<MarketStructurePanel />)
  expect(pick).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
  for (const [title, role] of [['Normalized price file','bars'],['Session schedule CSV','schedule'],['Confirmed weekly first sessions CSV','openings']]) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(title) }))
    await screen.findByRole('button', {name: new RegExp(role + '\\.csv')})
  }
  fireEvent.change(screen.getByLabelText('Instrument'), {target:{value:'SYNTH'}})
  fireEvent.change(screen.getByLabelText('Projection multiples'), {target:{value:'0.5,0.5'}})
  fireEvent.click(screen.getByRole('button',{name:'Run local structure study'}))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(run).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Projection multiples'), {target:{value:'0.5,1'}})
  fireEvent.click(screen.getByRole('button',{name:'Run local structure study'}))
  await waitFor(() => expect(run).toHaveBeenCalledWith({
    barsToken:'bars-token', scheduleToken:'schedule-token', openingsToken:'openings-token',
    symbol:'SYNTH', seconds:300, timezone:'America/New_York', projections:[.5,1], offset:0
  }))
  expect(await screen.findByText('Current week opening/dealing range — 0 eligible sessions')).toBeTruthy()
  expect(screen.getByText('2026-03-09 — incomplete (1/2)')).toBeTruthy()
})

it('copies only an eligible reference with exact prices and requires manual chart source and series completion', async () => {
  const write = vi.fn().mockResolvedValue(undefined)
  const original = Object.getOwnPropertyDescriptor(navigator,'clipboard')
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:write}})
  try {
    const pick = vi.fn((role:string)=>Promise.resolve({ok:true,selection:{token:role,name:role+'.csv',format:'csv'}}))
    const run = vi.fn().mockResolvedValue({ok:true,result:{symbol:'ES',seconds:300,offset:0,next_offset:null,
      summary:{sessions:1,complete:1,incomplete:0,references:{}},
      sessions:[{session:'2026-03-09',coverage:'complete',expected_count:2,observed_count:2,missing_count:0,
        references:{prior_supplied_session:{status:'eligible',reference_session:'2026-03-06',levels:{high:101.125,low:100.125,midpoint:100.625},events:null},
          current_week_opening:{status:'incomplete_current',reference_session:'2026-03-09',levels:{high:9},events:null}}}]}})
    vi.stubGlobal('hermesDesktop',{ponoSessionStudyPick:pick,ponoMarketStructureRun:run})
    render(<MarketStructurePanel />)
    for(const [title,role] of [['Normalized price file','bars'],['Session schedule CSV','schedule'],['Confirmed weekly first sessions CSV','openings']]){
      fireEvent.click(screen.getByRole('button',{name:new RegExp(title)}))
      await screen.findByRole('button',{name:new RegExp(role+'\\.csv')})
    }
    fireEvent.change(screen.getByLabelText('Instrument'),{target:{value:'ES'}})
    fireEvent.click(screen.getByRole('button',{name:'Run local structure study'}))
    const button = await screen.findByText('Copy reference level set')
    expect(screen.getAllByText('Copy reference level set')).toHaveLength(1)
    fireEvent.click(button)
    await waitFor(()=>expect(write).toHaveBeenCalledOnce())
    expect(JSON.parse(write.mock.calls[0][0])).toEqual({symbol:'ES',chartSource:'',referenceSource:'bars.csv',series:'',
      referenceSession:'2026-03-06 · America/New_York · Previous supplied session',studySession:'2026-03-09 · America/New_York',levels:[{label:'high',price:101.125},{label:'low',price:100.125},{label:'midpoint',price:100.625}]})
  } finally { if(original) Object.defineProperty(navigator,'clipboard',original); else Reflect.deleteProperty(navigator,'clipboard') }
})
