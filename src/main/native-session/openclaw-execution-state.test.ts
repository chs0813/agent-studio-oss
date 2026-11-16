import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { requestOpenClawGatewaySession } from './openclaw-gateway-session-request'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2NativeConversations } from '../room-v2/room-v2-native-conversations'
import { RoomV2NativeRecovery } from '../room-v2/room-v2-native-recovery'
import { RoomV2MemberSettlement } from '../room-v2/room-v2-member-settlement'
import { member, room } from '../studio-tickets/studio-ticket.fixture'

vi.mock('./openclaw-gateway-session-request', () => ({ requestOpenClawGatewaySession: vi.fn() }))
afterEach(() => {
  vi.clearAllMocks()
})
const binding = { agent: 'openclaw' as const, sessionId: 'agent:main:original-room' }

it.each([true, false])(
  'uses the original Gateway session hasActiveRun=%s even without a local bridge',
  async (active) => {
    vi.mocked(requestOpenClawGatewaySession).mockResolvedValue({
      session: { key: binding.sessionId, hasActiveRun: active }
    })
    const owner: NativeSessionAdapter = new OpenClawAcpSessionAdapter({ command: 'openclaw-test' })
    expect(await owner.inspectExecutionState?.(binding)).toBe(active ? 'live' : 'exited')
    expect(requestOpenClawGatewaySession).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'openclaw-test' }),
      'sessions.describe',
      { key: binding.sessionId }
    )
    await owner.close()
  }
)

it.each([null, { key: binding.sessionId }, { key: 'agent:main:different', hasActiveRun: false }])(
  'does not treat missing state or another session as idle (%j)',
  async (session) => {
    vi.mocked(requestOpenClawGatewaySession).mockResolvedValue({ session })
    const owner: NativeSessionAdapter = new OpenClawAcpSessionAdapter({ command: 'openclaw-test' })
    expect(await owner.inspectExecutionState?.(binding)).toBe('unverifiable')
    await owner.close()
  }
)

it('keeps a transport failure unverifiable instead of guessing native exit', async () => {
  vi.mocked(requestOpenClawGatewaySession).mockRejectedValue(new Error('gateway_unavailable'))
  const owner: NativeSessionAdapter = new OpenClawAcpSessionAdapter({ command: 'openclaw-test' })
  expect(await owner.inspectExecutionState?.(binding)).toBe('unverifiable')
  await owner.close()
})

it('releases an orphaned Room fence only after the real OpenClaw adapter reads explicit Gateway idle', async () => {
  const rooms = new RoomV2Repository(':memory:')
  const kernel = new CollaborationKernelRepository(':memory:')
  const child = new OpenClawAcpTestChild()
  const adapter = new OpenClawAcpSessionAdapter({
    command: 'openclaw-test',
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing ACP fixture implements the stdio/event methods consumed by OpenClawAcpTransport; no OS process is spawned.
    spawnProcess: () => child as never,
    requestTimeoutMs: 1000
  })
  const conversations = new RoomV2NativeConversations(rooms, {
    adapters: new Map([['openclaw', adapter]]),
    resolveContext: () => ({
      provider: 'openclaw',
      agentInstanceId: null,
      model: null,
      cwd: tmpdir(),
      ownerRef: `native-owner:v1:${'a'.repeat(64)}`
    })
  })
  const recovery = new RoomV2NativeRecovery(rooms, kernel, conversations)
  try {
    rooms.createRoom(room('room'))
    rooms.putMember(member('room', 'agent'))
    await conversations.open('room', 'agent')
    const saved = rooms.getConversationBinding('room', 'agent')!
    rooms.putConversationBinding({ ...saved, status: 'stale' })
    const settlement = RoomV2MemberSettlement.attach(rooms, conversations, recovery)
    vi.mocked(requestOpenClawGatewaySession).mockResolvedValue({
      session: { key: saved.sessionRef, hasActiveRun: true }
    })
    await settlement.settleAll()
    expect(rooms.getConversationBinding('room', 'agent')?.status).toBe('stale')
    vi.mocked(requestOpenClawGatewaySession).mockResolvedValue({
      session: { key: saved.sessionRef, hasActiveRun: false }
    })
    await settlement.settleAll()
    expect(rooms.getConversationBinding('room', 'agent')?.status).toBe('active')
    expect(child.requests.map((request) => request.method)).not.toContain('session/prompt')
  } finally {
    await recovery.close()
    await adapter.close()
    rooms.close()
    kernel.close()
  }
})

it('does not release a locally running prompt even when the Gateway read races with it', async () => {
  const busy = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.mocked(requestOpenClawGatewaySession).mockResolvedValue({
    session: { key: binding.sessionId, hasActiveRun: false }
  })
  const { inspectOpenClawExecutionState } = await import('./openclaw-execution-state')
  expect(
    await inspectOpenClawExecutionState(
      binding,
      { command: 'openclaw-test' },
      new Map([[binding.sessionId, { isBusy: busy }]]),
      false
    )
  ).toBe('live')
})

it('returns live immediately for an active original bridge without probing or replacing it', async () => {
  const { inspectOpenClawExecutionState } = await import('./openclaw-execution-state')
  expect(
    await inspectOpenClawExecutionState(
      binding,
      {},
      new Map([[binding.sessionId, { isBusy: () => true }]]),
      false
    )
  ).toBe('live')
  expect(requestOpenClawGatewaySession).not.toHaveBeenCalled()
})

it('does not inspect another system or a closed adapter', async () => {
  const { inspectOpenClawExecutionState } = await import('./openclaw-execution-state')
  expect(
    await inspectOpenClawExecutionState({ ...binding, agent: 'codex' }, {}, new Map(), false)
  ).toBe('unverifiable')
  expect(await inspectOpenClawExecutionState(binding, {}, new Map(), true)).toBe('unverifiable')
  expect(requestOpenClawGatewaySession).not.toHaveBeenCalled()
})
