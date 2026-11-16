import { externalTaskIdentity } from './external-task-ticket-source'
import type {
  StudioExternalTaskSnapshot,
  StudioExternalTaskSource
} from '../../shared/studio-external-task-ticket'
import type { AutomationService } from '../automations/service'
import { externalTaskHash } from './external-task-hash'

export const externalTaskAutomationSourceId = (source: StudioExternalTaskSource) =>
  `external-task-${externalTaskHash(externalTaskIdentity(source))}`

/** A repeated source read carries the same provider revision through the original event dedupe. */
export async function deliverExternalTaskSourceEvent(
  automations: Pick<AutomationService, 'deliverEvent'>,
  snapshot: StudioExternalTaskSnapshot
) {
  const source = snapshot.source
  const sourceId = externalTaskAutomationSourceId(source)
  const at = Date.parse(snapshot.revision)
  try {
    await automations.deliverEvent({
      type: 'external_issue',
      sourceId,
      event: 'updated',
      labels: snapshot.labels,
      eventId: externalTaskHash([
        source.providerItemId,
        snapshot.revision,
        snapshot.stateId ?? snapshot.state,
        snapshot.labels
      ]),
      occurredAt: Number.isFinite(at) ? at : Date.now()
    })
  } catch {
    console.error('[studio] external task automation event delivery failed')
  }
}
