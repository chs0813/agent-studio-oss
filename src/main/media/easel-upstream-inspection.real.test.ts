import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { EaselUpstreamCheck } from '../../shared/media/easel-upstream'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import { EaselUpstreamInspection } from './easel-upstream-inspection'
import { easelUpstreamReportSchema } from './easel-upstream-report'

const fixtures = process.env.ORCA_EASEL_UPSTREAM_REPORT_FIXTURE_DIR ?? ''
it.skipIf(!fixtures)(
  'feeds actual pinned Git reports into original persisted tickets and events',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'easel-inspection-real-'))
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const rooms = new RoomV2Repository(join(directory, 'rooms.sqlite'))
    let saved: EaselUpstreamCheck | null = null
    let now = Date.parse('2026-10-31T00:00:00Z')
    const tickets = new StudioTicketService({
      store: kernel.tickets,
      rooms,
      organization: () => ({
        schemaVersion: 1,
        directoryRevision: 0,
        organizationUnits: [],
        roles: [],
        agents: []
      }),
      deliver: async () => {
        throw new Error('No Agent should be called by this fixture')
      }
    })
    const reports = await Promise.all(
      ['behind', 'latest'].map(async (name) =>
        easelUpstreamReportSchema.parse(
          JSON.parse(await readFile(join(fixtures, `studio-easel-${name}-actual.json`), 'utf8'))
        )
      )
    )
    const first = reports[0]
    const latest = reports[1]
    if (!first || !latest) {
      throw new Error('Missing pinned Git reports')
    }
    let report = first
    const inspection = new EaselUpstreamInspection({
      dataDir: directory,
      tickets,
      events: rooms.runtimeEvents,
      hours: () => 168,
      now: () => now,
      read: () => saved,
      save: (value) => {
        saved = value
      },
      check: async () => report
    })
    try {
      expect(report.behind).toBe(34)
      expect(JSON.stringify(report.addedShared)).toContain('artifact_checkpoints.py')
      await inspection.tick()
      expect(tickets.list()).toHaveLength(1)
      const ticket = tickets.list()[0]
      expect(ticket?.status).toBe('waiting')
      expect(ticket?.waitingReason).toBe('department_missing')
      now += 168 * 3_600_000
      await inspection.tick()
      expect(tickets.list()).toHaveLength(1)
      report = latest
      expect(report.behind).toBe(0)
      now += 168 * 3_600_000
      await inspection.tick()
      expect(tickets.list()).toHaveLength(1)
      expect(rooms.runtimeEvents.latest('inspection', 'easel-upstream')?.state).toBe('latest')
      await writeFile(
        join(fixtures, 'studio-easel-inspection-actual-receipt.json'),
        `${JSON.stringify(
          {
            from: reports[0]?.from,
            to: report.to,
            behind: 34,
            tickets: tickets.list().map((item) => ({ id: item.ticketId, status: item.status })),
            finalCheck: saved
          },
          null,
          2
        )}\n`
      )
    } finally {
      inspection.stop()
      rooms.close()
      kernel.close()
      await rm(directory, { recursive: true, force: true })
    }
  }
)
