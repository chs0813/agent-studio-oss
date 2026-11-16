import { app } from 'electron'
import { getSecretStore } from '../../shared/secret-store'
import { readN8nNativeHostSettings } from '../../shared/workflow-n8n-settings'
import type { Store } from '../persistence'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { N8nEngineConnection } from '../workflow-n8n/n8n-engine-connection'
import { verifyN8nAutomationOrigin } from '../workflow-n8n/n8n-automation-origin'
import { N8nWorkflowAutomationRuntime } from '../automations/n8n-workflow-automation-runtime'
import { acquireNativeChatMessageQueue } from '../native-chat/native-chat-message-queue-runtime'
import { nativeSessionAdapters } from '../ipc/native-chat-session-adapters'
import type { StudioOrchestrationOwner } from './studio-orchestration-owner'
import { readN8nEditorPublication } from './n8n-editor-publication'
import { isFinalAutomationRunStatus } from '../../shared/automations-types'
import { resolveStudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { N8nWorkflowLaunchOwner } from '../workflow-n8n/n8n-workflow-launch-owner'
import { recoverN8nCallbackHost } from './n8n-callback-recovery'

export type N8nProcessRuntime = {
  host: N8nNativeHost
  connection: N8nEngineConnection
  automations: N8nWorkflowAutomationRuntime
  ready: Promise<void>
  startupError: string | null
}
const owners = new WeakMap<Store, N8nProcessRuntime>()

export function existingN8nProcessRuntime(store: Store): N8nProcessRuntime | undefined {
  return owners.get(store)
}

/** No second execution owner: both frontends reuse original settings, queue and output plane. */
export function acquireN8nProcessRuntime(
  store: Store,
  orchestration:
    | (Pick<StudioOrchestrationOwner, 'collaborationKernel' | 'workflowDataPlane'> &
        Partial<Pick<StudioOrchestrationOwner, 'attachN8nReviewRuntime' | 'closeReviewObserver'>>)
    | null,
  request: typeof fetch = fetch
): N8nProcessRuntime {
  const existing = owners.get(store)
  if (existing) {
    orchestration?.attachN8nReviewRuntime?.(existing)
    return existing
  }
  const userDataPath = getCanonicalUserDataPath()
  const connection = new N8nEngineConnection(store, userDataPath, request)
  const host = new N8nNativeHost({
    store,
    userDataPath,
    getSecrets: getSecretStore,
    adapters: nativeSessionAdapters,
    get queue() {
      return acquireNativeChatMessageQueue(nativeSessionAdapters)
    },
    ...(orchestration
      ? {
          outputs: {
            repository: orchestration.collaborationKernel.repository,
            dataPlane: orchestration.workflowDataPlane
          }
        }
      : {})
  })
  host.setAutomationOriginVerifier(async (request) => {
    const settings = connection.status().settings
    const client = connection.client()
    const [identity] = await connection.verifiedNativeEngineIdentities()
    if (!identity || connection.status().settings?.connectionId !== settings?.connectionId) {
      throw new Error('n8n_automation_engine_unverifiable')
    }
    await verifyN8nAutomationOrigin(request, identity, (id) => client.getExecutionSnapshot(id))
    const binding = await owner.automations.prepareNativeTask(request)
    if (binding) {
      if (connection.status().settings?.connectionId !== settings?.connectionId) {
        throw new Error('n8n_automation_engine_unverifiable')
      }
      await verifyN8nAutomationOrigin(request, identity, (id) => client.getExecutionSnapshot(id))
    }
    return binding
  })
  let startupError: string | null = null
  const owner: N8nProcessRuntime = {
    host,
    connection,
    automations: new N8nWorkflowAutomationRuntime({
      connection,
      host,
      ready: () => owner.ready,
      readPublicationStatus: async (workflowId) => {
        const settings = connection.status().settings
        return settings
          ? readN8nEditorPublication(settings.baseUrl, workflowId)
          : { status: 'unverifiable', reason: 'unavailable' }
      }
    }),
    ready: Promise.resolve(),
    get startupError() {
      return host.status().running ? null : startupError
    }
  }
  owners.set(store, owner)
  owner.ready = restorePendingCallbacks(store, orchestration, owner).catch(() => {
    startupError = 'n8n_native_host_startup_failed'
  })
  orchestration?.attachN8nReviewRuntime?.(owner)
  app.once('will-quit', () => {
    orchestration?.closeReviewObserver?.()
    void host.stop()
    owners.delete(store)
  })
  return owner
}

async function restorePendingCallbacks(
  store: Store,
  orchestration: Parameters<typeof acquireN8nProcessRuntime>[1],
  owner: N8nProcessRuntime
): Promise<void> {
  const settings = readN8nNativeHostSettings(store.getSettings().n8nNativeHost)
  if (!settings?.enabled) {
    return
  }
  const pendingAutomation = store
    .listAutomationRuns()
    .some((run) => run.n8nExecution && !isFinalAutomationRunStatus(run.status))
  const pendingWorkflow = store
    .getWorkflowRuns()
    .some(
      (run) =>
        (run.executionAuthority === 'n8n' || run.n8nExecution) &&
        !['completed', 'failed', 'cancelled'].includes(run.status)
    )
  const repository = orchestration?.collaborationKernel.repository
  const pendingReview = repository?.hasPendingN8nReviewCallbacks(settings.connectionId) ?? false
  const pendingQueue =
    acquireNativeChatMessageQueue(nativeSessionAdapters).hasPendingManagedRequests('n8n:')
  const journal = repository ? owner.host.workflowLaunchJournal() : undefined
  const launcher = journal
    ? new N8nWorkflowLaunchOwner(journal, owner.host, owner.connection)
    : null
  await recoverN8nCallbackHost({
    connectionId: settings.connectionId,
    pendingNativeWork: !!(pendingAutomation || pendingWorkflow || pendingReview || pendingQueue),
    limit: resolveStudioRuntimeParameters(store.getSettings().studioRuntimeParameters)
      .n8nCallbackRecoveryLimit,
    ensureReady: () => owner.host.ensureCallbackReady(),
    journal,
    verify: (launch) =>
      launcher && launch.executionId
        ? launcher.verifyExecutionForRecovery(launch.workflowRunId, launch.executionId)
        : Promise.resolve(null)
  })
}
