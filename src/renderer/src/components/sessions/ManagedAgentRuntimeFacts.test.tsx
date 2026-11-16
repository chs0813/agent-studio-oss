// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentRuntimeFacts } from './ManagedAgentRuntimeFacts'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)

describe('native response presentation', () => {
  it('shows response provenance and reported policy, without implying Agent-wide permissions', () => {
    render(
      <ManagedAgentRuntimeFacts
        facts={{
          sessionId: 'a',
          source: 'thread/resume',
          observedAt: '2026-10-04T00:00:00Z',
          model: 'reported-model',
          modelProvider: 'openai',
          approvalPolicy: 'never',
          sandbox: { type: 'workspaceWrite', networkAccess: false, writableRoots: ['/work'] }
        }}
      />
    )
    expect(screen.getByText('reported-model')).toBeTruthy()
    expect(screen.getByText('never')).toBeTruthy()
    expect(screen.getByText(/thread\/resume · 2026/)).toBeTruthy()
    expect(screen.getByText(/"networkAccess":false/)).toBeTruthy()
    expect(screen.getByText(/not a live permission check/)).toBeTruthy()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
  it('keeps missing data unconfirmed without exposing a configuration control', () => {
    render(<ManagedAgentRuntimeFacts />)
    expect(screen.getByText('Not confirmed')).toBeTruthy()
    expect(screen.getByText(/Reading does not start a session/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
