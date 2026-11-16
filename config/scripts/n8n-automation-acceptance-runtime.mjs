import { ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AutomationService } from '../../src/main/automations/service.ts'
import { N8nWorkflowAutomationRuntime } from '../../src/main/automations/n8n-workflow-automation-runtime.ts'
import { acquireN8nProcessRuntime } from '../../src/main/startup/n8n-process-runtime.ts'
import { nativeSessionBindingForManagedAgent } from '../../src/main/task-bus/task-bus-native-session-binding.ts'
import { createNativeChatSession } from '../../src/main/ipc/native-chat-create-session.ts'
import { nativeSessionAdapters } from '../../src/main/ipc/native-chat-session-adapters.ts'

/** Owned source-component proof: the production service dispatches actual original n8n/native work. */
export async function prepareAutomationAcceptanceRuntime(
  store,
  orchestration,
  directory,
  windowSource
) {
  const original = store
    .getManagedAgentInstances()
    .find((agent) => agent.id === 'installed-codex-ui-seed')
  if (!original || original.system !== 'codex' || !original.workspacePath) {
    throw new Error('Stable original Agent workspace required')
  }
  if (!nativeSessionBindingForManagedAgent(original)) {
    // The isolated source host owns this conversation slot; the original identity/config stay intact.
    store.updateManagedAgentInstance(original.id, {
      tabId: `n8n-automation-source-${randomUUID()}`
    })
    try {
      const created = await createNativeChatSession(
        {
          agent: original.system,
          managedAgentId: original.id,
          cwd: original.workspacePath
        },
        nativeSessionAdapters,
        store
      )
      if (!created.ok) {
        throw new Error(created.error)
      }
    } catch (error) {
      await nativeSessionAdapters.get(original.system)?.close()
      throw error
    }
  }
  let deliveries = 0
  let publicationRace = null
  const owner = acquireN8nProcessRuntime(store, orchestration, async (input, init) => {
    if (publicationRace && String(input).includes('/webhook/studio-automation-')) {
      const race = publicationRace
      publicationRace = null
      const base = new URL(String(input)).origin
      const headers = { 'X-N8N-API-KEY': race.apiKey, 'content-type': 'application/json' }
      const read = await fetch(`${base}/api/v1/workflows/${race.workflowId}`, { headers })
      if (!read.ok) {
        throw new Error('Original publication race read failed')
      }
      const original = await read.json()
      const submit = original.nodes.find((node) => node.name === 'Submit native task')
      submit.parameters.jsonBody = submit.parameters.jsonBody.replace(
        'STUDIO_N8N_AUTOMATION_VERIFIED',
        'STUDIO_REPUBLISHED_SHOULD_BE_REJECTED'
      )
      const updated = await fetch(`${base}/api/v1/workflows/${race.workflowId}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          name: original.name,
          nodes: original.nodes,
          connections: original.connections,
          settings: original.settings
        })
      })
      if (!updated.ok) {
        throw new Error('Original publication race edit failed')
      }
      const current = await updated.json()
      writeFileSync(
        join(directory, 'publication-race.json'),
        JSON.stringify({
          oldVersion: original.activeVersionId,
          newVersion: current.activeVersionId
        })
      )
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    const response = await fetch(input, init)
    if (String(input).includes('/webhook/studio-automation-')) {
      deliveries++
      // Controlled response loss AFTER original acceptance. No provider or execution is mocked.
      if (deliveries === 1 && response.ok) {
        throw new Error('Owned acceptance drops acknowledgement')
      }
    }
    return response
  })
  const { connection, host } = owner
  let runtime = owner.automations
  let service = new AutomationService(store, { tickMs: 250, n8nWorkflowDispatcher: runtime })
  const repoId = `n8n-automation-acceptance-${randomUUID()}`
  const binding = nativeSessionBindingForManagedAgent(store.getManagedAgentInstances()[0])
  if (!binding?.cwd) {
    throw new Error('Stable original Agent workspace required')
  }
  store.addRepo({
    id: repoId,
    path: binding.cwd,
    displayName: 'Owned n8n automation acceptance',
    addedAt: Date.now(),
    badgeColor: '#738ba0'
  })
  ipcMain.handle('n8nAcceptance:createAutomation', async (_event, workflowId) => {
    const settings = connection.status().settings
    if (!settings) {
      throw new Error('Original connection required')
    }
    const ref = await runtime.reference(settings.connectionId, workflowId)
    return store.createAutomation({
      name: 'Original n8n automation acceptance',
      prompt: 'Never run this terminal fallback',
      workflowRef: ref,
      agentId: 'codex',
      projectId: repoId,
      workspaceMode: 'existing',
      workspaceId: `${repoId}:${binding.cwd}`,
      timezone: 'UTC',
      rrule: 'FREQ=DAILY;BYHOUR=3;BYMINUTE=0',
      dtstart: Date.now() + 86_400_000
    })
  })
  ipcMain.handle('n8nAcceptance:runAutomation', async (_event, id) => {
    writeFileSync(
      join(directory, 'automation-proof-phase.json'),
      JSON.stringify({ phase: 'dispatch', at: Date.now() })
    )
    service.setWebContents(windowSource().webContents)
    // Dispatch is tested while a renderer is ready; its legacy Workflow handler must not be used.
    service.setRendererReady()
    return service.runNow(id)
  })
  ipcMain.handle('n8nAcceptance:restartAutomationTrigger', () => {
    writeFileSync(
      join(directory, 'automation-proof-phase.json'),
      JSON.stringify({ phase: 'restart_trigger', at: Date.now(), deliveries })
    )
    service.stop()
    runtime = new N8nWorkflowAutomationRuntime({ connection, host })
    service = new AutomationService(store, { tickMs: 250, n8nWorkflowDispatcher: runtime })
    service.start()
    return { deliveryCount: deliveries, rendererAttached: false }
  })
  ipcMain.handle('n8nAcceptance:listAutomationRuns', (_event, id) => store.listAutomationRuns(id))
  ipcMain.handle('n8nAcceptance:armPublicationRace', (_event, input) => {
    publicationRace = input
    return { armed: true }
  })
  return {
    host,
    startupError: () => owner.startupError,
    connection,
    runtime,
    stop: () => service.stop(),
    observation: () => ({ deliveryCount: deliveries })
  }
}
