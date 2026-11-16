import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { studioHostWorkspaces } from './studio-host-workspaces'

export async function prepareStudioDepartmentWorkspace(
  source: ManagedAgentSource,
  unitId: string,
  callerId?: string
) {
  let hostId = 'local'
  if (callerId) {
    const caller = source.getManagedAgentInstances().find((row) => row.id === callerId)
    const host = caller ? managedAgentWorkspaceHost(caller.workspaceId, source) : null
    if (!host) {
      throw new Error('studio_department_execution_host_unavailable')
    }
    hostId = host
  }
  const unit = source
    .getManagedAgentDirectory?.()
    .organizationUnits?.find((row) => row.id === unitId)
  if (!unit) {
    throw new Error('studio_department_not_found')
  }
  const context = studioHostWorkspaces(source, hostId)
  if (!context) {
    throw new Error('studio_workspace_catalog_unavailable')
  }
  return context.directories.ensure(
    { kind: 'department', id: unitId },
    { kind: 'department', id: unitId, name: unit.name }
  )
}
