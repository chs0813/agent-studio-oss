import { probeClaudeQuotaRecovery } from '../native-session/claude-quota-recovery-probe'
import { app, BrowserWindow } from 'electron'
import { isDirectory } from './native-chat-working-folder'
import path from 'node:path'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { NativeChatMessageQueue } from './native-chat-message-queue'

const processQueues = new WeakMap<
  ReadonlyMap<string, NativeSessionAdapter>,
  Map<string, NativeChatMessageQueue>
>()

/** Desktop and headless n8n consumers share the original queue and restart reconciliation. */
export function existingNativeChatMessageQueue(
  adapters: ReadonlyMap<string, NativeSessionAdapter>
): NativeChatMessageQueue | undefined {
  return processQueues.get(adapters)?.get(getCanonicalUserDataPath())
}

export function acquireNativeChatMessageQueue(
  adapters: ReadonlyMap<string, NativeSessionAdapter>
): NativeChatMessageQueue {
  const userDataPath = getCanonicalUserDataPath()
  const queues = processQueues.get(adapters) ?? new Map<string, NativeChatMessageQueue>()
  const existing = queues.get(userDataPath)
  if (existing) {
    return existing
  }
  const queue = createNativeChatMessageQueue(adapters)
  queues.set(userDataPath, queue)
  processQueues.set(adapters, queues)
  app.once('will-quit', () => {
    queues.delete(userDataPath)
    if (queues.size === 0) {
      processQueues.delete(adapters)
    }
  })
  return queue
}

export function createNativeChatMessageQueue(
  adapters: ReadonlyMap<string, NativeSessionAdapter>
): NativeChatMessageQueue {
  const queue = new NativeChatMessageQueue({
    databasePath: path.join(getCanonicalUserDataPath(), 'native-chat-message-queue.sqlite'),
    adapters,
    probeQuotaRecovery: probeClaudeQuotaRecovery,
    workingFolderExists: isDirectory
  })
  const unsubscribe = queue.subscribeAll((snapshot) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) {
        window.webContents.send('nativeChat:queueChanged', snapshot)
      }
    }
  })
  app.once('will-quit', () => {
    unsubscribe()
    queue.close()
  })
  return queue
}
