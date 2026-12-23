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
