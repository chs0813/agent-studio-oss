import type {
  NativeSessionToolRequest,
  NativeSessionToolResult
} from '../../shared/native-session-tool-types'
import {
  nativeActionApprovalKind,
  nativeOrganizationApprovalTarget,
  nativeOrganizationRequiresOperator
} from './studio-native-action-approval'
import { StudioPermissionIdSchema } from '../../shared/studio-role-permissions'
import type { StudioPermissionId } from '../../shared/studio-role-permissions'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { createHash } from 'node:crypto'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { studioToolPermissionChecks } from './studio-tool-permission-checks'
import type { StudioApprovalQueue } from './studio-approval-queue'
import {
  resolveEffectivePermissions,
  type StudioPermissionSnapshot
} from './studio-tool-permissions'

/** Host-only call context; tool arguments never supply this value. */
export type StudioToolEntitlement = Readonly<{
  source: 'legacy' | 'role'
  agentId: string
  permissionId: StudioPermissionId
  projectId: string | null
  policyRevision: number
  isCurrent: () => boolean
}>

export function studioToolEntitlementAllows(
  entitlement: StudioToolEntitlement,
  agentId: string,
  permissionId: string,
  projectId: string | null | undefined
): boolean {
  try {
    return (
      entitlement.source === 'role' &&
      entitlement.agentId === agentId &&
      entitlement.permissionId === permissionId &&
      projectId !== undefined &&
      entitlement.projectId === projectId &&
      entitlement.isCurrent()
    )
  } catch {
    return false
  }
}

