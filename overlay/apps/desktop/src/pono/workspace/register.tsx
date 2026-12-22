import { lazy } from 'react'

import { PALETTE_AREA, type PaletteContribution } from '@/app/command-palette/contrib'
import { ROUTES_AREA, SIDEBAR_NAV_AREA, type SidebarNavContribution } from '@/app/routes'
import { registry } from '@/contrib/registry'
import { BarChart3 } from '@/lib/icons'
import { requestRoute } from '@/store/recovery-requests'

import { TRADING_WORKSPACE_ID, TRADING_WORKSPACE_ROUTE } from './routes'

const TradingWorkspace = lazy(() => import('./workspace'))

export function registerTradingWorkspace(): void {
  registry.registerMany([
    {
      area: ROUTES_AREA,
      id: TRADING_WORKSPACE_ID,
      source: 'core',
      title: 'Trading',
      data: { path: TRADING_WORKSPACE_ROUTE },
      render: () => <TradingWorkspace />
    },
    {
      area: SIDEBAR_NAV_AREA,
      id: TRADING_WORKSPACE_ID,
      source: 'core',
      data: {
        path: TRADING_WORKSPACE_ROUTE,
        label: 'Trading',
        codicon: 'graph-line'
      } satisfies SidebarNavContribution
    },
    {
      area: PALETTE_AREA,
      id: TRADING_WORKSPACE_ID,
      source: 'core',
      data: {
        id: TRADING_WORKSPACE_ID,
        label: 'Open Trading workspace',
        keywords: ['markets', 'price history', 'research', 'fundedflow', 'journal', 'expenses', 'notebook'],
        icon: BarChart3,
        run: () => requestRoute(TRADING_WORKSPACE_ROUTE)
      } satisfies PaletteContribution
    }
  ])
}
