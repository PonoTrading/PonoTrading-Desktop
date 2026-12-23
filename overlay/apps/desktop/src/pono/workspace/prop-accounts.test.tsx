import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PropAccounts } from './prop-accounts'

const example = { name: 'Generic plan', firm: 'Example firm', phase: 'evaluation', currency: 'USD',
  drawdown_mode: 'eod-trailing', drawdown_amount: '2000', starting_balance: '50000',
  breach_at_touch: true, source_kind: 'user-defined', rules_notes: 'Synthetic only' }
const templateId = '550e8400-e29b-41d4-a716-446655440000'
const accountId = '6eea233c-4ab3-4322-b975-40e42e2755fc'
const catalog = { templates: [{ id:templateId, archived:false }], versions:[{template_id:templateId,version:1,body:example}],
  accounts:[{id:accountId,template_id:templateId,version:1,revision:1,body:{label:'My simulated account',status:'active',opened_at:'2026-12-22T13:00:00Z'}}] }
const mock = (cash = false) => {
  let scope = { available:true,mode:'local',generation:3 }
  let listener = () => {}
  const bridge = {
    ponoStoreScope:vi.fn(async()=>scope),
    onPonoStoreScopeChanged:vi.fn((cb:()=>void)=>{listener=cb;return ()=>{}}),
    ponoPropAccounts:vi.fn(async(input:Record<string,unknown>)=>{
      if(input.command==='list')return {ok:true,result:scope.mode==='local'?catalog:{templates:[],versions:[],accounts:[]}}
      if(input.command==='examples')return {ok:true,result:{examples:[example]}}
      if(input.command==='risk')return {ok:true,result:{last_observed_equity:'51000',currency:'USD',observed_floor:'48000',observed_drawdown_room:'3000',observed_drawdown_breach:false}}
      if(input.command==='events')return {ok:true,result:{events:cash ? [{
        id: 'event1', account_id: accountId, body: {type:'fee', timestamp:'2026-12-22T13:00:00Z', amount:'22'}
      }] : [],total:cash ? 1 : 0}}
      if(input.command==='cash-status')return {ok:true,result:{event_id:'event1',state:'unlinked',offset:0,
        kind:'expense',currency:'USD',amount:'22',has_more:false,linked:null,candidates:[{
          id:'entry1',revision:4,date:'2026-12-22',description:'Synthetic fee',category:'Prop',amount:'22',currency:'USD'
        }]}}
      return {ok:true,result:{}}
    })
  }
  return {bridge, switchScope:()=>{scope={available:true,mode:'member',generation:4};listener()}}
}
afterEach(()=>{cleanup();vi.unstubAllGlobals()})
describe('Native prop account workspace',()=>{
  it('adds a preset in the selected scope only, then opens an observed account',async()=>{
    const {bridge}=mock();vi.stubGlobal('hermesDesktop',bridge)
    render(<PropAccounts/>)
    expect(screen.getByText(/Manage plan rules, phases, observed drawdown, payouts and fees on this computer/)).toBeTruthy()
    expect(screen.queryByText(/No broker connections or automatic trading/)).toBeNull()
    fireEvent.click(await screen.findByRole('button',{name:'Add preset'}))
    await waitFor(()=>expect(bridge.ponoPropAccounts).toHaveBeenCalledWith({command:'create-template',scopeGeneration:3,record:example}))
    await screen.findByText('Saved locally.')
    fireEvent.click(screen.getByRole('button',{name:/My simulated account/}))
    await screen.findByText(/Observed room to floor: 3000/)
    expect(screen.getByText(/Not a pass, payout or funding decision/)).toBeTruthy()
    expect(bridge.ponoPropAccounts).toHaveBeenCalledWith({command:'risk',id:accountId,scopeGeneration:3})
  })
  it('requires explicit selection and confirmation before linking existing cash records',async()=>{
    const {bridge}=mock(true);vi.stubGlobal('hermesDesktop',bridge)
    render(<PropAccounts/>)
    fireEvent.click(await screen.findByRole('button',{name:/My simulated account/}))
    fireEvent.click(await screen.findByRole('button',{name:'Match with Business Ledger'}))
    fireEvent.click(await screen.findByRole('button',{name:'Link this entry'}))
    expect(bridge.ponoPropAccounts.mock.calls.some(([x])=>x.command==='link-cash')).toBe(false)
    fireEvent.click(screen.getByRole('button',{name:'Confirm local change'}))
    expect(bridge.ponoPropAccounts).toHaveBeenCalledWith({
      command:'link-cash',scopeGeneration:3,id:'event1','entry-id':'entry1',revision:4
    })
    await screen.findByText('Saved locally.')
  })
  it('clears an open draft and old account data on a scope change',async()=>{
    const {bridge,switchScope}=mock();vi.stubGlobal('hermesDesktop',bridge)
    render(<PropAccounts/>)
    fireEvent.click(await screen.findByRole('button',{name:'Customize'}))
    expect(screen.getByRole('form',{name:'Account template'})).toBeTruthy()
    act(switchScope)
    await screen.findByText(/Verified Pono member/)
    await waitFor(()=>expect(screen.queryByRole('form',{name:'Account template'})).toBeNull())
    expect(screen.queryByRole('button',{name:/My simulated account/})).toBeNull()
    expect(bridge.ponoPropAccounts).toHaveBeenCalledWith({command:'list',scopeGeneration:4})
  })
})
