import { safeStorage, webContents } from 'electron'
import { join } from 'node:path'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { admitNativeChatSend } from '../native-chat/native-chat-send-admission'
import { ensureStudioAgentSession } from '../native-session/studio-agent-session-activation'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { FeishuSupportConfigStore } from './feishu-support-config-store'
import { createFeishuLarkChannel } from './feishu-support-lark-channel'
import { FeishuSupportService } from './feishu-support-service'
import { FeishuSupportState } from './feishu-support-state'
import { feishuSupport, setFeishuSupport } from './feishu-support-registry'

export function startFeishuSupport(deps: {
  userDataPath: string
  store: ManagedAgentSource
  adapters: ReadonlyMap<string, NativeSessionAdapter>
  queue: NativeChatMessageQueue
}): () => void {
  const { store, adapters, queue } = deps
  const directory = join(deps.userDataPath, 'feishu-support')
  const started = new FeishuSupportService({
    config: new FeishuSupportConfigStore(directory, {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plaintext) => safeStorage.encryptString(plaintext),
      decrypt: (ciphertext) => safeStorage.decryptString(ciphertext)
    }),
    state: new FeishuSupportState(join(directory, 'state.json')),
    agents: () => store.getManagedAgentInstances(),
    createChannel: createFeishuLarkChannel,
    attachmentsDirectory: join(directory, 'attachments'),
    deliver: async (agentId, text, key) => {
      if (queue.findManagedRequest(agentId, key)) {
        return
      }
      const binding = await ensureStudioAgentSession(agentId, store, adapters)
      const admitted = await admitNativeChatSend(
        { binding, text, clientRequestId: key },
        {
          adapters,
          store,
          frozenTaskBinding: true,
          enqueue: (input) => queue.enqueueManagedRequest({ ...input, preserveText: true })
        }
      )
      if (!admitted.ok) {
        throw new Error(admitted.error)
      }
    },
    queue: {
      find: (agentId, key) => queue.findManagedRequest(agentId, key),
      final: async (item) => (await queue.readFinal(item)).reply,
      subscribe: (listener) => queue.subscribeAll(listener)
    },
    onChanged: (status) => {
      for (const contents of webContents.getAllWebContents()) {
        contents.send('feishuSupport:changed', status)
      }
    }
  })
  setFeishuSupport(started)
  started.start()
  return () => {
    if (feishuSupport() === started) {
      setFeishuSupport(null)
    }
    void started.close()
  }
}
