import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { createWorkBuddyDesktopAdapter } from '../native-session/workbuddy-desktop-adapter'
import { workBuddyCanaryIdentitySchema } from '../native-session/workbuddy-canary-identity.fixture'
import { RoomV2AgentActions } from './room-v2-agent-actions'
import { RoomV2AgentToolBridge } from './room-v2-agent-tool-bridge'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'
import { RoomV2Repository } from './room-v2-repository'

/** Reuses the accepted Agent and Room child; never recreates an uncertain native submission. */
it.skipIf(process.env.STUDIO_WORKBUDDY_ROOM_TOOLS !== '1')(
  'reads the real Room turn through the original SDK delegate tool and one-time approval',
  async () => {
    const directory = join(homedir(), '.codex/artifacts/agent-studio-workbuddy-room-business')
    const identity = workBuddyCanaryIdentitySchema.parse(
      JSON.parse(
        readFileSync(
          join(
            homedir(),
            '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'
          ),
          'utf8'
        )
      )
    )
    const digest = createHash('sha256').update(identity.sessionId).digest('hex')
    const agentId = `workbuddy-test-${digest.slice(0, 20)}`
    const roomId = 'workbuddy-native-group-business-v3'
    const eventId = 'workbuddy-room-tools-context-20261010'
    const marker = 'WORKBUDDY_ROOM_CONTEXT_VERIFIED_20261010'
    const agent: ManagedAgentInstance = {
      id: agentId,
      system: 'workbuddy',
      displayName: 'Existing WorkBuddy test Agent',
      workspaceId: 'workbuddy-original-canary',
      workspacePath: identity.cwd,
      createdAt: '2026-10-10T00:00:00Z',
      lastOpenedAt: null,
      tabId: null,
      providerSession: { key: 'session_id', id: identity.sessionId }
    }
    const repository = new RoomV2Repository(join(directory, 'room-v2.sqlite'))
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const adapter = createWorkBuddyDesktopAdapter({ requestTimeoutMs: 120_000 })
    const resolver = new RoomV2RegistryContextResolver({
      listAgents: () => [agent],
      isLocalWorkspace: () => true,
      resolveNativeOwner: (binding) => adapter.getNativeSessionOwner(binding)
    })
    let delivery: RoomV2NativeDelivery
    let actions: RoomV2AgentActions
    const bridge = new RoomV2AgentToolBridge({
      repository,
      kernel,
      delivery: () => delivery,
      actions: () => actions
    })
    let toolCalls = 0
    let nativeSends = 0
    let approvals = 0
    let contextVerified = false
    let completed = false
    let failureCode: string | null = null
    let approvalError: unknown
    let approvalWork = Promise.resolve()
    const originalTools = bridge.toolsForConversation(roomId, agentId)
    const tools = {
      ...originalTools,
      execute: async (request: Parameters<typeof originalTools.execute>[0]) => {
        const result = await originalTools.execute(request)
        if (request.tool === 'room_get_context' && result.success) {
          const context = z
            .object({
              roomId: z.literal(roomId),
              agentId: z.literal(agentId),
              incoming: z.object({ eventId: z.literal(eventId) }),
              members: z.array(z.object({ agentId: z.string() }))
            })
            .parse(JSON.parse(result.text))
          contextVerified = context.members.some((member) => member.agentId === agentId)
          toolCalls++
        }
        return result
      }
    }
    const conversations = new RoomV2NativeConversations(repository, {
      adapters: new Map([['workbuddy', adapter]]),
      prepareContext: () => adapter.prepareMetadata(),
      resolveContext: (id) => {
        const current = resolver.resolve(id)
        const claim = repository.getConversationCreation(roomId, agentId)
        return current && claim ? { ...current, model: claim.context.model } : null
      },
      toolsForConversation: () => tools
    })
    delivery = new RoomV2NativeDelivery({
      settleExitedBusyWake: new RoomV2NativeRecovery(repository, kernel, conversations)
        .settleExitedBusyWake,
      repository,
      kernel,
      coordinator: new CollaborationWakeCoordinator(kernel),
      conversations,
      authorizeAgentEvent: (event) => actions.authority.event(event),
      onReplyCommitted: (event) => actions.acceptNativeReply(event),
      onConversationIdle: () => actions.onConversationIdle()
    })
    actions = new RoomV2AgentActions({
      repository,
      kernel,
      resolveCaller: (credential) => bridge.resolveCaller(credential),
      deliver: (event, authorizeEffect) => delivery.deliver(event, authorizeEffect)
    })
    const send = adapter.sendWithReceipt.bind(adapter)
    adapter.sendWithReceipt = async (binding, text, options) =>
      send(binding, text, {
        ...options,
        beforeSend: () => {
          options?.beforeSend?.()
          if (nativeSends !== 0) {
            throw new Error('workbuddy_room_duplicate_tool_turn_denied')
          }
          nativeSends++
        }
      })
    const namespaceKey = z.string().min(1).parse(tools.namespaceKey)
    const originalToolId = `as-room-${createHash('sha256').update(namespaceKey).digest('hex').slice(0, 32)}__room_get_context`
    const remove = adapter.onEvent((event) => {
      if (!event.awaitingApproval) {
        return
      }
      approvalWork = approvalWork
        .then(async () => {
          for (const approval of (await adapter.getSessionControls(event.binding)).approvals) {
            if (
              !approval.detail?.includes(JSON.stringify(originalToolId)) ||
              !approval.options.some((option) => option.id === 'allow')
            ) {
              throw new Error('workbuddy_room_context_approval_unidentified')
            }
            await adapter.respondSessionApproval(event.binding, approval.id, 'allow')
            approvals++
          }
        })
        .catch(async (error: unknown) => {
          approvalError = error
          await adapter.abort(event.binding)
        })
    })
    try {
      const child = repository.getConversationBinding(roomId, agentId)
      if (!child || repository.getEventByIdempotencyKey(roomId, eventId)) {
        throw new Error('workbuddy_room_tool_probe_requires_original_unsubmitted_turn')
      }
      await adapter.prepareMetadata()
      const event = repository.appendEvent({
        schemaVersion: 2,
        roomId,
        id: eventId,
        idempotencyKey: eventId,
        type: 'message',
        actor: { kind: 'operator', id: 'studio:canary' },
        subjectAgentId: agentId,
        body:
          `Call room_get_context exactly once with {}. Verify incoming.eventId is ${eventId} ` +
          `and roomId is ${roomId}, then reply only ${marker}. Do not use other tools or access files.`,
        correlationId: eventId,
        createdAt: new Date().toISOString()
      }).event
      await delivery.deliver(event)
      await vi.waitUntil(
        () => {
          const state = repository.listDeliveries(eventId)[0]?.status
          return state && ['completed', 'failed', 'cancelled', 'unknown'].includes(state)
        },
        { timeout: 120_000, interval: 250 }
      )
      expect(repository.listDeliveries(eventId)[0]?.status).toBe('completed')
      await approvalWork
      if (approvalError) {
        throw new Error('workbuddy_room_context_approval_unconfirmed')
      }
      expect(nativeSends).toBe(1)
      expect(toolCalls).toBe(1)
      expect(approvals).toBe(1)
      expect(contextVerified).toBe(true)
      expect(repository.getConversationBinding(roomId, agentId)?.sessionRef).toBe(child.sessionRef)
      expect(
        repository
          .listEvents(roomId)
          .events.some(
            (entry) =>
              entry.actor.kind === 'agent' && entry.actor.id === agentId && entry.body === marker
          )
      ).toBe(true)
      completed = true
    } catch (error) {
      failureCode =
        error instanceof Error && /^[a-z_]+$/.test(error.message)
          ? error.message
          : 'workbuddy_room_native_context_unconfirmed'
      throw new Error(failureCode)
    } finally {
      await delivery.close()
      await approvalWork
      remove()
      bridge.close()
      await adapter.close()
      kernel.close()
      repository.close()
      writeFileSync(
        join(directory, 'room-native-context-proof-20261010.json'),
        JSON.stringify(
          {
            status: completed ? 'pass' : 'failed',
            failureCode,
            nativeIdentityDigest: digest,
            nativeSends,
            toolCalls,
            approvals,
            contextVerified,
            nativeAgentIdentitiesCreated: 0,
            nativeSessionsCreated: 0,
            originalAppDatabaseWrites: 0,
            resourcesClosed: true,
            uiAcceptance: false
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    }
  },
  180_000
)
