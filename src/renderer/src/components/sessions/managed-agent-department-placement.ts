import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { planDepartmentSeat } from '../../../../shared/studio-department-seat'
import type { DepartmentChoice } from './ManagedAgentDepartmentField'

/**
 * Make the seat a department choice asks for and return it with the directory it was written to,
 * so the Agent's own profile write can name that revision. A new department is created the way the
 * think tank's departments are (its preset's lead post), then the seat is planned like any other.
 */
export async function placeInDepartment(
  choice: DepartmentChoice,
  postName: string
): Promise<{ postId: string; lead: boolean; snapshot: ManagedAgentDirectorySnapshot } | null> {
  if (choice.kind === 'none') {
    return null
  }
  const api = window.api.managedAgents
  let unitId: string
  if (choice.kind === 'new') {
    const name = choice.name.trim()
    if (!name) {
      throw new Error('studio_department_name_required')
    }
    unitId = (await window.api.roomV2.createDepartment({ name })).unitId
  } else {
    unitId = choice.unitId
  }
  let snapshot = await api.getDirectory()
  const seat = planDepartmentSeat(snapshot, unitId, {
    key: crypto.randomUUID().slice(0, 12),
    postName
  })
  if (seat.structure) {
    if (!api.saveStructure) {
      throw new Error('managed_agent_structure_unavailable')
    }
    snapshot = await api.saveStructure(seat.structure)
    window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
  }
  return { postId: seat.postId, lead: seat.lead, snapshot }
}
