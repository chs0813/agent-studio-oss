import type { HireRequest } from '../../shared/studio-hire-request'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'

/**
 * After an approved hire, read the new Agent back from the organization directory and list each
 * field that differs from the request. An empty list means the configuration matches.
 */
export function hiredAgentMismatches(
  snapshot: StudioOrganizationSnapshot,
  hire: HireRequest,
  agentId: string
): string[] {
  const agent = snapshot.agents.find((entry) => entry.agentId === agentId)
  if (!agent) {
    return ['新 Agent 未出现在组织目录中']
  }
  const mismatches: string[] = []
  if (agent.system !== hire.system) {
    mismatches.push(`系统：申请 ${hire.system}，实际 ${agent.system}`)
  }
  const requestedTier = hire.modelTier ?? 'standard'
  const actualTier = agent.modelTier ?? null
  if (actualTier === null) {
    mismatches.push(`档位：申请 ${requestedTier}，实际读不到`)
  } else if (actualTier !== requestedTier) {
    mismatches.push(`档位：申请 ${requestedTier}，实际 ${actualTier}`)
  }
  const posts = new Set(agent.assignments.flatMap((assignment) => assignment.roleIds))
  const seated = snapshot.roles.some((role) => posts.has(role.id) && role.name === hire.postName)
  if (!seated) {
    mismatches.push(`岗位：申请「${hire.postName}」，实际未任职该岗位`)
  }
  return mismatches
}
