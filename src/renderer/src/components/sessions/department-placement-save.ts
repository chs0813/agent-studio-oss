import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import {
  departmentApprovalPolicy,
  placementWrite,
  type DepartmentMember,
  type ManagerApprover
} from './department-members'

/**
 * Saves a department's people in one go: seats, who approves, the project folder every member
 * works in, and the department group chat. The Room's membership then follows the seats.
 */
export async function saveDepartmentPlacement({
  snapshot,
  unitId,
  members,
  approver,
  createRoom,
  saveStructure,
  names
}: {
  snapshot: ManagedAgentDirectorySnapshot
  unitId: string
  members: readonly DepartmentMember[]
  approver: ManagerApprover
  createRoom: boolean
  saveStructure: (write: ManagedAgentStructureWrite) => Promise<ManagedAgentDirectorySnapshot>
  names: { lead: string; staff: string }
}): Promise<{ bindFailed: number }> {
  const unit = snapshot.organizationUnits?.find((entry) => entry.id === unitId)
  if (!unit) {
    throw new Error('managed_agent_structure_reference_in_use')
  }
  const placed = placementWrite(snapshot, unitId, members, names)
  const next = await saveStructure(placed.write)
  const savePolicy = window.api.managedAgents.saveApprovalPolicy
  if (savePolicy) {
    await savePolicy({
      expectedRevision: next.revision,
      policy: departmentApprovalPolicy(
        next.approvalPolicy,
        placed.leadRoleId,
        placed.staffRoleIds,
        approver
      )
    })
  }
  let bindFailed = 0
  const bind = window.api.managedAgents.bindProjectDirectory
  if (unit.projectId && bind) {
    const result = await bind({ unitId }).catch(() => null)
    bindFailed = result?.failed.length ?? 0
  }
  if (createRoom && !unit.roomId && members.length) {
    await window.api.roomV2.setupDepartment({
      unitId,
      leadRoleId: placed.leadRoleId,
      projectId: unit.projectId ?? null,
      function: unit.function ?? null
    })
  }
  return { bindFailed }
}

/** Post names a department gets when it has none yet. */
export function defaultPostNames(projectDepartment: boolean): { lead: string; staff: string } {
  return projectDepartment
    ? { lead: '项目经理', staff: '项目执行' }
    : { lead: '经理', staff: '员工' }
}
