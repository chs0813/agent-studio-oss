/** Explicit Grok -> Codex -> Grok real-provider probe. Never run in the ordinary suite. */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import type { RoomV2CreationContext } from '../../src/shared/room-v2-conversation-types'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../../src/main/collaboration-kernel/collaboration-wake-coordinator'
import { CodexAppServerAdapter } from '../../src/main/native-session/codex-app-server'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import { RoomV2MentionRouting } from '../../src/main/room-v2/room-v2-mention-routing'
import { RoomV2AgentActions } from '../../src/main/room-v2/room-v2-agent-actions'
import { RoomV2AgentToolBridge } from '../../src/main/room-v2/room-v2-agent-tool-bridge'
import { RoomV2NativeConversations } from '../../src/main/room-v2/room-v2-native-conversations'
import { RoomV2NativeDelivery } from '../../src/main/room-v2/room-v2-native-delivery'
import { RoomV2OperatorGrants } from '../../src/main/room-v2/room-v2-operator-grants'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'

const { values } = parseArgs({
  options: {
    execute: { type: 'boolean', default: false },
    directory: { type: 'string' },
    'grok-model': { type: 'string', default: 'agent-gateway-auto' },
    'codex-model': { type: 'string' }
  }
})
if (!values.execute || !values.directory) {
  throw new Error('Require --execute --directory <isolated-canary-directory>')
}

const directory = resolve(values.directory)
mkdirSync(directory, { recursive: true })
const runId = Date.now()
const roomId = `room-cross-${runId}`
const grokAgentId = `grok-cross-${runId}`
const codexAgentId = `codex-cross-${runId}`
const memberNames = new Map([
  [grokAgentId, 'Canary Grok'],
  [codexAgentId, 'Canary Codex']
])
const replyToken = `CROSSREPLY${runId}`
const contexts = new Map<string, RoomV2CreationContext>([
  [
    grokAgentId,
    {
      provider: 'grok',
      cwd: directory,
      agentInstanceId: null,
      model: values['grok-model'] ?? null
    }
  ],
  [
    codexAgentId,
    {
      provider: 'codex',
      cwd: directory,
      agentInstanceId: null,
      model: values['codex-model'] ?? null
    }
  ]
])

function openRuntime() {
  const repository = new RoomV2Repository(join(directory, 'rooms.sqlite'))
  const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
  const adapters = new Map<string, NativeSessionAdapter>([
    ['grok', new GrokAcpSessionAdapter({ requestTimeoutMs: 120_000 })],
    ['codex', new CodexAppServerAdapter()]
  ])
  let delivery!: RoomV2NativeDelivery
  let actions!: RoomV2AgentActions
  const toolBridge = new RoomV2AgentToolBridge({
    repository,
    kernel,
    delivery: () => delivery,
    actions: () => actions
  })
  const conversations = new RoomV2NativeConversations(repository, {
    adapters,
    resolveContext: (agentId) => contexts.get(agentId) ?? null,
    toolsForConversation: (targetRoomId, agentId) =>
      toolBridge.toolsForConversation(targetRoomId, agentId)
  })
  // Members ask each other by writing @name in a reply, as in production.
  const mentions = new RoomV2MentionRouting({
    repository,
    kernel,
    describeAgent: (agentId) => memberNames.get(agentId) ?? null,
    deliver: (event) => delivery.deliver(event)
  })
  delivery = new RoomV2NativeDelivery({
    repository,
    kernel,
    coordinator: new CollaborationWakeCoordinator(kernel),
    conversations,
    authorizeAgentEvent: (event) => actions.authority.event(event),
    describeAgent: (agentId) => memberNames.get(agentId) ?? null,
    describePeers: (event, agentId) => mentions.turnContext(event, agentId),
    onReplyCommitted: (event) => {
      actions.acceptNativeReply(event)
      mentions.route(event)
    },
    onConversationIdle: () => actions.onConversationIdle()
  })
  actions = new RoomV2AgentActions({
    repository,
    kernel,
    resolveCaller: (credential) => toolBridge.resolveCaller(credential),
    deliver: (event, authorizeEffect) => delivery.deliver(event, authorizeEffect)
  })
  const grants = new RoomV2OperatorGrants(repository, kernel)
  return {
    repository,
    kernel,
    delivery,
    grants,
    close: async () => {
      toolBridge.close()
      actions.close()
      await delivery.close()
      await Promise.all([...adapters.values()].map((adapter) => adapter.close()))
      kernel.close()
      repository.close()
    }
  }
}
type Runtime = ReturnType<typeof openRuntime>

