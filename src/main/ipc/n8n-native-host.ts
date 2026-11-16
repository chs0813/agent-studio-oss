import { app, dialog, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import type { GlobalSettings } from '../../shared/global-settings-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { getSecretStore } from '../../shared/secret-store'
import {
  readN8nNativeHostSettings,
  N8nNativeHostUpdateSchema
} from '../../shared/workflow-n8n-settings'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { writeCredentialFileAtomic } from '../integration-credential-file'
import type { StudioOrchestrationOwner } from '../startup/studio-orchestration-owner'

type NativeHostSettingsStore = {
  getSettings(): GlobalSettings
  updateSettings(updates: Partial<GlobalSettings>): GlobalSettings
  getManagedAgentInstances(): ManagedAgentInstance[]
}

export function registerN8nNativeHostHandlers(
  store: NativeHostSettingsStore,
  queue: NativeChatMessageQueue,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  orchestration?: Pick<
    StudioOrchestrationOwner,
    'collaborationKernel' | 'workflowDataPlane'
  > | null,
  processHost?: N8nNativeHost,
  processStartupError?: () => string | null
) {
  const host =
    processHost ??
    new N8nNativeHost({
      store,
      queue,
      adapters,
      getSecrets: getSecretStore,
      userDataPath: getCanonicalUserDataPath(),
      ...(orchestration
        ? {
            outputs: {
              repository: orchestration.collaborationKernel.repository,
              dataPlane: orchestration.workflowDataPlane
            }
          }
        : {})
    })
  let configuration = Promise.resolve()
  let startupError: string | null = null
  const configure = (input: unknown) => {
    const updates = N8nNativeHostUpdateSchema.parse(input)
    const operation = configuration.then(async () => {
      const current = readN8nNativeHostSettings(store.getSettings().n8nNativeHost)
      const settings = { ...updates, connectionId: current?.connectionId ?? randomUUID() }
      // Preserve the identity even if a configured port is temporarily occupied.
      store.updateSettings({ n8nNativeHost: settings })
      const resolved = await host.apply(settings)
      store.updateSettings({ n8nNativeHost: resolved })
      startupError = null
      return host.status()
    })
    configuration = operation.then(
      () => {},
      () => {}
    )
    return operation
  }
  ipcMain.handle('n8nNativeHost:getStatus', () => ({
    ...host.status(),
    settings: readN8nNativeHostSettings(store.getSettings().n8nNativeHost) ?? null,
    startupError:
      host.status().running || store.getSettings().n8nNativeHost?.enabled === false
        ? null
        : (processStartupError?.() ?? startupError)
  }))
  ipcMain.handle('n8nNativeHost:configure', (_event, input: unknown) => configure(input))
  ipcMain.handle('n8nNativeHost:stop', () =>
    configure({ enabled: false, port: store.getSettings().n8nNativeHost?.port ?? 0 })
  )
  ipcMain.handle('n8nNativeHost:exportCredential', async () => {
    const selected = await dialog.showSaveDialog({
      defaultPath: 'agent-studio-n8n-credential.json',
      filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (selected.canceled || !selected.filePath) {
      return { written: false }
    }
    await host.ensureCallbackReady()
    const credential = host.credentialForN8n()
    writeCredentialFileAtomic(selected.filePath, Buffer.from(JSON.stringify([credential])))
    return { written: true, path: selected.filePath }
  })
  app.once('will-quit', () => {
    void host.stop()
  })
  return host
}
