// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StatsPane } from './StatsPane'

const state = vi.hoisted(() => ({
  statsSummary: {
    totalAgentsSpawned: 0,
    totalPRsCreated: 0,
    totalAgentTimeMs: 0,
    trackingSince: null
  },
  fetchStatsSummary: vi.fn(),
  recordFeatureInteraction: vi.fn()
}))
vi.mock('../ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => (
    <button role="menuitem" onClick={onSelect}>
      {children}
    </button>
  )
}))
vi.mock('@/lib/agent-catalog', () => ({ AgentIcon: () => null }))
vi.mock('../../store', () => ({
  useAppStore: (select: (value: typeof state) => unknown) => select(state)
}))
vi.mock('./UsageOverviewPane', () => ({ UsageOverviewPane: () => <p>Native overview</p> }))
vi.mock('./ClaudeUsagePane', () => ({ ClaudeUsagePane: () => <p>Native Claude</p> }))
vi.mock('./CodexUsagePane', () => ({ CodexUsagePane: () => <p>Native Codex</p> }))
vi.mock('./OpenCodeUsagePane', () => ({ OpenCodeUsagePane: () => <p>Native OpenCode</p> }))
vi.mock('./GrokUsagePane', () => ({ GrokUsagePane: () => <p>Native Grok</p> }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('native usage statistics menu', () => {
  it('keeps native providers and the original dashboard link without a retired Gateway reader', async () => {
    const read = vi.fn().mockResolvedValue({
      observedAt: '2026-11-02T00:00:00Z',
      evolve: {
        name: 'Agent Evolve',
        url: 'http://127.0.0.1:8766/',
        sourceUpdatedAt: null,
        status: 'unreachable'
      }
    })
    vi.stubGlobal('api', { rateLimits: { getDashboardSources: read } })
    render(<StatsPane />)
    expect(screen.getByText('Native overview')).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Agent Gateway' })).not.toBeInTheDocument()
    for (const provider of ['Claude', 'Codex', 'OpenCode', 'Grok']) {
      fireEvent.click(screen.getByRole('menuitem', { name: provider }))
      expect(screen.getByText(`Native ${provider}`)).toBeInTheDocument()
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'System dashboards' }))
    await screen.findByText('Agent Evolve')
    expect(read).toHaveBeenCalledOnce()
  })
})
