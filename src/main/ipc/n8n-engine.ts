import { ipcMain } from 'electron'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import {
  N8nEngineConnection,
  type N8nEngineSettingsStore
} from '../workflow-n8n/n8n-engine-connection'
import type { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { N8nExecutionControlOwner } from '../workflow-n8n/n8n-execution-controls'
import { N8nScopedExecutionOwner } from '../workflow-n8n/n8n-scoped-execution-owner'
import { requireTrustedBrowserRenderer } from './browser-renderer-trust'
import { z } from 'zod'
import {
  N8nBusinessApprovalRefSchema,
  N8nBusinessApprovalNotesSchema,
  N8nBusinessDecisionSchema
} from '../../shared/workflow-n8n-execution-controls'
import {
  N8nStudioImportPreviewSchema,
  N8nStudioImportCreateSchema
} from '../../shared/workflow-n8n-studio-import'
import { N8nStudioWorkflowImporter } from '../workflow-n8n/n8n-studio-workflow-importer'
import { N8nWorkflowLaunchOwner } from '../workflow-n8n/n8n-workflow-launch-owner'
import type { N8nWorkflowAutomationRuntime } from '../automations/n8n-workflow-automation-runtime'
import { registerN8nTemplateMigrationHandlers } from './n8n-template-migration'

export function registerN8nEngineHandlers(
  store: N8nEngineSettingsStore,
  nativeHost?: N8nNativeHost,
  processConnection?: N8nEngineConnection,
  automations?: N8nWorkflowAutomationRuntime
): void {
  const connection = processConnection ?? new N8nEngineConnection(store, getCanonicalUserDataPath())
  const launcher = () => {
    if (!nativeHost) {
      throw new Error('n8n_workflow_host_unavailable')
    }
    return new N8nWorkflowLaunchOwner(nativeHost.workflowLaunchJournal(), nativeHost, connection)
  }
  nativeHost?.setWorkflowOriginVerifier((request) => launcher().prepare(request))
  ipcMain.handle('n8nEngine:getAutomationWorkflowRef', (_event, input: unknown) =>
    configure(async () => {
      const request = z
        .object({ connectionId: z.string().uuid(), workflowId: z.string().min(1).max(200) })
        .strict()
        .parse(input)
      if (!automations) {
        throw new Error('n8n_automation_runtime_unavailable')
      }
      return automations.reference(request.connectionId, request.workflowId)
    })
  )
  let configuration = Promise.resolve<unknown>(undefined)
  const configure = (action: () => unknown) => {
    const result = configuration.then(action)
    configuration = result.catch(() => {})
    return result
  }
  registerN8nTemplateMigrationHandlers(
    connection,
    nativeHost,
    configure,
    automations
      ? (connectionId, workflowId) => automations.publicationStatus(connectionId, workflowId)
      : undefined
  )
  ipcMain.handle('n8nEngine:getStatus', () => connection.status())
  ipcMain.handle('n8nEngine:runs:start', (event, input: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return launcher().start(input)
    })
  )
  ipcMain.handle('n8nEngine:runs:get', (event, input: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return launcher().get(input)
    })
  )
  ipcMain.handle('n8nEngine:connect', (_event, input: unknown) =>
    configure(() => connection.connect(input))
  )
  ipcMain.handle('n8nEngine:disconnect', () => configure(() => connection.disconnect()))
  ipcMain.handle('n8nEngine:listWorkflows', (_event, input) =>
    connection.client().listWorkflows(input)
  )
  ipcMain.handle('n8nEngine:createWorkflow', (_event, input) =>
    connection.client().createWorkflow(input)
  )
  const host = () => {
    if (!nativeHost) {
      throw new Error('n8n_agent_workflow_host_unavailable')
    }
    return nativeHost
  }
  const studioImporter = async (connectionId: string) => {
    const settings = connection.status().settings
    if (!settings || settings.connectionId !== connectionId) {
      throw new Error('n8n_studio_import_connection_changed')
    }
    const engineConnectionId = (await connection.verifiedNativeEngineIdentities())[0]
    if (!engineConnectionId || connection.status().settings?.connectionId !== connectionId) {
      throw new Error('n8n_studio_import_connection_changed')
    }
    return new N8nStudioWorkflowImporter(host(), connection.client(), {
      connectionId,
      engineConnectionId
    })
  }
  ipcMain.handle('n8nEngine:studioImports:preview', (_event, input: unknown) =>
    configure(async () => {
      const request = N8nStudioImportPreviewSchema.parse(input)
      return (await studioImporter(request.connectionId)).preview(request)
    })
  )
  ipcMain.handle('n8nEngine:studioImports:create', (event, input: unknown) =>
    configure(async () => {
      requireTrustedBrowserRenderer(event)
      const request = N8nStudioImportCreateSchema.parse(input)
      return (await studioImporter(request.connectionId)).create(request)
    })
  )
  ipcMain.handle('n8nEngine:getWorkflow', (_event, id) => connection.client().getWorkflow(id))
  ipcMain.handle('n8nEngine:listExecutions', (_event, input) =>
    connection.client().listExecutions(input)
  )
  ipcMain.handle('n8nEngine:getExecution', (_event, id) => connection.client().getExecution(id))
  const controls = () =>
    new N8nExecutionControlOwner(
      connection.client(),
      nativeHost,
      () => connection.verifiedNativeEngineIdentities(),
      nativeHost?.workflowLaunchJournal()
    )
  const scoped = () => {
    const settings = connection.status().settings
    if (!settings) {
      throw new Error('n8n_engine_unconfigured')
    }
    return new N8nScopedExecutionOwner(controls(), settings.connectionId)
  }
  ipcMain.handle('n8nEngine:executions:getControls', (_event, input: unknown) =>
    configure(() => scoped().read(input))
  )
  ipcMain.handle('n8nEngine:executions:getOutputs', (event, input: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return scoped().outputs(input)
    })
  )
  ipcMain.handle('n8nEngine:executions:decide', (event, input: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return scoped().decide(input)
    })
  )
  ipcMain.handle('n8nEngine:executions:cancel', (event, input: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return scoped().cancel(input)
    })
  )
  ipcMain.handle('n8nEngine:executions:retry', (event, input: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return scoped().retry(input)
    })
  )
  ipcMain.handle('n8nEngine:getExecutionControls', (_event, id) => controls().read(id))
  ipcMain.handle(
    'n8nEngine:decideExecution',
    (event, id, decision: unknown, approvalRef: unknown, notes: unknown) =>
      configure(() => {
        requireTrustedBrowserRenderer(event)
        return controls().decide(
          id,
          N8nBusinessDecisionSchema.parse(decision),
          N8nBusinessApprovalRefSchema.optional().parse(approvalRef),
          N8nBusinessApprovalNotesSchema.optional().parse(notes)
        )
      })
  )
  ipcMain.handle('n8nEngine:cancelExecution', (event, id) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return controls().cancel(id)
    })
  )
  ipcMain.handle('n8nEngine:stopExecution', (event, id) =>
    configure(async () => {
      requireTrustedBrowserRenderer(event)
      return (await controls().cancel(id)).execution
    })
  )
  ipcMain.handle('n8nEngine:retryExecution', (event, id, loadWorkflow: unknown) =>
    configure(() => {
      requireTrustedBrowserRenderer(event)
      return controls().retry(id, z.boolean().parse(loadWorkflow))
    })
  )
}
