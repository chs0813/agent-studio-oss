import { beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { readStudioKnowledgeApprovalDecision } from '../studio-messaging/studio-knowledge-approval'
import { sourceEntry, sourceMetadata } from '../studio-knowledge/studio-knowledge-read.fixture'
import { EvolveCommandClient } from '../studio-knowledge/evolve-command-client'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'

const mocks = vi.hoisted(() => ({ handle: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
import { registerStudioKnowledgeHandlers } from './studio-knowledge'

function renderer() {
  const mainFrame = {}
  return {
    sender: {
      id: 7,
      mainFrame,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file:///studio/index.html'
    },
    senderFrame: mainFrame
  }
}
function handler(channel: string) {
  const entry = mocks.handle.mock.calls.find(([name]) => name === channel)
  if (!entry) {
    throw new Error(`missing_handler:${channel}`)
  }
  return entry[1]
}
beforeEach(() => {
  vi.clearAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
})

it('guards knowledge reads, reviews and rotation history against untrusted renderers before doing work', () => {
  const stats = vi.spyOn(EvolveCommandClient.prototype, 'stats')
  registerStudioKnowledgeHandlers(() => null)
  const event = renderer()
  for (const channel of ['read', 'detail', 'review']) {
    expect(() => handler(`studioKnowledge:${channel}`)({ ...event, senderFrame: {} }, {})).toThrow(
      'ipc_untrusted_renderer'
    )
  }
  expect(() =>
    handler('studioSubscriptions:rotationRecords')({ ...event, senderFrame: {} }, {})
  ).toThrow('ipc_untrusted_renderer')
  expect(stats).not.toHaveBeenCalled()
  stats.mockRestore()
})

it('preserves strict input validation and reports unavailable original owners independently', async () => {
  const evolve = new EvolveCommandClient({
    run: async () => ({
      code: 0,
      signal: null,
      stdout: JSON.stringify({
        schema_version: 'evolve-api.v1',
        ok: false,
        error: { code: 'unavailable' }
      }),
      stderr: '',
      timedOut: false
    })
  })
  registerStudioKnowledgeHandlers(() => null, evolve)
  const event = renderer()
  expect(handler('studioSubscriptions:rotationRecords')(event, {})).toEqual({
    available: false,
    items: []
  })
  expect(() => handler('studioSubscriptions:rotationRecords')(event, { limit: 501 })).toThrow()
  await expect(
    handler('studioKnowledge:read')(event, {
      kind: 'knowledge',
      filters: {},
      limit: 20,
      shell: 'extra'
    })
  ).rejects.toThrow()
  for (const channel of ['stats', 'reviewList', 'knowledgeList']) {
    expect(mocks.handle.mock.calls.some(([name]) => name === `studioKnowledge:${channel}`)).toBe(
      false
    )
  }
  expect(
    await handler('studioKnowledge:detail')(event, { knowledgeId: 'k-0123456789abcdef' })
  ).toEqual({ ok: false, error: { code: 'unavailable' } })
  expect(handler('studioKnowledge:review')(event, {})).toEqual({
    ok: false,
    error: 'studio_owner_unavailable'
  })
})

it('uses the current original host after an initially unavailable registration without initializing it from reads', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-cold-knowledge-'))
  let current: RoomV2Runtime | null = null
  let initialized: RoomV2Runtime | null = null
  const readOwner = vi.fn(() => current)
  const evolve = new EvolveCommandClient({
    run: async () => ({
      code: 0,
      signal: null,
      stdout: JSON.stringify({
        schema_version: 'evolve-api.v1',
        ok: true,
        result: { items: [], cursor: null }
      }),
      stderr: '',
      timedOut: false
    })
  })
  const apply = vi.spyOn(evolve, 'applyReviewedStatus').mockResolvedValue({
    schema_version: 'evolve-api.v1',
    ok: true,
    result: { id: sourceMetadata.id, status: 'active' }
  })
  registerStudioKnowledgeHandlers(readOwner, evolve)
  const event = renderer()
  const request = {
    knowledge: {
      knowledgeId: sourceMetadata.id,
      sourceRevision: sourceEntry.source_revision,
      action: 'active',
      snapshot: { metadata: sourceMetadata, body: sourceEntry.body }
    },
    decision: 'approve'
  }
  try {
    expect(await handler('studioKnowledge:read')(event, { kind: 'knowledge' })).toMatchObject({
      ok: true
    })
    expect(handler('studioKnowledge:review')(event, request)).toEqual({
      ok: false,
      error: 'studio_owner_unavailable'
    })
    expect(handler('studioSubscriptions:rotationRecords')(event)).toEqual({
      available: false,
      items: []
    })
    expect(apply).not.toHaveBeenCalled()
    // The original host recovers later; the already registered IPC must see that same owner.
    initialized = new RoomV2Runtime(directory, { messages: [], agents: [] })
    current = initialized
    expect(initialized.getStatus().ready).toBe(true)
    expect(initialized.repository.listRooms()).toEqual([])
    await handler('studioKnowledge:read')(event, { kind: 'knowledge' })
    expect(handler('studioSubscriptions:rotationRecords')(event)).toEqual({
      available: true,
      items: []
    })
    expect(initialized.repository.listRooms()).toEqual([])
    expect(await handler('studioKnowledge:review')(event, request)).toMatchObject({
      ok: true,
      status: 'approved',
      applied: true
    })
    const room = initialized.repository.getRoomByIdempotencyKey('studio:knowledge-governance:v1')
    if (!room) {
      throw new Error('cold_knowledge_room_missing')
    }
    expect(initialized.repository.listRooms()).toHaveLength(1)
    expect(initialized.repository.listMembers(room.id)).toEqual([])
    const attention = initialized.repository.listAttentionItems(room.id)[0]
    expect(
      readStudioKnowledgeApprovalDecision(initialized.repository, room.id, attention.id)
    ).toMatchObject({
      ok: true,
      status: 'approved',
      decision: { actor: { kind: 'operator', id: 'studio:local-user' } }
    })
    current = null
    expect(handler('studioSubscriptions:rotationRecords')(event)).toEqual({
      available: false,
      items: []
    })
  } finally {
    await initialized?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
