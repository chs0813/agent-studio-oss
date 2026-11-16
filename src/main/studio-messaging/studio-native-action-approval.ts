import { z } from 'zod'
import {
  STUDIO_TOOL_NAMES as tools,
  STUDIO_PERMISSION_IDS as permissions,
  type StudioPermissionId
} from '../../shared/studio-role-permissions'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { resolveApprovalSuperior } from './studio-approval-policy'

/** Business kinds own their approval policy; permission remains the fallback for other tools. */
export function nativeActionApprovalKind(tool: StudioPermissionId) {
  for (const kind of ['spend', 'publish', 'privacy', 'irreversible'] as const) {
    if (tool === permissions[kind]) {
      return kind
    }
  }
  if (
    tool === tools.createDepartment ||
    tool === tools.createPost ||
    tool === tools.updatePost ||
    tool === tools.appoint ||
    tool === tools.setPostTier
  ) {
    return 'organization'
  }
  if (tool === tools.reviewTicket) {
    return 'ticket_review'
  }
  if (tool === tools.runWorkflow) {
    return 'workflow'
  }
  return undefined
}

const target = z.object({ agentId: z.string().optional(), roleId: z.string().optional() }).loose()
export function nativeOrganizationApprovalTarget(args: unknown) {
  const parsed = target.safeParse(args)
  return parsed.success ? { agentId: parsed.data.agentId, roleId: parsed.data.roleId } : null
}
export function nativeActionApprovalLabel(tool: StudioPermissionId): string {
  const kind = nativeActionApprovalKind(tool)
  return kind
    ? {
        organization: '组织变更',
        ticket_review: '工单验收',
        workflow: '工作流运行',
        spend: '花钱',
        publish: '对外发布',
        privacy: '隐私访问',
        irreversible: '不可逆操作'
      }[kind]
    : '工具权限'
}

/** An approver cannot grant their own post or approve changing their own staffing configuration. */
export function nativeOrganizationRequiresOperator(input: {
  tool: StudioPermissionId
  arguments: unknown
  agentId: string
  projectId: string | null
  organization: StudioOrganizationSnapshot
}): boolean {
  if (input.tool !== tools.appoint && input.tool !== tools.setPostTier) {
    return false
  }
  const parsed = target.safeParse(input.arguments)
  if (!parsed.success) {
    return false
  }
  const affects = (id: string) =>
    id === parsed.data.agentId ||
    !!input.organization.agents
      .find((agent) => agent.agentId === id)
      ?.assignments.some(
        (assignment) =>
          (assignment.projectId === null || assignment.projectId === input.projectId) &&
          assignment.roleIds.includes(parsed.data.roleId ?? '')
      )
  if (affects(input.agentId)) {
    return true
  }
  const visited = new Set([input.agentId])
  let next = resolveApprovalSuperior({
    organization: input.organization,
    requesterId: input.agentId,
    projectId: input.projectId
  })
  while (next) {
    if (visited.has(next) || affects(next)) {
      return true
    }
    visited.add(next)
    next = resolveApprovalSuperior({
      organization: input.organization,
      requesterId: next,
      projectId: input.projectId
    })
  }
  return false
}
