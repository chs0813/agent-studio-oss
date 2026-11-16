import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { z } from 'zod'
import { ModelTierSchema, tierModel } from '../../shared/studio-model-tiers'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { StudioStaffingRequests } from './studio-staffing-requests'
import {
  refuseSelfElevation,
  requirePostInJurisdiction,
  type StudioJurisdiction
} from '../studio-tickets/studio-organization-jurisdiction'

export const PostTierSchema = z
  .object({
    roleId: z.string().min(1),
    agentId: z.string().min(1),
    projectId: z.string().nullable().default(null),
    tier: ModelTierSchema
  })
  .strict()
export const postTierTool = {
  name: STUDIO_TOOL_NAMES.setPostTier,
  description:
    'Set the model tier of one existing post holder within your jurisdiction (the 总管: everyone; a department lead: their own units). Your own tier is refused; the 总管 own tier is reserved for the user (use studio_request_approval). Does not change the system tier model table.',
  inputSchema: z.toJSONSchema(PostTierSchema)
}

export function setPostTier(
  deps: {
    authorize: (agentId: string) => StudioJurisdiction | null
    directory: () => ManagedAgentDirectorySnapshot
    organization: StudioOrganizationReader
    staffing: Pick<StudioStaffingRequests, 'setAgentTier'>
  },
  callerId: string,
  input: unknown
) {
  const jurisdiction = deps.authorize(callerId)
  const request = PostTierSchema.parse(input)
  const snapshot = deps.organization()
  if (jurisdiction) {
    requirePostInJurisdiction(snapshot, jurisdiction, request.roleId)
    // A tier is the caller's own standing; the 总管's own tier is the user's decision.
    refuseSelfElevation(jurisdiction, request.agentId)
  }
  const agent = snapshot.agents.find(
    (entry) => entry.agentId === request.agentId && !entry.disabled
  )
  if (
    !snapshot.roles.some((role) => role.id === request.roleId) ||
    !agent?.assignments.some(
      (entry) => entry.projectId === request.projectId && entry.roleIds.includes(request.roleId)
    )
  ) {
    throw new Error('studio_post_tier_holder_missing')
  }
  const directory = deps.directory()
  const model = tierModel(directory.modelTiers, agent.system, request.tier)
  if (!model) {
    throw new Error('studio_post_tier_model_unconfigured')
  }
  const changed =
    directory.profiles.find((profile) => profile.agentId === agent.agentId)?.modelTier !==
    request.tier
  if (changed) {
    deps.staffing.setAgentTier(agent.agentId, request.tier)
  }
  return { roleId: request.roleId, agentId: agent.agentId, modelTier: request.tier, model, changed }
}
