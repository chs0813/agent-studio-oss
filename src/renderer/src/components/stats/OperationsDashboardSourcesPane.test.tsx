// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OperationsDashboardSources } from '../../../../shared/operations-dashboard-sources'
import { OperationsDashboardSourcesPane } from './OperationsDashboardSourcesPane'
import { openOperationsDashboard } from './open-operations-dashboard'

vi.mock('./open-operations-dashboard', () => ({ openOperationsDashboard: vi.fn() }))

const snapshot: OperationsDashboardSources = {
  observedAt: '2026-10-12T16:30:00Z',
  evolve: {
    name: 'Agent Evolve',
    url: 'http://127.0.0.1:8766/',
    sourceUpdatedAt: null,
    status: 'authentication'
  }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('original system dashboards', () => {
  it('shows source identity, source update time and authentication independently', async () => {
    vi.stubGlobal('api', {
      rateLimits: { getDashboardSources: vi.fn().mockResolvedValue(snapshot) }
    })
    render(<OperationsDashboardSourcesPane />)
    await screen.findByText('Agent Evolve')
    expect(screen.queryByText('Agent Gateway')).not.toBeInTheDocument()
    expect(screen.getByText(snapshot.evolve.url ?? '')).toBeInTheDocument()
    expect(screen.getByText('Authentication required')).toBeInTheDocument()
    expect(screen.getByText('Unknown')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Open original dashboard' })[0])
    expect(openOperationsDashboard).toHaveBeenCalledWith(snapshot.evolve.url, 'Agent Evolve')
  })

  it('keeps a slow read explicit, then recovers from an unavailable backend on refresh', async () => {
    let fail: (error: Error) => void = () => undefined
    const read = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject
          })
      )
      .mockResolvedValueOnce(snapshot)
    vi.stubGlobal('api', { rateLimits: { getDashboardSources: read } })
    render(<OperationsDashboardSourcesPane />)
    expect(screen.getByText('Checking dashboard sources…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeDisabled()
    fail(new Error('backend unavailable'))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByRole('heading', { name: 'Agent Evolve' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('does not open client loopback URLs for web clients without a local desktop owner', async () => {
    const source = { ...snapshot.evolve, url: null, status: 'unsupported_client' } as const
    vi.stubGlobal('api', {
      rateLimits: {
        getDashboardSources: vi.fn().mockResolvedValue({
          ...snapshot,
          evolve: source
        })
      }
    })
    render(<OperationsDashboardSourcesPane />)
    await screen.findByRole('heading', { name: 'Agent Evolve' })
    for (const button of screen.getAllByRole('button', { name: 'Open original dashboard' })) {
      expect(button).toBeDisabled()
    }
    expect(
      within(screen.getByTestId('operations-dashboard-sources')).getAllByText(
        'Available in the desktop app'
      )
    ).toHaveLength(1)
    await waitFor(() => expect(openOperationsDashboard).not.toHaveBeenCalled())
  })
})