/** Runs after the caller's original host authority is verified, and before the business handler. */
export function executeStudioPermission(input: {
  agentId: string
  snapshot: StudioPermissionSnapshot
  request: NativeSessionToolRequest
  projectForArguments: (args: unknown) => string | null
  homeRoomId: () => string | null
  approvals: StudioApprovalQueue | null
  events?: Pick<StudioRuntimeEventStore, 'append'>
  organization: StudioOrganizationReader
  invoke: (args: unknown, entitlement?: StudioToolEntitlement) => Promise<NativeSessionToolResult>
}): Promise<NativeSessionToolResult> {
  const fail = (text: string) => Promise.resolve({ success: false, text })
  const isCurrent = () => {
    try {
      return input.request.isCurrent()
    } catch {
      return false
    }
  }
  if (!isCurrent()) {
    return fail('studio_permission_caller_denied')
  }
  const permissionId = StudioPermissionIdSchema.safeParse(input.request.tool)
  if (!permissionId.success) {
    return fail('studio_session_tool_unknown')
  }
  const projectId = input.projectForArguments(input.request.arguments)
  const checks = studioToolPermissionChecks(permissionId.data, input.request.arguments)
  const permissions = checks.map((id) =>
    resolveEffectivePermissions({
      snapshot: input.snapshot,
      agentId: input.agentId,
      projectId,
      permissionId: id
    })
  )
  if (permissions.some((permission) => permission.mode === 'deny')) {
    const objectId = `permission-denied-${createHash('sha256')
      .update(
        JSON.stringify([
          input.agentId,
          input.request.binding.agent,
          input.request.binding.sessionId,
          input.request.turnId,
          input.request.callId,
          input.request.tool
        ])
      )
      .digest('hex')}`
    input.events?.append({
      kind: 'approval',
      objectId,
      agentId: input.agentId,
      state: 'permission_denied',
      reason: permissions.find((permission) => permission.mode === 'deny')?.reason ?? null,
      level: 'info',
      permissionCheck: {
        policyRevision: input.snapshot.directoryRevision,
        projectId,
        permissionIds: checks,
        result: 'deny'
      }
    })
    return fail('studio_permission_denied')
  }
  const assignedRoles = new Set(permissions.flatMap((permission) => permission.roleIds))
  const scopedAssignments =
    input.snapshot.agents
      .find((agent) => agent.agentId === input.agentId)
      ?.assignments.filter((entry) => entry.projectId === null || entry.projectId === projectId) ??
    []
  const frozenRoles = new Set(scopedAssignments.flatMap((entry) => entry.roleIds))
  const primary = permissions[0]
  const requiredAssignments = scopedAssignments.flatMap((entry) =>
    entry.roleIds
      .filter((id) => assignedRoles.has(id))
      .map((id) => ({ projectId: entry.projectId, roleId: id }))
  )
  const authorityCurrent = () => {
    try {
      if (!isCurrent()) {
        return false
      }
      const live = input.organization()
      const agent = live.agents.find((agent) => agent.agentId === input.agentId && !agent.disabled)
      if (
        primary?.mode === 'legacy' &&
        agent?.assignments
          .filter((entry) => entry.projectId === null || entry.projectId === projectId)
          .some((entry) => entry.roleIds.some((id) => !frozenRoles.has(id)))
      ) {
        return false
      }
      return (
        !!agent &&
        requiredAssignments.every(
          (required) =>
            live.roles.some((role) => role.id === required.roleId) &&
            agent.assignments.some(
              (entry) =>
                entry.projectId === required.projectId && entry.roleIds.includes(required.roleId)
            )
        )
      )
    } catch {
      return false
    }
  }
  if (input.request.requestOrigin && input.approvals?.permissionActions) {
    try {
      const roomId = input.homeRoomId()
      if (
        roomId &&
        input.approvals.permissionActions.originalExecutionUnverifiable({
          agentId: input.agentId,
          roomId,
          projectId,
          permissionId: permissionId.data,
          request: input.request
        })
      ) {
        return fail(
          'studio_permission_original_execution_unverifiable: review the original owner; do not replay'
        )
      }
    } catch {
      return fail(
        'studio_permission_original_execution_unverifiable: original execution records unavailable'
      )
    }
  }
  const entitlement: StudioToolEntitlement = Object.freeze({
    source: primary && primary.mode !== 'legacy' ? 'role' : 'legacy',
    agentId: input.agentId,
    permissionId: permissionId.data,
    projectId,
    policyRevision: input.snapshot.directoryRevision,
    isCurrent: authorityCurrent
  })
  const permissionApproval = permissions.some((permission) => permission.mode === 'approval')
  const businessKind = nativeActionApprovalKind(permissionId.data)
  const organization = input.organization()
  const organizationTarget = nativeOrganizationApprovalTarget(input.request.arguments)
  const operatorOnly =
    !!businessKind &&
    nativeOrganizationRequiresOperator({
      tool: permissionId.data,
      arguments: organizationTarget,
      agentId: input.agentId,
      projectId,
      organization
    })
  const roomId = input.homeRoomId()
  const businessRoute =
    businessKind && roomId
      ? input.approvals?.previewPolicyRoute({
          category: businessKind,
          agentId: input.agentId,
          roomId,
          resourceProjectId: projectId,
          requestId: input.request.callId,
          legacy: { mode: permissionApproval ? 'operator' : 'auto' },
          operatorOnly
        })
      : undefined
  if (businessKind && organization.approvalPolicy && !businessRoute) {
    return fail('studio_approval_policy_owner_unavailable')
  }
  const businessApproval =
    operatorOnly ||
    (businessRoute && (businessRoute.source !== 'legacy' || businessRoute.mode !== 'auto'))
  if (!permissionApproval && !businessApproval) {
    return authorityCurrent()
      ? input.invoke(input.request.arguments, entitlement)
      : fail('studio_permission_caller_denied')
  }
  const actions = input.approvals?.permissionActions
  if (!roomId || !actions) {
    return fail('studio_permission_approval_unavailable')
  }
  const businessCurrent = () =>
    !businessKind ||
    nativeOrganizationRequiresOperator({
      tool: permissionId.data,
      arguments: organizationTarget,
      agentId: input.agentId,
      projectId,
      organization: input.organization()
    }) === operatorOnly
  return actions.execute({
    ...(businessKind
      ? {
          approvalLegacyMode: permissionApproval ? ('operator' as const) : ('auto' as const),
          approvalOperatorOnly: operatorOnly
        }
      : {}),
    agentId: input.agentId,
    roomId,
    projectId,
    snapshot: input.snapshot,
    requiredPermissionIds: checks,
    request: { ...input.request, isCurrent: () => authorityCurrent() && businessCurrent() },
    invoke: (args) =>
      authorityCurrent() && businessCurrent() && input.projectForArguments(args) === projectId
        ? input.invoke(args, entitlement)
        : fail('studio_permission_resource_changed')
  })
}
