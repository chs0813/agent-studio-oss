import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { StudioTicket } from '../../shared/studio-ticket'
import type { StudioRuntimeEvent } from '../../shared/studio-runtime-events'
import type { EaselUpstreamCheck } from '../../shared/media/easel-upstream'
import { EaselUpstreamInspection } from './easel-upstream-inspection'
import type { EaselUpstreamReport } from './easel-upstream-report'

describe('Easel upstream inspection on the original routine clock', () => {
  it('opens one original ticket per range, records latest as an event and keeps failures visible', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'easel-inspection-test-'))
    let now = Date.parse('2026-10-31T00:00:00Z')
    let saved: EaselUpstreamCheck | null = null
    const tickets: StudioTicket[] = []
    const events: StudioRuntimeEvent[] = []
    let report: EaselUpstreamReport = {
      from: 'a'.repeat(40),
      to: 'b'.repeat(40),
      behind: 2,
      conflicts: [],
      unresolvedImports: []
    }
    const check = vi.fn(async () => report)
    const inspection = new EaselUpstreamInspection({
      dataDir,
      now: () => now,
      hours: () => 168,
      read: () => saved,
      save: (value) => {
        saved = value
      },
      check,
      tickets: {
        list: () => tickets,
        open: (ticket) => {
          tickets.push(ticket)
          return ticket
        }
      },
      events: {
        append: (input) => {
          const event: StudioRuntimeEvent = {
            agentId: null,
            roomId: null,
            sessionId: null,
            ticketId: null,
            reason: null,
            at: new Date(now).toISOString(),
            ...input,
            id: `event-${events.length}`
          }
          events.push(event)
          return event
        }
      }
    })
    try {
      await Promise.all([inspection.tick(), inspection.tick()])
      expect(check).toHaveBeenCalledTimes(1)
      expect(tickets).toHaveLength(1)
      expect(
        JSON.parse(
          await readFile(
            join(dataDir, 'easel-upstream-reports', `${report.from}-${report.to}.json`),
            'utf8'
          )
        )
      ).toEqual(report)
      await inspection.tick()
      expect(check).toHaveBeenCalledTimes(1)
      now += 168 * 3_600_000
      await inspection.tick()
      expect(tickets).toHaveLength(1)
      report = { ...report, from: report.to, behind: 0 }
      now += 168 * 3_600_000
      await inspection.tick()
      expect(events.at(-1)?.state).toBe('latest')
      expect(tickets).toHaveLength(1)
      expect(saved).toMatchObject({ state: 'latest', behind: 0 })
      check.mockRejectedValueOnce(new Error('offline'))
      now += 168 * 3_600_000
      await inspection.tick()
      expect(saved).toMatchObject({ state: 'failed', behind: null, error: 'offline' })
      expect(events.at(-1)?.level).toBe('error')
      inspection.stop()
      now += 168 * 3_600_000
      await inspection.tick()
      expect(check).toHaveBeenCalledTimes(4)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
