import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react'
import {afterEach,expect,it,vi} from 'vitest'
import {SessionDateChart,SessionDatePlot} from './session-date-chart'
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
const bars=[{session_date:'2024-02-29',open:100,high:103,low:99,close:102,volume:null},{session_date:'2024-03-08',open:101,high:105,low:99,close:104,volume:0}]
it('plots exact supplied date labels, displays missing volume and supports chart styles',()=>{
 render(<SessionDatePlot bars={bars}/>)
 expect(screen.getByRole('img',{name:'Date-labeled historical chart'}).querySelectorAll('[data-date]')).toHaveLength(2)
 fireEvent.mouseEnter(screen.getByLabelText('2024-02-29'))
 expect(screen.getByText(/2024-02-29 · O 100.*unknown/)).toBeTruthy()
 fireEvent.click(screen.getByRole('button',{name:'OHLC bars'}));expect(screen.getByRole('button',{name:'OHLC bars'}).getAttribute('aria-pressed')).toBe('true')
})
it('requires explicit period and closed bars, builds and queries exact labels; no coercion',async()=>{
 const pick=vi.fn().mockResolvedValue({ok:true,selection:{token:'opaque',name:'dates.csv',format:'csv'}})
 const build=vi.fn().mockResolvedValue({ok:true,result:{symbol:'ES',source:'exact',period:'weekly',count:2,duplicates:0,first_date:bars[0].session_date,last_date:bars[1].session_date}})
 const query=vi.fn().mockResolvedValue({ok:true,result:{bars,start_date:bars[0].session_date,end_date_inclusive:bars[1].session_date,next_start_date:null,older_cursor:null,newer_cursor:null,coverage:{observed_count:2,duplicates:0}}})
 vi.stubGlobal('hermesDesktop',{ponoSessionDatePick:pick,ponoSessionDateBuild:build,ponoSessionDateQuery:query})
 render(<SessionDateChart/>);expect(build).not.toHaveBeenCalled()
 fireEvent.click(screen.getByRole('button',{name:'Choose session-date file'}));await screen.findByText(/Choose session-date file: dates.csv/)
 fireEvent.change(screen.getByLabelText('Exact instrument'),{target:{value:'ES'}});fireEvent.change(screen.getByLabelText('Exact source / series'),{target:{value:'exact'}})
 fireEvent.change(screen.getByLabelText('Native period'),{target:{value:'weekly'}})
 const button=screen.getByRole('button',{name:'Index and open dates'}) as HTMLButtonElement;expect(button.disabled).toBe(true)
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(button)
 await screen.findByRole('img',{name:'Date-labeled historical chart'})
 expect(build).toHaveBeenCalledWith({token:'opaque',symbol:'ES',source:'exact',period:'weekly',confirmedClosed:true})
 expect(query).toHaveBeenCalledWith({token:'opaque',start:'2024-02-29',end:'2024-03-08',direction:'backward'})
 expect(screen.getByText(/No expected or missing counts/)).toBeTruthy()
})

it('navigates observed pages, accepts exact inclusive ranges, and discards late results after invalidation',async()=>{
 let invalidate=()=>{},resolve:(r:unknown)=>void=()=>{}
 const firstPage={bars:[bars[0]],start_date:'2024-02-29',end_date_inclusive:'2024-03-08',next_start_date:'2024-03-08',older_cursor:null,newer_cursor:'2024-02-29',coverage:{observed_count:1,duplicates:0}}
 const secondPage={bars:[bars[1]],start_date:'2024-02-29',end_date_inclusive:'2024-03-08',next_start_date:null,older_cursor:'2024-03-08',newer_cursor:null,coverage:{observed_count:1,duplicates:0}}
 const query=vi.fn().mockResolvedValueOnce({ok:true,result:secondPage}).mockResolvedValueOnce({ok:true,result:firstPage})
   .mockResolvedValueOnce({ok:true,result:secondPage}).mockResolvedValueOnce({ok:false,error:{code:'cancelled',message:'Stopped'}}).mockResolvedValueOnce({ok:true,result:{bars:[],start_date:'2024-03-01',end_date_inclusive:'2024-03-08',next_start_date:null,older_cursor:null,newer_cursor:null,coverage:{observed_count:0,duplicates:0}}}).mockImplementationOnce(()=>new Promise(done=>{resolve=done}))
 vi.stubGlobal('hermesDesktop',{ponoSessionDatePick:vi.fn().mockResolvedValue({ok:true,selection:{token:'opaque',name:'dates.csv',format:'csv'}}),
   ponoSessionDateBuild:vi.fn().mockResolvedValue({ok:true,result:{symbol:'ES',source:'exact',period:'daily',count:2,duplicates:0,first_date:'2024-02-29',last_date:'2024-03-08'}}),
   ponoSessionDateQuery:query,onPonoSessionDateInvalidated:(f:()=>void)=>{invalidate=f;return ()=>{}}})
 render(<SessionDateChart/>)
 fireEvent.click(screen.getByRole('button',{name:'Choose session-date file'}));await screen.findByText(/Choose session-date file: dates.csv/)
 fireEvent.change(screen.getByLabelText('Exact instrument'),{target:{value:'ES'}});fireEvent.change(screen.getByLabelText('Exact source / series'),{target:{value:'exact'}})
 fireEvent.change(screen.getByLabelText('Native period'),{target:{value:'daily'}});fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Index and open dates'}))
 await screen.findByRole('img',{name:'Date-labeled historical chart'})
 expect((screen.getByRole('button',{name:'Later dates'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'Earlier dates'}))
 await waitFor(()=>expect(screen.getByRole('img',{name:'Date-labeled historical chart'}).querySelector('[data-date="2024-02-29"]')).toBeTruthy())
 expect(query).toHaveBeenLastCalledWith({token:'opaque',start:'2024-02-29',end:'2024-03-08',direction:'backward',cursor:'2024-03-08'})
 expect((screen.getByRole('button',{name:'Earlier dates'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(screen.getByRole('button',{name:'Later dates'}))
 await waitFor(()=>expect(screen.getByRole('img',{name:'Date-labeled historical chart'}).querySelector('[data-date="2024-03-08"]')).toBeTruthy())
 expect(query).toHaveBeenLastCalledWith({token:'opaque',start:'2024-02-29',end:'2024-03-08',direction:'forward',cursor:'2024-02-29'})
 fireEvent.change(screen.getByLabelText('Start date (inclusive)'),{target:{value:'2024-03-01'}})
 const load=screen.getByRole('button',{name:'Load latest in date range'}) as HTMLButtonElement
 fireEvent.click(load);expect(query).toHaveBeenLastCalledWith({token:'opaque',start:'2024-03-01',end:'2024-03-08',direction:'backward'})
 await waitFor(()=>expect(load.disabled).toBe(false))
 expect(screen.getByRole('img',{name:'Date-labeled historical chart'}).querySelector('[data-date="2024-03-08"]')).toBeTruthy()
 fireEvent.click(load)
 await screen.findByText('No observed session labels in this date range.')
 expect((screen.getByRole('button',{name:'Earlier dates'}) as HTMLButtonElement).disabled).toBe(true)
 expect((screen.getByRole('button',{name:'Later dates'}) as HTMLButtonElement).disabled).toBe(true)
 fireEvent.click(load)
 invalidate();await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('Workspace changed'))
 resolve({ok:true,result:secondPage});await waitFor(()=>expect(screen.queryByRole('img',{name:'Date-labeled historical chart'})).toBeNull())
})
