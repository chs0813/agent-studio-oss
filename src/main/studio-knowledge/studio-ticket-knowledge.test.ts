import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { EvolveResponse } from './evolve-command-client'
import { obsidianLink, readEvolveVaultName, StudioTicketKnowledge } from './studio-ticket-knowledge'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))

function fixture(ingestOk = true) {
  const folder = mkdtempSync(join(tmpdir(), 'studio-ticket-knowledge-'))
  const kernel = new CollaborationKernelRepository(':memory:')
  const rooms = new RoomV2Repository(':memory:')
  cleanups.push(() => {
    kernel.close()
    rooms.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const client = {
    ingest: vi.fn(async (_input: unknown): Promise<EvolveResponse> =>
      ingestOk
        ? {
            schema_version: 'evolve-api.v1' as const,
            ok: true as const,
            result: { id: 's-0123456789abcdef', path: '30-Knowledge/Sources/s-0123456789abcdef.md' }
          }
        : {
            schema_version: 'evolve-api.v1' as const,
            ok: false as const,
            error: { code: 'unavailable' as const }
          }
    ),
    registerOutcome: vi.fn(async (_input: unknown): Promise<EvolveResponse> => ({
      schema_version: 'evolve-api.v1' as const,
      ok: true as const,
      result: { task_id: 'work-1' }
    }))
  }
  const knowledge = new StudioTicketKnowledge({
    store: kernel.tickets,
    events: rooms.runtimeEvents,
    client,
    receiptsDir: join(folder, 'receipts'),
    vaultName: async () => 'Agent-Operations',
    since: '2026-11-04T12:00:00.000Z',
    now: () => new Date('2026-11-04T13:00:00.000Z')
  })
  const ticket = (id: string, updatedAt: string) =>
    StudioTicketSchema.parse({
      schemaVersion: 1,
      ticketId: id,
      kind: 'work',
      parentTicketId: null,
      title: '修复私聊',
      goal: '私聊能发出',
      acceptance: '有回归测试',
      priority: 'normal',
      department: '开发部',
      unitId: 'dev',
      projectId: null,
      requester: { kind: 'operator' },
      source: { kind: 'user' },
      status: 'accepted',
      waitingReason: null,
      returns: 0,
      dispatch: { roomId: 'dev-room', eventId: 'e', leadAgentId: 'lead' },
      report: '根因：写锁。提交 abc123。',
      reviewNote: null,
      taskContractIds: [],
      createdAt: '2026-11-04T10:00:00.000Z',
      updatedAt
    })
  return { kernel, rooms, client, knowledge, ticket, folder }
}

describe('accepted ticket hand-off to the shared knowledge layer', () => {
  it('stores the delivery in Evolve, registers the outcome and links it on the ticket', async () => {
    const f = fixture()
    f.kernel.tickets.create(f.ticket('work-1', '2026-11-04T12:30:00.000Z'))
    await f.knowledge.reconcile()
    const input = z
      .object({ path: z.string(), source_system: z.string() })
      .passthrough()
      .parse(f.client.ingest.mock.calls[0]?.[0])
    expect(input.source_system).toBe('studio')
    expect(readFileSync(input.path, 'utf8')).toContain('根因：写锁。提交 abc123。')
    const link =
      'obsidian://open?vault=Agent-Operations&file=30-Knowledge%2FSources%2Fs-0123456789abcdef'
    expect(f.client.registerOutcome).toHaveBeenCalledWith({
      task_id: 'work-1',
      title: '修复私聊',
      project: '开发部',
      link
    })
    expect(f.kernel.tickets.get('work-1')?.knowledge).toMatchObject({
      sourceId: 's-0123456789abcdef',
      link,
      outcomeRegistered: true
    })
    await f.knowledge.reconcile()
    expect(f.client.ingest).toHaveBeenCalledTimes(1)
  })

  it('does not back-fill tickets accepted before the hand-off was enabled', async () => {
    const f = fixture()
    f.kernel.tickets.create(f.ticket('old', '2026-11-04T11:00:00.000Z'))
    await f.knowledge.reconcile()
    expect(f.client.ingest).not.toHaveBeenCalled()
  })

  it('records a failed hand-off and never marks the ticket as linked', async () => {
    const f = fixture(false)
    f.kernel.tickets.create(f.ticket('work-2', '2026-11-04T12:30:00.000Z'))
    await f.knowledge.reconcile()
    expect(f.kernel.tickets.get('work-2')?.knowledge).toBeUndefined()
    expect(f.rooms.runtimeEvents.latest('delivery', 'ticket-knowledge:work-2')).toMatchObject({
      state: 'unknown',
      reason: 'evolve_unavailable'
    })
    expect(f.client.registerOutcome).not.toHaveBeenCalled()
  })
})

describe('outcome registration retry', () => {
  it('retries only the outcome registration when the note was stored but registering failed', async () => {
    const f = fixture()
    f.client.registerOutcome.mockResolvedValueOnce({
      schema_version: 'evolve-api.v1' as const,
      ok: false as const,
      error: { code: 'unavailable' as const }
    })
    f.kernel.tickets.create(f.ticket('work-3', '2026-11-04T12:30:00.000Z'))
    await f.knowledge.reconcile()
    expect(f.kernel.tickets.get('work-3')?.knowledge?.outcomeRegistered).toBe(false)
    expect(f.client.registerOutcome).toHaveBeenCalledTimes(1)
    await f.knowledge.handOff(f.kernel.tickets.get('work-3')!)
    expect(f.client.ingest).toHaveBeenCalledTimes(1)
    expect(f.client.registerOutcome).toHaveBeenCalledTimes(2)
    expect(f.kernel.tickets.get('work-3')?.knowledge?.outcomeRegistered).toBe(true)
  })
})

describe('Evolve vault name', () => {
  it('reads the vault folder name from Evolve config', async () => {
    const root = mkdtempSync(join(tmpdir(), 'evolve-root-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    mkdirSync(join(root, 'config'))
    writeFileSync(
      join(root, 'config', 'evolve.toml'),
      '[paths]\nvault = "/Users/x/Obsidian-vaults/Agent-Operations"\n'
    )
    await expect(readEvolveVaultName(root)).resolves.toBe('Agent-Operations')
    await expect(readEvolveVaultName(join(root, 'missing'))).resolves.toBeNull()
    expect(obsidianLink('A B', 'x/y.md')).toBe('obsidian://open?vault=A%20B&file=x%2Fy')
  })
})
