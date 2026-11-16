import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { SecretStore } from '../../shared/secret-store'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionEvent,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { N8nNativeHost } from './n8n-native-host'
import { n8nAgentTaskRequestKey } from './n8n-native-agent-task'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import type { NativeChatMessage } from '../../shared/native-chat-types'

export const cleanups: (() => void | Promise<void>)[] = []
export const connectionId = '00000000-0000-4000-8000-000000000001'
export const request = {
  executionId: 'e',
  nodeId: 'n',
  requestId: 'r',
  managedAgentId: 'stable-agent',
  text: 'Task'
}
export const identity = {
  executionId: 'e',
  nodeId: 'n',
  requestId: 'r',
  managedAgentId: 'stable-agent'
}

export function fixture(
  directory = mkdtempSync(join(tmpdir(), 'studio-n8n-host-')),
  withOutputs = false
) {
  const key = randomBytes(32)
  const secrets: SecretStore = {
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (plain) => {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), data])
    },
    decryptString: (sealed) => {
      const cipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12))
      cipher.setAuthTag(sealed.subarray(12, 28))
      return Buffer.concat([cipher.update(sealed.subarray(28)), cipher.final()]).toString('utf8')
    }
  }
  let agent: ManagedAgentInstance = {
    id: request.managedAgentId,
    system: 'grok',
    displayName: 'Stable test',
    workspaceId: 'global-floating-terminal',
    workspacePath: directory,
    createdAt: '2026-10-06T00:00:00Z',
    lastOpenedAt: null,
    tabId: 'tab',
    providerSession: { key: 'conversation_id', id: 'original-session' }
  }
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const history = vi.fn(
    async (_binding: NativeSessionBinding, _limit: number): Promise<NativeChatMessage[]> => []
  )
  const send = vi.fn(async () => ({ turnId: 'turn' }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
    send,
    abort: async () => {},
    readHistory: history,
    onEvent: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close: async () => {}
  }
  const adapters = new Map([
    ['grok', adapter],
    ['codex', adapter]
  ])
  const queue = new NativeChatMessageQueue({
    databasePath: join(directory, 'queue.sqlite'),
    adapters
  })
  cleanups.push(() => queue.close())
  const store = { getManagedAgentInstances: () => [agent] }
  const repository = withOutputs
    ? new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    : null
  if (repository) {
    cleanups.push(() => repository.close())
  }
  const outputs = repository
    ? { repository, dataPlane: new WorkflowDataPlane({ repository, agents: store }) }
    : undefined
  const host = new N8nNativeHost({
    queue,
    adapters,
    store,
    getSecrets: () => secrets,
    userDataPath: directory,
    outputs
  })
  cleanups.push(() => host.stop())
  return {
    directory,
    secrets,
    host,
    queue,
    send,
    adapters,
    store,
    history,
    outputs,
    emit: (event: NativeSessionEvent) => {
      for (const listener of listeners) {
        listener(event)
      }
    },
    emitCompleted: () => {
      const binding = queue.findManagedRequest(
        identity.managedAgentId,
        n8nAgentTaskRequestKey(identity, connectionId)
      )?.binding
      if (!binding) {
        throw new Error('missing binding')
      }
      for (const listener of listeners) {
        listener({
          binding,
          lifecycle: { state: 'completed', turnId: 'turn', timestamp: Date.now() }
        })
      }
    },
    updateAgent: (updates: Partial<ManagedAgentInstance>) => {
      agent = { ...agent, ...updates }
    }
  }
}

export async function call(host: N8nNativeHost, path: string, body: unknown) {
  const url = host.status().bridgeUrl
  if (!url) {
    throw new Error('test host not running')
  }
  const response = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      authorization: host.credentialForN8n().data.value,
      'content-type': 'application/json',
      connection: 'close'
    },
    body: JSON.stringify(body)
  })
  // Materialize fixture replies even when a negative assertion only reads status.
  // This releases the undici network body on every HTTP status path.
  const bytes = await response.arrayBuffer()
  return new Response(bytes.byteLength ? bytes : null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  })
}
