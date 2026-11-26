import {
  resolveStudioOrganizationRole,
  type StudioOrganizationSnapshot
} from '../../shared/studio-organization-read'

/** Systems whose Agents can carry out a Studio review task (they receive the review tools). */
const REVIEW_CAPABLE_SYSTEMS: ReadonlySet<string> = new Set([
  'claude',
  'codex',
  'grok',
  'hermes',
  'antigravity',
  'opencode'
])

export type ReviewerChoice =
  | { ok: true; roleId: string; agentId: string; system: string }
  | {
      ok: false
      reason: 'reviewer_same_system' | 'no_cross_system_reviewer'
      executorSystem: string | null
      considered: { roleId: string; agentId: string | null; system: string | null; why: string }[]
    }

/**
 * Pick the reviewer for an execution/review task: never an Agent on the executor's system,
 * only posts the grant allows, held by an enabled member of this Room on a review-capable
 * system. A requested post that breaks the rule is refused rather than replaced.
 * `snapshot` must already be scoped to the Room's active members (that is the permission).
 */
export function chooseCrossSystemReviewer(input: {
  snapshot: StudioOrganizationSnapshot
  projectId: string | null
  executorAgentId: string
  allowedRoleIds: readonly string[]
  requestedRoleId?: string
}): ReviewerChoice {
  const systemOf = (agentId: string) =>
    input.snapshot.agents.find((agent) => agent.agentId === agentId)
  const executorSystem = systemOf(input.executorAgentId)?.system ?? null
  const roles = input.requestedRoleId ? [input.requestedRoleId] : input.allowedRoleIds
  const considered: Extract<ReviewerChoice, { ok: false }>['considered'] = []
  for (const roleId of roles) {
    const resolved = resolveStudioOrganizationRole(input.snapshot, {
      roleId,
      projectId: input.projectId
    })
    if (!resolved.ok) {
      considered.push({ roleId, agentId: null, system: null, why: resolved.reason })
      continue
    }
    const agent = systemOf(resolved.agentId)
    const system = agent?.system ?? null
    const why = !agent
      ? 'not_a_room_member'
      : agent.disabled
        ? 'disabled'
        : !REVIEW_CAPABLE_SYSTEMS.has(agent.system)
          ? 'system_cannot_review'
          : executorSystem === null
            ? 'executor_system_unknown'
            : agent.system === executorSystem
              ? 'same_system_as_executor'
              : resolved.agentId === input.executorAgentId
                ? 'is_executor'
                : null
    if (!why && system) {
      return { ok: true, roleId, agentId: resolved.agentId, system }
    }
    considered.push({ roleId, agentId: resolved.agentId, system, why: why ?? 'unknown' })
  }
  return {
    ok: false,
    reason:
      input.requestedRoleId && considered[0]?.why === 'same_system_as_executor'
        ? 'reviewer_same_system'
        : 'no_cross_system_reviewer',
    executorSystem,
    considered
  }
}
