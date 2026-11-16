import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { afterEach, vi, type Mock } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { RoomV2AgentCaller } from '../../shared/room-v2-agent-action-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { RoomV2Repository } from './room-v2-repository'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { RoomV2AgentActions } from './room-v2-agent-actions'

export const ACTION_NOW = '2026-09-12T00:00:00.000Z'
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) {
    await close()
  }
})

type TestProvider = {
  agent: 'hermes' | 'codex'
  agentId: string
  adapter: NativeSessionAdapter & {
    send: Mock<NativeSessionAdapter['send']>
    resume: Mock<NativeSessionAdapter['resume']>
    createSession: Mock<NonNullable<NativeSessionAdapter['createSession']>>
  }
  state: { completeAutomatically: boolean; currentTurn: string; text?: string }
  complete: () => void
}

export function agentActionProvider(agent: 'hermes' | 'codex', agentId: string): TestProvider {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let sequence = 0
  let lastBinding: NativeSessionBinding | null = null
  const state: TestProvider['state'] = { completeAutomatically: true, currentTurn: '' }
  const complete = () => emit('completed')
  function emit(phase: 'working' | 'completed') {
    const frame: NativeSessionEvent = {
      binding: lastBinding!,
      message: {
        id: state.currentTurn,
        role: 'assistant',
        source: 'hook',
        timestamp: Date.parse(ACTION_NOW),
        turnId: state.currentTurn,
        blocks: [{ type: 'text', text: state.text ?? `${agentId} reply ${sequence}` }]
      },
      lifecycle: { state: phase, turnId: state.currentTurn, timestamp: Date.parse(ACTION_NOW) }
    }
    for (const listener of listeners) {
      listener(frame)
    }
  }
  const adapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway,
    turnCorrelation: 'provider',
    supportsSendGuard: true,
    createSession: vi.fn(async () => ({
      runtimeSessionId: `runtime-${agentId}`,
      providerSessionId: `session-${agentId}`
    })),
    resume: vi.fn(async () => ({ runtimeSessionId: `resumed-${agentId}`, messages: [] })),
    send: vi.fn(
      async (binding: NativeSessionBinding, _text: string, options?: NativeSessionSendOptions) => {
        options?.beforeSend()
        lastBinding = binding
        state.currentTurn = `${agentId}-turn-${++sequence}`
        emit('working')
        if (state.completeAutomatically) {
          complete()
        }
        return { turnId: state.currentTurn }
      }
    ),
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: (listener: (event: NativeSessionEvent) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  } satisfies NativeSessionAdapter
  return { agent, agentId, adapter, state, complete }
}

export async function agentActionFixture(legacyDirect = false) {
  const repository = new RoomV2Repository(':memory:')
  const kernel = new CollaborationKernelRepository(':memory:')
  const clock = { at: ACTION_NOW }
  const now = () => new Date(clock.at)
  const coordinator = new CollaborationWakeCoordinator(kernel, { now })
  for (const roomId of ['room-a', 'room-b']) {
    repository.createRoom({
      schemaVersion: 2,
      id: roomId,
      idempotencyKey: legacyDirect && roomId === 'room-a' ? 'agent-direct-pair' : roomId,
      kind: 'group',
      title: roomId,
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'owner' },
      createdAt: ACTION_NOW,
      updatedAt: ACTION_NOW
    })
    for (const agentId of ['a', 'b']) {
      repository.putMember({
        schemaVersion: 2,
        roomId,
        agentId,
        role: 'member',
        status: 'active',
        joinedAt: ACTION_NOW
      })
    }
  }
  const a = agentActionProvider('hermes', 'a')
  const b = agentActionProvider('codex', 'b')
  const conversations = new RoomV2NativeConversations(repository, {
    adapters: new Map<string, NativeSessionAdapter>([
      ['hermes', a.adapter],
      ['codex', b.adapter]
    ]),
    resolveContext: (agentId) => ({
      provider: agentId === 'a' ? 'hermes' : 'codex',
      agentInstanceId: null,
      model: null,
      cwd: '/tmp/room-action-test',
      ownerRef: `native-owner:v1:${agentId.repeat(64)}`
    }),
    now
  })
  const callerOverrides = new Map<string, RoomV2AgentCaller | null>()
  let actions: RoomV2AgentActions
  const recovery = new RoomV2NativeRecovery(repository, kernel, conversations)
  const delivery = new RoomV2NativeDelivery({
    settleExitedBusyWake: recovery.settleExitedBusyWake,
    repository,
    kernel,
    coordinator,
    conversations,
    now,
    authorizeAgentEvent: (event) => actions.authority.event(event),
    onReplyCommitted: (event) => actions.acceptNativeReply(event),
    onConversationIdle: () => actions.onConversationIdle()
  })
  const constructActions = () =>
    new RoomV2AgentActions({
      repository,
      kernel,
      now,
      deliver: (event) => delivery.deliver(event),
      resolveCaller: (credential) => {
        if (typeof credential !== 'string') {
          return null
        }
        if (callerOverrides.has(credential)) {
          return callerOverrides.get(credential)!
        }
        const agentId =
          credential === 'credential-a' ? 'a' : credential === 'credential-b' ? 'b' : null
        return agentId
          ? { roomId: 'room-a', agentId, sessionRef: `session-${agentId}`, membershipEpoch: 0 }
          : null
      }
    })
  actions = constructActions()
  const grant = {
    schemaVersion: 1 as const,
    grantId: 'grant-a',
    subjectAgentId: 'a',
    scope: { kind: 'room' as const, id: 'room-a' },
    actions: ['room.post' as const, 'room.wake' as const],
    issuedBy: 'studio:local-user',
    issuedAt: ACTION_NOW,
    expiresAt: '2026-09-12T01:00:00.000Z',
    status: 'active' as const,
    versionHash: 'version-1',
    constraints: { maxRoundTrips: 1 }
  }
  kernel.putGrant(grant)
  const operatorEvent = (id: string) =>
    repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: 'room-a',
      type: 'message',
      actor: { kind: 'operator', id: 'owner' },
      subjectAgentId: 'a',
      body: 'Read the room',
      correlationId: id,
      createdAt: now().toISOString()
    }).event
  const initial = operatorEvent('initial')
  await delivery.deliver(initial)
  const request = {
    action: 'a2a.send_message_to_agent' as const,
    roomId: 'room-a',
    grantId: grant.grantId,
    idempotencyKey: 'question',
    seenSequence: initial.sequence,
    body: 'Please review this',
    targetAgentId: 'b'
  }
  cleanup.push(async () => {
    actions.close()
    await delivery.close()
    repository.close()
    kernel.close()
  })
  return {
    recovery,
    repository,
    kernel,
    conversations,
    delivery,
    a,
    b,
    clock,
    grant,
    request,
    callerOverrides,
    operatorEvent,
    get actions() {
      return actions
    },
    reconstructActions() {
      actions.close()
      actions = constructActions()
      return actions
    },
    constructAdditionalActions() {
      return constructActions()
    }
  }
}
