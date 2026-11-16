import { readStudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import type { WorkshopChange } from './studio-workshop-template-service'

/** Telemetry reads the already-ready owner, and never creates a Room or repository. */
export function recordWorkshopChange(change: WorkshopChange): boolean {
  const runtime = readStudioOrchestrationOwner()?.currentRoomV2()
  if (!runtime?.getStatus().ready) {
    return false
  }
  runtime.repository.runtimeEvents.append({
    ...change,
    at: new Date().toISOString(),
    level: 'info',
    agentId: null,
    roomId: null,
    sessionId: null,
    ticketId: null
  })
  return true
}
