import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {CrossSeriesPanel} from './cross-series-panel'
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const source=(symbol:string)=>({symbol,series:'Exact '+symbol,observed:2,total_unique:2,identical_duplicates:0,outside_window:0,missing_wall_clock_slots:1,
  first:'2026-03-09T14:30:00Z',last:'2026-03-09T14:32:00Z'})
const result={mode:'explicit_window',start:'2026-03-09T14:30:00Z',end_exclusive:'2026-03-09T14:33:00Z',seconds:60,left:source('ES'),right:source('NQ'),
  alignment:{expected_wall_clock_slots:3,matched:2,left_only:0,right_only:0,neither:1,first_matched:'2026-03-09T14:30:00Z',last_matched:'2026-03-09T14:32:00Z'},
  returns:{sample_size:0,pearson:null,status:'insufficient_pairs',eligible_adjacent_pairs:0,skipped_nonpositive_pairs:0},
  disagreement:{compared_adjacent_pairs:0,left_higher_high_only:0,right_higher_high_only:0,left_lower_low_only:0,right_lower_low_only:0}}
it('requires explicit two-file, symbol, series and closed-bar confirmation; displays matched counts and undefined correlation',async()=>{
  const pick=vi.fn((role:string)=>Promise.resolve({ok:true,selection:{token:role+'-token',name:role+'.csv',format:'csv'}}))
  const run=vi.fn().mockResolvedValue({ok:true,result})
  vi.stubGlobal('hermesDesktop',{ponoCrossSeriesPick:pick,ponoCrossSeriesRun:run})
  render(<CrossSeriesPanel />)
  expect(pick).not.toHaveBeenCalled();expect(run).not.toHaveBeenCalled()
  const button=screen.getByRole('button',{name:'Run local comparison'}) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  for(const [side,symbol] of [['Left','ES'],['Right','NQ']]){
    fireEvent.click(screen.getByRole('button',{name:side+' price file: Choose'}))
    await screen.findByRole('button',{name:side+' price file: '+side.toLowerCase()+'.csv'})
    fireEvent.change(screen.getByLabelText(side+' instrument'),{target:{value:symbol}})
    fireEvent.change(screen.getByLabelText(side+' exact source / series'),{target:{value:'Exact '+symbol}})
  }
  fireEvent.change(screen.getByLabelText('Common native interval in seconds'),{target:{value:'60'}})
  fireEvent.change(screen.getByLabelText(/Common window start/),{target:{value:result.start}})
  fireEvent.change(screen.getByLabelText(/Common window end/),{target:{value:result.end_exclusive}})
  expect(button.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox',{name:/I confirm the precise/}))
  fireEvent.click(button)
  await waitFor(()=>expect(run).toHaveBeenCalledWith({leftToken:'left-token',rightToken:'right-token',leftSymbol:'ES',rightSymbol:'NQ',
    leftSeries:'Exact ES',rightSeries:'Exact NQ',seconds:60,start:result.start,end:result.end_exclusive,confirmedClosed:true}))
  expect(await screen.findByText('Undefined (fewer than two paired returns)')).toBeTruthy()
  expect(screen.getByText('Matched timestamps')).toBeTruthy()
  expect(screen.getByText('0 / 0 / 1')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Left instrument'),{target:{value:'MES'}})
  expect(screen.queryByLabelText('Cross-series comparison results')).toBeNull()
  expect(button.disabled).toBe(true)
})
