import type { AutomationService } from '../automations/service'
import { subscribeTicketAutomationEvents } from '../automations/studio-automation-events'
import { createStudioOrganizationReader } from '../organization/studio-organization-reader'
import type { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import type { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'
import type { ManagedAgentSource } from './studio-orchestration-runtime'

/** Wiring only: AutomationService supplies the clock, the original owners supply all work. */
export function bindStudioAutomationOwner(
  service: AutomationService,
  room: RoomV2Runtime,
  store: ManagedAgentSource,
  workflows: StudioWorkflowRuns | null
): () => void {
  const pulse = () => room.automationTicks.pulse()
  const clock = service.inspectionTicks.subscribeTick(pulse, () => room.automationTicks.nextDelay())
  room.automationTicks.onChanged = () => service.inspectionTicks.wake(pulse)
  const getDirectory = store.getManagedAgentDirectory?.bind(store)
  if (!getDirectory || !room.tickets) {
    return () => {
      room.automationTicks.onChanged = null
      clock()
    }
  }
  service.setStudioActions({
    organization: createStudioOrganizationReader({
      getManagedAgentDirectory: getDirectory,
      getManagedAgentInstances: () => store.getManagedAgentInstances()
    }),
    tickets: room.tickets,
    rooms: room.repository,
    workflows
  })
  const events = subscribeTicketAutomationEvents(room.tickets, (event) =>
    service.deliverEvent(event)
  )
  return () => {
    room.automationTicks.onChanged = null
    clock()
    events()
    service.setStudioActions(null)
  }
}
