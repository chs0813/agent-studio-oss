import { join } from 'node:path'

import type { NativeSessionAdapter } from '../../src/shared/native-session-adapter-types'
import type { RoomV2CreationContext } from '../../src/shared/room-v2-conversation-types'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../../src/main/collaboration-kernel/collaboration-wake-coordinator'
import { CodexAppServerAdapter } from '../../src/main/native-session/codex-app-server'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp'
import { HermesProfileRouterAdapter } from '../../src/main/native-session/hermes-profile-router'
import { RoomV2AgentActions } from '../../src/main/room-v2/room-v2-agent-actions'
import { RoomV2AgentToolBridge } from '../../src/main/room-v2/room-v2-agent-tool-bridge'
import { RoomV2NativeConversations } from '../../src/main/room-v2/room-v2-native-conversations'
import { RoomV2NativeDelivery } from '../../src/main/room-v2/room-v2-native-delivery'
import { RoomV2NativeRecovery } from '../../src/main/room-v2/room-v2-native-recovery'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'

export type NativeCanaryProvider = 'codex' | 'grok' | 'hermes'

export function openNativeCanaryRuntime(options: {
  provider: NativeCanaryProvider
  directory: string
  agentId: string
  context: RoomV2CreationContext
}) {
  const repository = new RoomV2Repository(join(options.directory, 'rooms.sqlite'))
  const kernel = new CollaborationKernelRepository(join(options.directory, 'kernel.sqlite'))
  const roomMcpRequests: string[] = []
  const acpServerRequests: string[] = []
  const adapter: NativeSessionAdapter =
    options.provider === 'codex'
      ? new CodexAppServerAdapter({ sandboxMode: 'read-only' })
      : options.provider === 'grok'
        ? new GrokAcpSessionAdapter({
            sandboxProfile: 'read-only',
            requestTimeoutMs: 120_000,
            onMcpRequest: (method, id) => roomMcpRequests.push(`${method}:${String(id)}`),
            onAcpServerRequest: (method) => acpServerRequests.push(method)
          })
        : new HermesProfileRouterAdapter()
  let delivery!: RoomV2NativeDelivery
  let actions!: RoomV2AgentActions
  const roomToolCalls: string[] = []
  const instrumentedToolSets = new Map<
    string,
    ReturnType<RoomV2AgentToolBridge['toolsForConversation']>
  >()
  const toolBridge = new RoomV2AgentToolBridge({
    repository,
    kernel,
    delivery: () => delivery,
    actions: () => actions
  })
  const conversations = new RoomV2NativeConversations(repository, {
    adapters: new Map([[options.provider, adapter]]),
    resolveContext: (agentId) => (agentId === options.agentId ? options.context : null),
    toolsForConversation: (roomId, agentId) => {
      const key = JSON.stringify([roomId, agentId])
      const existing = instrumentedToolSets.get(key)
      if (existing) {
        return existing
      }
      const tools = toolBridge.toolsForConversation(roomId, agentId)
      const instrumented = {
        ...tools,
        execute: async (request: Parameters<typeof tools.execute>[0]) => {
          roomToolCalls.push(request.tool)
          return tools.execute(request)
        }
      }
      instrumentedToolSets.set(key, instrumented)
      return instrumented
    }
  })
  delivery = new RoomV2NativeDelivery({
    repository,
    kernel,
    coordinator: new CollaborationWakeCoordinator(kernel),
    conversations,
    authorizeAgentEvent: (event) => actions.authority.event(event),
    onReplyCommitted: (event) => actions.acceptNativeReply(event),
    onConversationIdle: () => actions.onConversationIdle(),
    settleExitedBusyWake: new RoomV2NativeRecovery(repository, kernel, conversations)
      .settleExitedBusyWake
  })
  actions = new RoomV2AgentActions({
    repository,
    kernel,
    resolveCaller: (credential) => toolBridge.resolveCaller(credential),
    deliver: (event, authorizeEffect) => delivery.deliver(event, authorizeEffect)
  })
  return {
    repository,
    adapter,
    delivery,
    roomToolCalls,
    roomMcpRequests,
    acpServerRequests,
    close: async () => {
      toolBridge.close()
      actions.close()
      await delivery.close()
      await adapter.close()
      kernel.close()
      repository.close()
    }
  }
}

export type NativeCanaryRuntime = ReturnType<typeof openNativeCanaryRuntime>
