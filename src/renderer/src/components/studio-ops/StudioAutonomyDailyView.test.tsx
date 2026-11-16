// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { StudioRuntimeEventSchema } from '../../../../shared/studio-runtime-events'
import { StudioAutonomyDailyView } from './StudioAutonomyDailyView'

afterEach(cleanup)

describe('autonomy daily view', () => {
  it('shows actual digest groups and reports truncated source evidence', () => {
    const event = StudioRuntimeEventSchema.parse({
      id: 'daily-1',
      at: '2026-11-01T12:00:00Z',
      kind: 'approval',
      level: 'info',
      objectId: 'daily-1',
      agentId: null,
      roomId: null,
      sessionId: null,
      ticketId: null,
      state: 'digest',
      reason: null,
      approvalDigest: {
        day: '2026-11-01',
        startAt: '2026-11-01T00:00:00Z',
        endAt: '2026-11-01T12:00:00Z',
        truncated: true,
        groups: [
          {
            kind: 'publish',
            decidedBy: 'operator',
            decision: 'decline',
            count: 3,
            currency: null,
            amountMinor: null
          }
        ]
      }
    })
    render(<StudioAutonomyDailyView events={[event]} />)
    expect(screen.getByText('2026-11-01')).not.toBeNull()
    expect(screen.getByText('Declined')).not.toBeNull()
    expect(screen.getByText('3')).not.toBeNull()
    expect(screen.getByRole('status').textContent).toContain('incomplete')
  })

  it('does not invent a report when none was read', () => {
    render(<StudioAutonomyDailyView events={[]} />)
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('No autonomy daily report has been read yet.')).not.toBeNull()
  })
})
