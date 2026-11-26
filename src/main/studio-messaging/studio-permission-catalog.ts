import {
  STUDIO_PERMISSION_IDS as IDs,
  studioRolePermissionConfigurable,
  type StudioPermissionId,
  type StudioPermissionCatalogEntry
} from '../../shared/studio-role-permissions'
import { roomOrganizationTools } from '../room-v2/room-v2-organization-tools'
import { roomTicketTools } from '../room-v2/room-v2-ticket-tools'
import { roomOrganizationTaskTools } from '../room-v2/room-v2-organization-task-tool'
import { roomToolDefinitions } from '../room-v2/room-v2-agent-tool-contract'
import { workflowReviewRoundTool } from '../room-v2/room-v2-workflow-review-tool'
import { workflowReviewDeliveryTool } from '../room-v2/room-v2-workflow-review-delivery-tool'
import { studioMessagingTools } from './studio-agent-messaging'
import { studioApprovalTools } from './studio-approval-tools'
import { studioKnowledgeTools } from '../studio-knowledge/studio-knowledge-tools'
import { feishuSupportTools } from '../feishu-support/feishu-support-tool'

export const registeredStudioTools = [
  ...roomOrganizationTools,
  ...roomTicketTools,
  ...roomOrganizationTaskTools,
  ...roomToolDefinitions,
  ...studioMessagingTools,
  ...studioApprovalTools,
  ...studioKnowledgeTools,
  ...feishuSupportTools,
  workflowReviewRoundTool,
  workflowReviewDeliveryTool
]
type Detail = Pick<StudioPermissionCatalogEntry, 'label' | 'group' | 'risk'>
const details: Record<StudioPermissionId, Detail> = {
  [IDs.getOrganization]: { label: 'Read organization', group: 'organization', risk: 'low' },
  [IDs.findContacts]: { label: 'Find contacts', group: 'organization', risk: 'low' },
  [IDs.resolveRole]: { label: 'Resolve a post holder', group: 'organization', risk: 'low' },
  [IDs.createDepartment]: { label: 'Create a department', group: 'organization', risk: 'high' },
  [IDs.createPost]: { label: 'Create a post', group: 'organization', risk: 'high' },
  [IDs.updatePost]: { label: 'Edit a post responsibilities', group: 'organization', risk: 'high' },
  [IDs.appoint]: { label: 'Appoint a post holder', group: 'organization', risk: 'high' },
  [IDs.handOverPost]: { label: 'Hand a post over', group: 'organization', risk: 'high' },
  [IDs.setPostTier]: { label: 'Set a post holder model tier', group: 'organization', risk: 'high' },
  [IDs.setMemberWorkspace]: {
    label: 'Move a post holder working directory',
    group: 'organization',
    risk: 'medium'
  },
  [IDs.listTickets]: { label: 'Read tickets', group: 'tickets', risk: 'low' },
  [IDs.searchKnowledge]: { label: 'Search knowledge', group: 'tickets', risk: 'low' },
  [IDs.knowledgeFeedback]: { label: 'Report knowledge use', group: 'tickets', risk: 'low' },
  [IDs.feishuSend]: {
    label: 'Send to a Feishu support group',
    group: 'communication',
    risk: 'medium'
  },
  [IDs.assignTicket]: { label: 'Assign a ticket', group: 'tickets', risk: 'medium' },
  [IDs.deliverTicket]: { label: 'Deliver a ticket', group: 'tickets', risk: 'medium' },
  [IDs.reviewTicket]: { label: 'Review a ticket', group: 'tickets', risk: 'high' },
  [IDs.submitProposal]: { label: 'Submit a proposal', group: 'tickets', risk: 'medium' },
  [IDs.requestHire]: { label: 'Request hiring', group: 'organization', risk: 'medium' },
  [IDs.decideHire]: { label: 'Decide hiring', group: 'organization', risk: 'high' },
  [IDs.staffingOverview]: { label: 'Read staffing', group: 'organization', risk: 'low' },
  [IDs.proposeStaffing]: { label: 'Propose staffing', group: 'organization', risk: 'medium' },
  [IDs.decideStaffing]: { label: 'Decide staffing', group: 'organization', risk: 'high' },
  [IDs.listRooms]: { label: 'Read rooms', group: 'communication', risk: 'low' },
  [IDs.createRoom]: { label: 'Create a room', group: 'communication', risk: 'medium' },
  [IDs.sendMessage]: { label: 'Send a room message', group: 'communication', risk: 'medium' },
  [IDs.directMessage]: { label: 'Send a direct message', group: 'communication', risk: 'medium' },
  [IDs.requestApproval]: { label: 'Request approval', group: 'approvals', risk: 'medium' },
  [IDs.listApprovals]: { label: 'Read approvals', group: 'approvals', risk: 'low' },
  [IDs.decideApproval]: { label: 'Decide an assigned approval', group: 'approvals', risk: 'high' },
  [IDs.readDiscussionReport]: { label: 'Read an assigned report', group: 'approvals', risk: 'low' },
  [IDs.approveDiscussionReport]: {
    label: 'Approve an assigned report',
    group: 'approvals',
    risk: 'high'
  },
  [IDs.listWorkflows]: { label: 'Read workflows', group: 'workflows', risk: 'low' },
  [IDs.runWorkflow]: { label: 'Run a workflow', group: 'workflows', risk: 'high' },
  [IDs.beginRoomItem]: {
    label: 'Begin a room context item',
    group: 'communication',
    risk: 'medium'
  },
  [IDs.updateRoomBrief]: {
    label: 'Edit the current room brief',
    group: 'communication',
    risk: 'medium'
  },
  [IDs.getRoomContext]: { label: 'Read the current room', group: 'communication', risk: 'low' },
  [IDs.createReviewTask]: {
    label: 'Create an authorized review task',
    group: 'workflows',
    risk: 'medium'
  },
  [IDs.getReviewTask]: { label: 'Read an authorized review task', group: 'workflows', risk: 'low' },
  [IDs.reviewMemberTask]: {
    label: 'Review a department member task',
    group: 'workflows',
    risk: 'medium'
  },
  [IDs.messageMemberTask]: {
    label: 'Message an assigned member task',
    group: 'workflows',
    risk: 'medium'
  },
  [IDs.workflowDispatchRound]: {
    label: 'Dispatch an authorized review round',
    group: 'workflows',
    risk: 'high'
  },
  [IDs.workflowDeliver]: {
    label: 'Deliver an authorized workflow review',
    group: 'workflows',
    risk: 'high'
  },
  [IDs.invite]: { label: 'Invite room members', group: 'communication', risk: 'medium' },
  [IDs.mentionAll]: { label: 'Mention all room members', group: 'communication', risk: 'medium' },
  [IDs.fileWrite]: { label: 'Native file writing', group: 'execution', risk: 'high' },
  [IDs.command]: { label: 'Native command execution', group: 'execution', risk: 'high' },
  [IDs.network]: { label: 'Native network access', group: 'execution', risk: 'high' },
  [IDs.sandbox]: { label: 'Native sandbox mode', group: 'execution', risk: 'high' },
  [IDs.modelCeiling]: { label: 'Model ceiling', group: 'resources', risk: 'medium' },
  [IDs.budget]: { label: 'Measured resource budget', group: 'resources', risk: 'high' },
  [IDs.spend]: { label: 'Spending', group: 'sensitive', risk: 'high' },
  [IDs.publish]: { label: 'External publication', group: 'sensitive', risk: 'high' },
  [IDs.privacy]: { label: 'Private data access', group: 'sensitive', risk: 'high' },
  [IDs.irreversible]: { label: 'Irreversible operations', group: 'sensitive', risk: 'high' }
}

/** Systems are supplied by the original registry, never guessed from a model or post name. */
export function studioPermissionCatalog(
  adapters: readonly (readonly [string, { supportsTools?: boolean }])[]
): StudioPermissionCatalogEntry[] {
  const systems = adapters.filter(([, adapter]) => adapter.supportsTools).map(([id]) => id)
  return Object.values(IDs).map((id) => {
    const detail = details[id]
    const tool = registeredStudioTools.find((entry) => entry.name === id)
    return {
      id,
      ...detail,
      toolNames: tool ? [tool.name] : [],
      description:
        tool?.description ??
        (detail.group === 'execution'
          ? 'Uses only native control combinations the original adapter can apply and read back.'
          : detail.group === 'resources'
            ? 'Enforcement requires verified model controls or original usage evidence; subscription quota is not estimated.'
            : 'Original grants, classified action approvals and resource ownership still apply.'),
      applicableSystems:
        tool || id === IDs.invite
          ? systems
          : id === IDs.mentionAll
            ? adapters.map(([id]) => id)
            : [],
      roleEditable: studioRolePermissionConfigurable(id),
      defaultResolver: 'original_owner' as const
    }
  })
}
