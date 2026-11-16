/** Acceptance host: original Store/adapters/queue/IPC, an isolated existing Agent profile. */
import { app, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setAppEnvironment } from '../../src/shared/app-environment.ts'
import { setSecretStore } from '../../src/shared/secret-store.ts'
import { ElectronAppEnvironment } from '../../src/main/host/electron-app-environment.ts'
import { ElectronSecretStore } from '../../src/main/host/electron-secret-store.ts'
import { Store } from '../../src/main/persistence/loading-store/store.ts'
import {
  nativeSessionAdapters,
  bindOpenClawCreatedSessionStore
} from '../../src/main/ipc/native-chat-session-adapters.ts'
import { managedCodexSessionLifecycle } from '../../src/main/native-session/managed-codex-session-lifecycle.ts'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue.ts'
import { CollaborationKernelRuntime } from '../../src/main/collaboration-kernel/collaboration-kernel-runtime.ts'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane.ts'
import { registerN8nNativeHostHandlers } from '../../src/main/ipc/n8n-native-host.ts'
import { registerN8nEngineHandlers } from '../../src/main/ipc/n8n-engine.ts'
import { nativeSessionBindingForManagedAgent } from '../../src/main/task-bus/task-bus-native-session-binding.ts'
import { writeCredentialFileAtomic } from '../../src/main/integration-credential-file.ts'

const directory = process.env.ORCA_N8N_REGISTERED_HOST_DIR
const preload = process.env.ORCA_N8N_REGISTERED_HOST_PRELOAD
if (!directory || !preload || process.env.ORCA_BACKGROUND_LAUNCH !== '1') {
  throw new Error('Require isolated source host and background launch')
}
app.setPath('userData', join(directory, 'user-data'))
app.commandLine.appendSwitch('remote-debugging-port', '0')
app.dock?.hide()
setAppEnvironment(new ElectronAppEnvironment())
void app
  .whenReady()
  .then(async () => {
    setSecretStore(new ElectronSecretStore())
    const store = new Store({ dataFile: join(directory, 'user-data', 'orca-data.json') })
    bindOpenClawCreatedSessionStore(store)
    managedCodexSessionLifecycle.bindStore(store)
    const kernel = new CollaborationKernelRuntime(join(directory, 'user-data'))
    const dataPlane = new WorkflowDataPlane({ repository: kernel.repository, agents: store })
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'user-data', 'native-chat.sqlite'),
      adapters: nativeSessionAdapters
    })
    const host = registerN8nNativeHostHandlers(store, queue, nativeSessionAdapters, {
      collaborationKernel: kernel,
      workflowDataPlane: dataPlane
    })
    registerN8nEngineHandlers(store, host)
    const turns = new Set()
    const codex = nativeSessionAdapters.get('codex')
    const observe = (snapshot) => {
      const items = snapshot.items.map((item) => ({
        id: item.id,
        status: item.status,
        turnId: item.turnId,
        sessionId: item.binding.sessionId
      }))
      const sessionId = items[0]?.sessionId
      const facts = sessionId ? codex?.getRuntimeFacts?.(sessionId) : null
      writeFileSync(
        join(directory, 'native-observation.json'),
        JSON.stringify({
          items,
          providerTurnIds: [...turns],
          model: facts?.model ?? null,
          modelProvider: facts?.modelProvider ?? null,
          sandbox: facts?.sandbox ?? null
        }),
        { mode: 0o600 }
      )
    }
    codex?.onEvent((event) => {
      if (event.lifecycle?.turnId) {
        turns.add(event.lifecycle.turnId)
      }
    })
    const witnessTimer = setInterval(() => {
      const agent = store.getManagedAgentInstances()[0]
      const binding = agent ? nativeSessionBindingForManagedAgent(agent) : null
      if (binding) {
        observe(queue.list({ hostKey: 'local', binding }))
      }
    }, 100)
    const window = new BrowserWindow({
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false }
    })
    await window.loadURL('data:text/html,<html><body>Native n8n source acceptance</body></html>')
    writeFileSync(
      join(directory, 'ready.json'),
      JSON.stringify({ hidden: !window.isVisible(), focused: window.isFocused() })
    )
    // Test-owned private import file: product IPC never returns the bridge token to its renderer.
    const timer = setInterval(() => {
      if (!host.status().running) {
        return
      }
      writeCredentialFileAtomic(
        join(directory, 'n8n-credential.json'),
        Buffer.from(JSON.stringify([host.credentialForN8n()]))
      )
      clearInterval(timer)
    }, 100)
    let closing = false
    app.on('before-quit', (event) => {
      if (closing) {
        return
      }
      event.preventDefault()
      closing = true
      clearInterval(timer)
      clearInterval(witnessTimer)
      void host.stop().then(async () => {
        queue.close()
        for (const adapter of nativeSessionAdapters.values()) {
          await adapter.close()
        }
        store.flushOrThrow()
        managedCodexSessionLifecycle.bindStore(null)
        bindOpenClawCreatedSessionStore(null)
        kernel.close()
        app.quit()
      })
    })
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
