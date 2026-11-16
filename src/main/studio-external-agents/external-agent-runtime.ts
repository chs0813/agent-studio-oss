import { openCollaborationDatabase } from '../collaboration-kernel/collaboration-kernel-database'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { ExternalParametersSchema } from './external-agent-contract'
import { ExternalTaskStore } from './external-task-store'
import { ExternalTaskDispatcher, readGrokbotCredentials } from './grokbot-webhook-dispatch'
import { ExternalResultIngest } from './external-result-ingest'
import {
  startExternalResultListener,
  type AutomationWebhookIngress
} from './external-result-listener'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'

/** G3 supplies settings, WP16 authorization and the existing WP6 owner. */
export async function openExternalAgentRuntime(deps: {
  databasePath: string
  events: Pick<StudioRuntimeEventStore, 'append'>
  parameters: () => unknown
  allowedNode: () => string
  enabled: boolean
  inspectionTicks: AutomationInspectionTicks
  automationWebhook?: AutomationWebhookIngress
}) {
  const db = openCollaborationDatabase(deps.databasePath)
  try {
    const store = new ExternalTaskStore(db, (event) => deps.events.append(event))
    store.reconcile()
    const ingest = new ExternalResultIngest(store, deps.parameters)
    const listener = deps.enabled ? await startExternalResultListener({ ...deps, ingest }) : null
    const dispatcher = new ExternalTaskDispatcher(store, {
      credentials: readGrokbotCredentials,
      parameters: deps.parameters,
      callbackOrigin: () =>
        listener?.server.listening ? `http://${listener.address}:${listener.port}` : null
    })
    const unsubscribeExpiry = deps.inspectionTicks.subscribeTick(
      () => store.reconcile(),
      () => ExternalParametersSchema.parse(deps.parameters()).externalExpiryCheckSeconds * 1000
    )
    let closed = false
    return {
      store,
      dispatcher,
      listener,
      close: async () => {
        if (closed) {
          return
        }
        closed = true
        unsubscribeExpiry()
        if (listener) {
          await new Promise<void>((resolve) => {
            listener.server.close(() => resolve())
            listener.server.closeAllConnections()
          })
        }
        db.close()
      }
    }
  } catch (error) {
    db.close()
    throw error
  }
}