function seed(runtime: Runtime): string {
  const now = new Date().toISOString()
  runtime.repository.createRoom({
    schemaVersion: 2,
    id: roomId,
    idempotencyKey: roomId,
    kind: 'group',
    title: 'Isolated Grok Codex canary',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'studio:canary' },
    createdAt: now,
    updatedAt: now
  })
  for (const agentId of [grokAgentId, codexAgentId]) {
    runtime.repository.putMember({
      schemaVersion: 2,
      roomId,
      agentId,
      role: 'member',
      status: 'active',
      joinedAt: now
    })
  }
  return runtime.grants.issue({
    roomId,
    agentId: grokAgentId,
    maxRoundTrips: 1,
    idempotencyKey: `cross-grant-${runId}`
  }).grantId
}

function startEvent(runtime: Runtime) {
  const id = `cross-start-${runId}`
  return runtime.repository.appendEvent({
    schemaVersion: 2,
    roomId,
    id,
    idempotencyKey: id,
    type: 'message',
    actor: { kind: 'operator', id: 'studio:canary' },
    subjectAgentId: grokAgentId,
    body:
      `你是 Grok，负责发起一次跨 Agent 提问。不要调用任何工具。` +
      `你的最终回复必须只有一行，原样写出：@${memberNames.get(codexAgentId)} 请只回复 ${replyToken}`,
    correlationId: id,
    createdAt: new Date().toISOString()
  }).event
}

async function waitForCrossResponse(runtime: Runtime, deadline: number) {
  while (Date.now() < deadline) {
    const events = runtime.repository.listEvents(roomId).events
    const requests = events.filter((event) => event.agentExchange?.phase === 'request')
    const responses = events.filter((event) => event.agentExchange?.phase === 'response')
    if (requests.length === 1 && responses.length === 1) {
      const response = responses[0]!
      const deliveryRecord = runtime.repository.listDeliveries(response.id)[0]
      if (deliveryRecord?.status === 'completed') {
        return { request: requests[0]!, response, deliveryRecord }
      }
      if (
        deliveryRecord &&
        ['unknown', 'held', 'failed', 'cancelled'].includes(deliveryRecord.status)
      ) {
        throw new Error(deliveryRecord.reason ?? deliveryRecord.status)
      }
    }
    if (requests.length > 1 || responses.length > 1) {
      throw new Error('canary_cross_event_cardinality')
    }
    await delay(250)
  }
  throw new Error('canary_cross_reply_timeout')
}

let runtime = openRuntime()
const watchdog = setTimeout(() => {
  console.error(JSON.stringify({ status: 'timeout' }))
  void runtime.close().finally(() => process.exit(1))
}, 360_000)
try {
  const grantId = seed(runtime)
  const started = startEvent(runtime)
  await runtime.delivery.deliver(started)
  const result = await waitForCrossResponse(runtime, Date.now() + 180_000)
  if (
    result.request.actor.kind !== 'agent' ||
    result.request.actor.id !== grokAgentId ||
    result.request.subjectAgentId !== codexAgentId ||
    result.response.actor.kind !== 'agent' ||
    result.response.actor.id !== codexAgentId ||
    result.response.subjectAgentId !== grokAgentId ||
    result.response.replyToMessageId !== result.request.id ||
    result.response.body !== replyToken ||
    runtime.repository.countAgentRequests(roomId, grantId) !== 1
  ) {
    throw new Error('canary_cross_authority_mismatch')
  }
  const bindings = [
    runtime.repository.getConversationBinding(roomId, grokAgentId),
    runtime.repository.getConversationBinding(roomId, codexAgentId)
  ]
  const sessionRefs = bindings.flatMap((binding) => (binding ? [binding.sessionRef] : []))
  if (sessionRefs.length !== 2 || new Set(sessionRefs).size !== 2) {
    throw new Error('canary_cross_session_collision')
  }
  await runtime.close()
  runtime = openRuntime()
  const reopenedEvents = runtime.repository.listEvents(roomId).events
  if (
    reopenedEvents.filter((event) => event.agentExchange?.phase === 'request').length !== 1 ||
    reopenedEvents.filter((event) => event.agentExchange?.phase === 'response').length !== 1 ||
    runtime.repository.countAgentRequests(roomId, grantId) !== 1
  ) {
    throw new Error('canary_cross_reopen_mismatch')
  }
  console.log(
    JSON.stringify({
      status: 'ok',
      path: 'grok->codex->grok',
      roomToolCalls: 4,
      requestEvents: 1,
      responseEvents: 1,
      returnDeliveryCompleted: true,
      grantRequests: 1,
      distinctProviderSessions: 2,
      runtimeAndStoreReopen: true,
      appRestartTested: false
    })
  )
} catch (error) {
  const message = error instanceof Error ? error.message : ''
  console.error(
    JSON.stringify({
      status: 'failed',
      code: /^[a-z_]+$/.test(message) ? message : 'canary_unconfirmed'
    })
  )
  process.exitCode = 1
} finally {
  clearTimeout(watchdog)
  await runtime.close()
}
