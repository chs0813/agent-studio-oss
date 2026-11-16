import { ipcMain } from 'electron'
import {
  N8nTemplatePreviewSchema,
  N8nTemplateSaveSchema
} from '../../shared/workflow-n8n-template-migration'
import type { N8nEngineConnection } from '../workflow-n8n/n8n-engine-connection'
import type { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { N8nTemplateMigration } from '../workflow-n8n/n8n-template-migration'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import type { N8nPublicationReader } from '../../shared/n8n-publication-status'

export function registerN8nTemplateMigrationHandlers(
  connection: Pick<N8nEngineConnection, 'status' | 'client' | 'verifiedNativeEngineIdentities'>,
  host:
    | (Pick<N8nNativeHost, 'status' | 'credentialForN8n'> &
        Partial<Pick<N8nNativeHost, 'ensureCallbackReady'>>)
    | undefined,
  configure: (action: () => unknown) => Promise<unknown>,
  publication?: (connectionId: string, workflowId: string) => ReturnType<N8nPublicationReader>
) {
  const owner = async (connectionId: string) => {
    if (connection.status().settings?.connectionId !== connectionId) {
      throw new Error('n8n_template_connection_changed')
    }
    const engineConnectionId = (await connection.verifiedNativeEngineIdentities())[0]
    await host?.ensureCallbackReady?.()
    const bridge = host?.status()
    if (!host || !bridge?.running || !bridge.bridgeUrl || !engineConnectionId) {
      throw new Error('n8n_template_bridge_unavailable')
    }
    const bridgeUrl = bridge.bridgeUrl
    const bridgeConnectionId = bridge.connectionId
    const credentialId = host.credentialForN8n().id
    const assertCurrent = () => {
      const current = host.status()
      if (
        connection.status().settings?.connectionId !== connectionId ||
        !current.running ||
        current.connectionId !== bridgeConnectionId ||
        current.bridgeUrl !== bridgeUrl ||
        host.credentialForN8n().id !== credentialId
      ) {
        throw new Error('n8n_template_connection_changed')
      }
    }
    assertCurrent()
    const client = connection.client()
    return new N8nTemplateMigration(
      {
        getWorkflow: async (id) => {
          const workflow = await client.getWorkflow(id)
          assertCurrent()
          return workflow
        },
        saveWorkflowDraft: (id, draft) => {
          assertCurrent()
          return client.saveWorkflowDraft(id, draft)
        },
        publishWorkflowVersion: async (id, versionId) => {
          assertCurrent()
          // Reuse the native-template creation owner's credential refresh, scoped to this bridge.
          await client.installNativeBridgeCredential(host.credentialForN8n())
          assertCurrent()
          const workflow = await client.publishWorkflowVersion(id, versionId)
          assertCurrent()
          return workflow
        }
      },
      { connectionId, engineConnectionId, bridgeUrl, credentialId },
      publication
        ? async (id) => {
            const status = await publication(connectionId, id)
            assertCurrent()
            return status
          }
        : undefined
    )
  }
  ipcMain.handle('n8nEngine:templateMigrations:preview', (event, input: unknown) =>
    configure(async () => {
      requireTrustedBrowserRenderer(event)
      const request = N8nTemplatePreviewSchema.parse(input)
      return (await owner(request.connectionId)).preview(request)
    })
  )
  ipcMain.handle('n8nEngine:templateMigrations:saveDraft', (event, input: unknown) =>
    configure(async () => {
      requireTrustedBrowserRenderer(event)
      const request = N8nTemplateSaveSchema.parse(input)
      return (await owner(request.connectionId)).saveDraft(request)
    })
  )
  ipcMain.handle('n8nEngine:templateMigrations:publishDraft', (event, input: unknown) =>
    configure(async () => {
      requireTrustedBrowserRenderer(event)
      const request = N8nTemplateSaveSchema.parse(input)
      return (await owner(request.connectionId)).publishDraft(request)
    })
  )
}
