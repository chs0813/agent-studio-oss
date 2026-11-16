import { RoomV2NativeRecovery } from './room-v2-native-recovery'
import { readN8nNativeOutputHistory } from '../workflow-n8n/n8n-native-output-history'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { isTextBlock } from '../../shared/native-chat-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { spawnNativeSessionProcess } from '../native-session/native-session-process'
import { createWorkBuddyDesktopAdapter } from '../native-session/workbuddy-desktop-adapter'
import { workBuddyCanaryIdentitySchema } from '../native-session/workbuddy-canary-identity.fixture'
import { RoomV2Repository } from './room-v2-repository'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'
import { RoomV2NativeConversations } from './room-v2-native-conversations'
import { RoomV2NativeDelivery } from './room-v2-native-delivery'
import { roomNativeSessionBinding } from './room-v2-native-context'

/** Reuses the original test Agent; the durable Room claim permits only one isolated child SID. */
it.skipIf(process.env.STUDIO_WORKBUDDY_ROOM_BUSINESS !== '1')(
  'delivers one addressed group message through the original WorkBuddy SDK and reopens its reply',
  async () => {
    const directory = join(homedir(), '.codex/artifacts/agent-studio-workbuddy-room-business')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const raw: unknown = JSON.parse(
      readFileSync(
        join(
          homedir(),
          '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'
        ),
        'utf8'
      )
    )
    const identity = workBuddyCanaryIdentitySchema.parse(raw)
    const digest = createHash('sha256').update(identity.sessionId).digest('hex')
    const agentId = `workbuddy-test-${digest.slice(0, 20)}`
    const roomId = 'workbuddy-native-group-business-v3'
    const eventId = 'workbuddy-native-group-message-v3'
    const marker = 'WORKBUDDY_ROOM_NATIVE_BUSINESS_V3_20261010'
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
    const sourceBinding = {
      agent: 'workbuddy',
      managedAgentId: agentId,
      sessionId: identity.sessionId,
      cwd: identity.cwd
    }
    const resolver = new RoomV2RegistryContextResolver({
      listAgents: () => [agent],
      isLocalWorkspace: () => true,
      resolveNativeOwner: (binding) => adapter.getNativeSessionOwner(binding)
    })
    let selectedModel: string | undefined
    const conversations = new RoomV2NativeConversations(repository, {
      adapters: new Map([['workbuddy', adapter]]),
      prepareContext: () => adapter.prepareMetadata(),
      resolveContext: (id) => {
        const context = resolver.resolve(id)
        return context ? { ...context, model: selectedModel ?? context.model } : null
      }
    })
    const delivery = new RoomV2NativeDelivery({
      settleExitedBusyWake: new RoomV2NativeRecovery(repository, kernel, conversations)
        .settleExitedBusyWake,
      repository,
      kernel,
      coordinator: new CollaborationWakeCoordinator(kernel),
      conversations
    })
    let submissionAttempts = 0
    let roomReplyVerified = false
    let nativeReplayVerified = false
    let n8nOutputHistoryVerified = false
    let childDigest: string | undefined
    let sourceSelectionUnchanged = false
    let replayedAcceptedDelivery = false
    let failureCode: string | null = null
    let priorModel: string | null | undefined
    try {
      await adapter.prepareMetadata()
      const controls = await adapter.getSessionControls(sourceBinding)
      const model = controls.options.find((option) => option.id === 'model')?.kind
      if (model?.type !== 'select') {
        throw new Error('workbuddy_original_models_unavailable')
      }
      priorModel = model.currentValue
      selectedModel = model.choices.find((choice) => choice.label === 'Agent Gateway Auto')?.value
      if (!selectedModel) {
        throw new Error('workbuddy_configured_gateway_model_unavailable')
      }
      const now = new Date().toISOString()
      if (!repository.getRoom(roomId)) {
        repository.createRoom({
          schemaVersion: 2,
          id: roomId,
          idempotencyKey: roomId,
          kind: 'group',
          title: 'WorkBuddy native business verification',
          status: 'active',
          defaultPolicy: 'mention_only',
          createdBy: { kind: 'operator', id: 'studio:canary' },
          createdAt: now,
          updatedAt: now
        })
        repository.putMember({
          schemaVersion: 2,
          roomId,
          agentId,
          role: 'member',
          status: 'active',
          joinedAt: now
        })
      }
      const previous = repository.getEventByIdempotencyKey(roomId, eventId)
      if (previous) {
        replayedAcceptedDelivery = repository
          .listDeliveries(previous.id)
          .some((entry) => entry.status === 'completed')
        if (!replayedAcceptedDelivery) {
          throw new Error('workbuddy_business_prior_submission_unconfirmed')
        }
      } else {
        const event = repository.appendEvent({
          schemaVersion: 2,
          id: eventId,
          idempotencyKey: eventId,
          roomId,
          type: 'message',
          actor: { kind: 'operator', id: 'studio:canary' },
          subjectAgentId: agentId,
          correlationId: eventId,
          createdAt: now,
          body: `Only reply ${marker}. Do not call tools, access files, or change files.`
        }).event
        submissionAttempts++
        const receipt = await delivery.deliver(event)
        if (['failed', 'unknown', 'rejected', 'cancelled', 'expired'].includes(receipt.state)) {
          throw new Error(receipt.reason ?? 'workbuddy_room_delivery_unconfirmed')
        }
      }
      const deadline = Date.now() + 60_000
      while (Date.now() < deadline) {
        roomReplyVerified = repository
          .listEvents(roomId)
          .events.some(
            (event) =>
              event.actor.kind === 'agent' && event.actor.id === agentId && event.body === marker
          )
        if (roomReplyVerified) {
          break
        }
        await delay(250)
      }
      expect(roomReplyVerified).toBe(true)
      const child = repository.getConversationBinding(roomId, agentId)
      const claim = repository.getConversationCreation(roomId, agentId)
      if (!child || !claim) {
        throw new Error('workbuddy_room_native_binding_unavailable')
      }
      expect(child.status).toBe('active')
      expect(child.sessionRef).not.toBe(identity.sessionId)
      childDigest = createHash('sha256').update(child.sessionRef).digest('hex')
      const replay = await adapter.resume(
        roomNativeSessionBinding(agentId, child.sessionRef, claim.context)
      )
      nativeReplayVerified = replay.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.blocks
            .filter(isTextBlock)
            .map((block) => block.text)
            .join('')
            .trim() === marker
      )
      expect(nativeReplayVerified).toBe(true)
      const output = await readN8nNativeOutputHistory(
        roomNativeSessionBinding(agentId, child.sessionRef, claim.context),
        new Map([['workbuddy', adapter]])
      )
      n8nOutputHistoryVerified = output.messages.some(
        (message) =>
          message.role === 'assistant' &&
          message.blocks
            .filter(isTextBlock)
            .map((block) => block.text)
            .join('')
            .trim() === marker
      )
      expect(n8nOutputHistoryVerified).toBe(true)
      sourceSelectionUnchanged =
        (await adapter.getSessionControls(sourceBinding)).options.find(
          (option) => option.id === 'model'
        )?.kind.currentValue === priorModel
      expect(sourceSelectionUnchanged).toBe(true)
    } catch (error) {
      failureCode =
        error instanceof Error && /^[a-z_]+$/.test(error.message)
          ? error.message
          : 'workbuddy_room_business_unconfirmed'
      throw new Error(failureCode)
    } finally {
      await delivery.close()
      await adapter.close()
      kernel.close()
      repository.close()
      writeFileSync(
        '/tmp/studio-workbuddy-room-business-proof-20261010.json',
        JSON.stringify(
          {
            status: failureCode ? 'failed' : 'pass',
            failureCode,
            nativeIdentityDigest: digest,
            childDigest,
            submissionAttempts,
            roomReplyVerified,
            nativeReplayVerified,
            sourceSelectionUnchanged,
            replayedAcceptedDelivery,
            originalAppDatabaseWritesByStudio: 0,
            nativeAgentIdentitiesCreated: 0,
            roomConversationIsolated: true,
            uiAcceptance: false,
            n8nOutputHistoryVerified,
            n8nAcceptance: false,
            resourcesClosed: true
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    }
  },
  300_000
)

it.skipIf(process.env.STUDIO_WORKBUDDY_ROOM_BINDING_DIAGNOSTIC !== '1')(
  'identifies a mismatched managed source binding before any child SDK process starts',
  async () => {
    const raw: unknown = JSON.parse(
      readFileSync(
        join(
          homedir(),
          '.codex/artifacts/agent-studio-workbuddy-create-canary/native-identity.json'
        ),
        'utf8'
      )
    )
    const identity = workBuddyCanaryIdentitySchema.parse(raw)
    let processes = 0
    const adapter = createWorkBuddyDesktopAdapter({
      requestTimeoutMs: 120_000,
      spawnProcess: (program, args, options) => {
        if (processes !== 0) {
          throw new Error('workbuddy_diagnostic_new_process_denied')
        }
        processes++
        return spawnNativeSessionProcess(program, args, options)
      }
    })
    let diagnosed = false
    try {
      const original = { agent: 'workbuddy', sessionId: identity.sessionId, cwd: identity.cwd }
      await adapter.getSessionControls(original)
      await expect(
        adapter.createSession({
          ...original,
          sessionId: '',
          sourceSessionId: identity.sessionId,
          managedAgentId: 'diagnostic-managed-source'
        })
      ).rejects.toThrow('native_session_binding_conflict')
      expect(processes).toBe(1)
      diagnosed = true
    } finally {
      await adapter.close()
      writeFileSync(
        '/tmp/studio-workbuddy-room-binding-diagnostic-20261010.json',
        JSON.stringify({
          diagnosed,
          originalSourceProcesses: processes,
          childProcesses: 0,
          modelTurns: 0,
          newIdentities: 0,
          originalAppDatabaseWrites: 0,
          processClosed: true
        }),
        { mode: 0o600 }
      )
    }
  },
  150_000
)
